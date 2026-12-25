set -e
. /etc/os-release
base="git curl weston xauth"
case "$ID $ID_LIKE" in
  *debian*)
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -qq
    apt-get install -y -qq --no-install-recommends $base ca-certificates xvfb procps util-linux dbus dbus-x11 fuse3 nodejs npm >/dev/null ;;
  *rhel*)
    dnf install -y -q epel-release
    dnf install -y -q --allowerasing git curl xorg-x11-server-Xvfb xorg-x11-xauth procps-ng util-linux dbus-daemon dbus-x11 fuse3 nodejs npm >/dev/null ;;
  *fedora*)
    dnf install -y -q --setopt=install_weak_deps=False $base xorg-x11-server-Xvfb procps-ng util-linux dbus-daemon dbus-x11 fuse3 nodejs npm >/dev/null ;;
  *arch*)
    pacman -Syu --noconfirm --needed git curl weston xorg-xauth xorg-server-xvfb procps-ng util-linux dbus fuse3 nodejs npm >/dev/null ;;
  *suse*)
    zypper -q --non-interactive refresh
    for p in $base xorg-x11-server-Xvfb xvfb-run procps util-linux dbus-1 dbus-1-daemon dbus-1-tools fuse3 nodejs-default npm-default tar gzip; do
      zypper -q --non-interactive install --no-recommends "$p" >/dev/null || echo "no $p"
    done ;;
esac
useradd -m me
