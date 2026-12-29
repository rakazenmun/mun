const fs = require("node:fs");
const path = require("node:path");

// electron dies before any js runs when started as root without --no-sandbox so the flag has to come from a launcher
exports.default = async function (ctx) {
  if (ctx.electronPlatformName !== "linux") return;
  const name = ctx.packager.executableName;
  const exe = path.join(ctx.appOutDir, name);
  fs.renameSync(exe, exe + ".bin");
  fs.writeFileSync(
    exe,
    `#!/bin/sh
here="$(dirname "$(readlink -f "$0")")"
first="$1"
if [ "$1" = --no-sandbox ]; then first="$2"; fi
case "$first" in
  run|models|undo|news|web|connect|serve|link|stop|reach|help|version|--help|--version|-h|-v)
    if [ "$1" = --no-sandbox ]; then shift; fi
    ELECTRON_RUN_AS_NODE=1 exec "$here/${name}.bin" "$here/resources/app.asar/bin/mun.js" "$@" ;;
esac
if [ -z "$DISPLAY" ] && [ -n "$WAYLAND_DISPLAY" ]; then set -- --ozone-platform=wayland "$@"; fi
if [ "$(id -u)" = 0 ]; then set -- --no-sandbox "$@"; fi
exec "$here/${name}.bin" "$@"
`,
    { mode: 0o755 },
  );
};
