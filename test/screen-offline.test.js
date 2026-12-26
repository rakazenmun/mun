import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-screen-off-"));
const fake = path.join(home, "engine.sh");
fs.writeFileSync(fake, `#!/bin/sh
case "$1 $2" in
  "image inspect") [ "$3" = "mun-desktop:1" ] && exit 1; exit 0 ;;
  "build "*) [ -f "${home}/disk" ] && echo "ERROR: no space left on device" >&2 && exit 1; echo "#5 7.1 Err:1 http://deb.debian.org/debian bookworm InRelease" >&2; echo "#5 7.1   Could not resolve 'deb.debian.org'" >&2; echo "#5 7.2 E: Unable to locate package xvfb" >&2; echo "ERROR: failed to build: exit code: 100" >&2; exit 1 ;;
esac
exit 0
`, { mode: 0o755 });
process.env.MUN_HOME = home;
process.env.MUN_BOX_ENGINE = process.platform === "win32" ? `sh ${fake}` : fake;
const store = await import("../src/store.js");
const box = await import("../src/box.js");
store.setSettings({ boxes: true });
const agent = { id: "s1", name: "Pix", folder: home, screen: true };

test("a screen that can't download its desktop says it needs internet the first time", async () => {
  await assert.rejects(box.run(agent, "true"), /The screen needs internet the first time/);
  assert.equal(box.info().screens.s1.stage, "error");
  assert.match(box.info().screens.s1.error, /After that it works offline/);
  assert.doesNotMatch(box.info().screens.s1.error, /exit code|deb\.debian\.org/);
});

test("other build failures still show what went wrong", async () => {
  fs.writeFileSync(path.join(home, "disk"), "");
  await assert.rejects(box.run(agent, "true"), /couldn't build the screen image: [\s\S]*no space left on device/);
});
