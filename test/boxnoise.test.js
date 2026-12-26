import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-noise-"));
const fake = path.join(home, "engine.sh");
fs.writeFileSync(fake, `#!/bin/sh
echo 'time="2026-12-12" level=warning msg="noise"' >&2
case "$1 $2" in
  "image inspect") [ -f "${home}/slow" ] && exec sleep 30; [ -f "${home}/pull-fails" ] && exit 1; exit 0 ;;
  "pull "*) echo "pull access denied" >&2; exit 1 ;;
  "run -d") [ -f "${home}/broken" ] && printf '%s\\n' 'time="2026-12-12" level=fatal msg="disk is \\"full\\"\\ntry later"' >&2 && exit 1; [ -f "${home}/taken" ] && rm "${home}/taken" && printf '%s\\n' 'time="2026-12-12" level=fatal msg="name-store error\\nname \\"'"$4"'\\" is already used by ID \\"a45578a65a0d1234\\""' >&2 && exit 1; echo "$4" > "${home}/made" ;;
  "rm -f") echo "$3" >> "${home}/removed" ;;
  "ps -a") [ -f "${home}/psfails" ] && printf '%s\\n' 'time="2026-12-12" level=fatal msg="template: cannot evaluate field State"' >&2 && exit 1; [ -f "${home}/made" ] && echo "$(cat "${home}/made") running" ;;
  "exec "*) case "$*" in *-metadata*-i?:1*) echo "Option metadata (add metadata) cannot be applied to input url :1" >&2; exit 1 ;; *x11grab*) [ -f "${home}/nostream" ] && echo "[x11grab @ 0x1] Cannot open display :1, error 1." >&2 && echo 'time="2026-12-12" level=fatal msg="exec failed with exit code 1"' >&2 && exit 1; printf '\\377\\330ab\\377\\331'; exec sleep 5 ;; esac; printf QUJD ;;
esac
exit 0
`, { mode: 0o755 });
process.env.MUN_HOME = home;
process.env.MUN_BOX_ENGINE = process.platform === "win32" ? `sh ${fake}` : fake;
const store = await import("../src/store.js");
const box = await import("../src/box.js");
store.setSettings({ boxes: true });
const agent = { id: "a1", name: "Planner", folder: home, screen: true };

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

test("the screen reports each stage until it's live", async () => {
  fs.rmSync(path.join(home, "made"), { force: true });
  const fresh = await import("../src/box.js?stages");
  const { bus } = await import("../src/bus.js");
  const seen = [];
  const note = (p) => {
    const now = p.op === "box" && p.box.screens.a1?.stage;
    if (now && now !== seen.at(-1)) seen.push(now);
  };
  bus.on("out", note);
  await fresh.run(agent, "true");
  const res = Object.assign(new EventEmitter(), { writeHead() {}, write() {}, end() {} });
  await fresh.watchScreen(agent, res);
  await new Promise((r) => setTimeout(r, 300));
  res.emit("close");
  bus.off("out", note);
  assert.deepEqual(seen, ["starting", "ready", "connecting", "live"]);
});

test("a leftover box with the same name gets cleared and the screen still starts", async () => {
  fs.rmSync(path.join(home, "made"), { force: true });
  fs.rmSync(path.join(home, "removed"), { force: true });
  fs.writeFileSync(path.join(home, "taken"), "");
  const fresh = await import("../src/box.js?taken");
  await fresh.run(agent, "true");
  const removed = fs.readFileSync(path.join(home, "removed"), "utf8").trim().split("\n");
  assert.equal(removed.at(-1), "a45578a65a0d1234");
  assert.ok(fs.existsSync(path.join(home, "made")));
  assert.notEqual(fresh.info().screens.a1?.stage, "error");
});

test("a real engine error stays an error and reads as plain text", async () => {
  fs.rmSync(path.join(home, "made"), { force: true });
  fs.writeFileSync(path.join(home, "broken"), "");
  const fresh = await import("../src/box.js?broken");
  await assert.rejects(fresh.run(agent, "true"), (err) => {
    assert.equal(err.message, 'disk is "full" try later');
    return true;
  });
  assert.equal(fresh.info().screens.a1.stage, "error");
  fs.rmSync(path.join(home, "broken"));
});

test("a stream that dies shows a red error with the reason", async () => {
  fs.writeFileSync(path.join(home, "nostream"), "");
  const fresh = await import("../src/box.js?nostream");
  await fresh.run(agent, "true");
  const res = Object.assign(new EventEmitter(), { writeHead() {}, write() {}, end() {} });
  await fresh.watchScreen(agent, res);
  await new Promise((r) => setTimeout(r, 500));
  const now = fresh.info().screens.a1;
  assert.equal(now.stage, "error");
  assert.match(now.error, /stopped before it showed anything \(exit 1\). \[x11grab @ 0x1\] Cannot open display :1/);
  const log = fresh.history();
  assert.ok(log.some((e) => e.kind === "stream" && /^Stream started: .* exec mun-a1-\w+ ffmpeg/.test(e.text)));
  const end = log.find((e) => e.text.startsWith("Stream ended"));
  assert.equal(end.text, "Stream ended: exit 1, no picture");
  assert.match(end.out, /Cannot open display :1, error 1/);
  assert.ok(log.some((e) => e.kind === "cmd" && /run -d --name mun-a1/.test(e.text)));
  await fresh.run(agent, "true");
  assert.equal(fresh.info().screens.a1.stage, "error");
  fs.rmSync(path.join(home, "nostream"));
});

test("the panel says so when the desktop stops or boxes can't be listed", async () => {
  fs.rmSync(path.join(home, "made"), { force: true });
  const fresh = await import("../src/box.js?gone");
  await fresh.run(agent, "true");
  fs.rmSync(path.join(home, "made"));
  await assert.rejects(fresh.watchScreen(agent, {}), /isn't running yet/);
  assert.match(fresh.info().screens.a1.error, /Planner's desktop isn't running/);
  fs.writeFileSync(path.join(home, "psfails"), "");
  await assert.rejects(fresh.watchScreen(agent, {}), /couldn't list its boxes/);
  assert.equal(fresh.info().screens.a1.error, "mun couldn't list its boxes. template: cannot evaluate field State");
  fs.rmSync(path.join(home, "psfails"));
});

test("the stream command runs on a real ffmpeg", { skip: !hasBin("ffmpeg") || !hasBin("Xvfb") }, async () => {
  const { spawn } = await import("node:child_process");
  const x = spawn("Xvfb", [":93", "-screen", "0", "1280x800x24"]);
  await new Promise((r) => setTimeout(r, 800));
  const [bin, ...args] = box.grab("mun93", ":93");
  const run = spawn(bin, args);
  let err = "";
  run.stderr.on("data", (d) => (err += d));
  const got = await new Promise((r) => {
    run.stdout.once("data", (d) => r(d));
    run.on("close", () => r(null));
  });
  run.kill();
  x.kill();
  assert.ok(got, err);
  assert.equal(got[0], 0xff);
});

function hasBin(b) {
  return (process.env.PATH || "").split(path.delimiter).some((d) => fs.existsSync(path.join(d, b)));
}
