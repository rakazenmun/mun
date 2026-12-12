import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-noise-"));
const fake = path.join(home, "engine.sh");
fs.writeFileSync(fake, `#!/bin/sh
echo 'time="2026-12-12" level=warning msg="noise"' >&2
case "$1 $2" in
  "image inspect") [ -f "${home}/slow" ] && exec sleep 30; [ -f "${home}/pull-fails" ] && exit 1; exit 0 ;;
  "pull "*) echo "pull access denied" >&2; exit 1 ;;
  "exec "*) printf QUJD ;;
esac
exit 0
`, { mode: 0o755 });
process.env.MUN_HOME = home;
process.env.MUN_BOX_ENGINE = fake;
const store = await import("../src/store.js");
const box = await import("../src/box.js");
store.setSettings({ boxes: true });
const agent = { id: "a1", folder: home, screen: true };

test("warnings on stderr don't end up in a screenshot", async () => {
  const shot = await box.look(agent);
  assert.equal(shot.data, "QUJD");
});

test("a setup that fails says which step failed", async () => {
  fs.writeFileSync(path.join(home, "pull-fails"), "");
  const fresh = await import("../src/box.js?again");
  await assert.rejects(fresh.ready(), /couldn't finish downloading the box image: [\s\S]*pull access denied/);
  assert.match(fresh.info().error, /pull access denied/);
});

test("a slow setup never holds the screen stream and can be cancelled", async () => {
  fs.rmSync(path.join(home, "pull-fails"));
  fs.writeFileSync(path.join(home, "slow"), "");
  const fresh = await import("../src/box.js?slow");
  const setup = fresh.ready();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(fresh.info().status, "starting");
  const at = Date.now();
  await assert.rejects(fresh.watchScreen(agent, {}), /isn't running yet/);
  assert.ok(Date.now() - at < 2000);
  fresh.cancel();
  await assert.rejects(setup, /You cancelled the box setup/);
  assert.equal(fresh.info().status, "error");
  fs.rmSync(path.join(home, "slow"));
});
