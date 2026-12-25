set -e
dir=$(mktemp -d)
sudo apt-get update -qq
sudo apt-get install -y -qq --no-install-recommends qemu-system-x86 qemu-utils cloud-image-utils >/dev/null
sudo chmod 666 /dev/kvm

site=https://dl.fedoraproject.org/pub/fedora/linux/releases
new=$(curl -fsSL $site/ | grep -oE 'href="[0-9]+/"' | grep -oE '[0-9]+' | sort -n | tail -1)
images=$site/$new/Cloud/x86_64/images
file=$(curl -fsSL "$images/" | grep -oE 'Fedora-Cloud-Base-Generic[^"<>]*\.qcow2' | head -1)
echo "$file"
curl -fsSL -o "$dir/disk.qcow2" "$images/$file"
qemu-img resize -q "$dir/disk.qcow2" 20G

ssh-keygen -q -t ed25519 -N "" -f "$dir/key"
printf '#cloud-config\nssh_authorized_keys:\n  - %s\n' "$(cat "$dir/key.pub")" > "$dir/user"
cloud-localds "$dir/seed.iso" "$dir/user"
qemu-system-x86_64 -enable-kvm -cpu host -smp 2 -m 4096 -display none -daemonize \
  -drive "file=$dir/disk.qcow2,if=virtio" -drive "file=$dir/seed.iso,if=virtio,format=raw" \
  -nic user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:2222-:22

vm() { ssh -q -i "$dir/key" -p 2222 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=5 fedora@127.0.0.1 "$@"; }
for i in $(seq 60); do vm true && break; sleep 3; done
vm "cloud-init status --wait >/dev/null; cat /etc/fedora-release; getenforce"
vm "sudo dnf install -y -q podman nodejs npm git tar >/dev/null; podman --version; node -v"
git archive HEAD | vm "mkdir mun && tar x -C mun"
image=mirror.gcr.io/library/alpine:3.20
vm "cd mun && npm ci --ignore-scripts --no-audit --no-fund >/dev/null && podman pull -q $image && MUN_BOX_ENGINE=podman MUN_BOX_IMAGE=$image TMPDIR=\$HOME node --test test/box.test.js" | tee "$dir/out"
grep -q "^# fail 0" "$dir/out" && grep -q "^# skipped 0" "$dir/out"
