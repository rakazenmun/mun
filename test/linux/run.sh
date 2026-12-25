. /etc/os-release
echo "== $PRETTY_NAME, node $(node -v)"
bad=0
app="/home/me/mun app.AppImage"
new=$(ls -d /node/bin 2>/dev/null)
paths=$PATH

me() { su me -c "export PATH='$paths' XDG_RUNTIME_DIR=/tmp/run; cd ~/mun && $1" 2>&1; }
says() { if echo "$2" | grep -q "$1"; then echo "ok $1"; else echo "FAILED, wanted: $1"; echo "$2" | tail -20; bad=1; fi; }
try() { echo "-- $1"; out=$(me "timeout 100 env $2"); echo "$out" | grep -A60 "^FAILED\|^ok" || echo "$out" | tail -20; echo "$out" | grep -q "^ok" || bad=1; }
x() { echo "DISPLAY=:9 dbus-run-session node test/linux/app.mjs $1"; }

mkdir -m 700 /tmp/run && chown me /tmp/run
mkdir /home/me/mun && tar c -C /src --exclude=./node_modules --exclude=./dist --exclude=./.git . | tar x -C /home/me/mun
cp /src/dist/*.AppImage "$app"
chmod 755 "$app"
chown -R me /home/me

block() { sysctl -qw kernel.apparmor_restrict_unprivileged_userns=$1 2>/dev/null || echo $((100000 * (1 - $1))) 2>/dev/null >/proc/sys/user/max_user_namespaces; }
block 0
echo "-- from the code"
major=$(node -p 'process.versions.node.split(".")[0]')
if [ "$major" -lt 20 ]; then
  says "needs Node 22.12 or newer and this is $major" "$(me 'node scripts/start.js')"
  says "needs Node 20 or newer and this is $major" "$(me 'node bin/mun.js')"
  paths=$new:$PATH
fi
me "npm install --no-audit --no-fund" | tail -3
says "no desktop here" "$(me 'npm start')"
me "Xvfb :9 -screen 0 1440x900x24 >/tmp/x.log 2>&1" &
sleep 2
out=$(me "DISPLAY=:9 timeout 60 npm start")
fix=$(echo "$out" | sed -n 's/.*Run sudo \(.*\), then npm start.*/\1/p')
if [ -n "$fix" ]; then
  echo "+ $fix"
  case "$fix" in
    pacman*) $fix --noconfirm >/dev/null ;;
    zypper*) zypper --non-interactive ${fix#zypper } >/dev/null ;;
    *) DEBIAN_FRONTEND=noninteractive $fix -y >/dev/null ;;
  esac || bad=1
else echo "$out" | tail -5; fi

try "browser" "node test/linux/app.mjs npm run web"
try "npm start" "$(x 'npm start --')"
try "AppImage" "SANDBOX=1 $(x "\"$app\"")"
if command -v weston >/dev/null; then
  me "weston --backend=headless-backend.so --socket=way >/tmp/weston.log 2>\&1" &
  sleep 3
  try "Wayland" "WAYLAND_DISPLAY=way dbus-run-session node test/linux/app.mjs \"$app\""
fi
block 1
if me "unshare -Ur true" >/dev/null; then echo "couldn't turn user namespaces off here"; else
  try "npm start, no user namespaces" "$(x 'npm start --')"
  try "AppImage, no user namespaces" "$(x "\"$app\"")"
fi
block 0
if command -v apt-get >/dev/null; then
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq /src/dist/*.deb >/dev/null
  try "deb" "$(x mun)"
fi
if [ -n "$MODEL" ]; then
  echo "-- a real model"
  me "MODEL=$MODEL VERSION=$(node -p "require('/src/package.json').version") DISPLAY=:9 node .github/release-check/run.mjs \"$app\"" | tee /tmp/model | tail -30
  grep -q "Ada replied" /tmp/model || bad=1
fi
exit $bad
