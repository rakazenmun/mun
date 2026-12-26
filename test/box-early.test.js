import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-early-"));
process.env.MUN_HOME = home;
const mode = path.join(home, "mode");
const fake = path.join(home, "engine.sh");
fs.writeFileSync(
  fake,
  `#!/bin/sh
m=$(cat "${mode}")
case "$1 $2" in
  "image inspect")
    case "$m" in fail) exit 1 ;; slow) sleep 6 ;; esac
    case "$3" in mun-desktop*) exit 1 ;; esac
    exit 0 ;;
  "pull "*) exit 1 ;;
  "build "*) sleep 2; exit 0 ;;
  "exec "*) echo "$*" >> "${home}/said"; echo "in the fake box"; exit 0 ;;
esac
exit 0
`,
  { mode: 0o755 },
);
process.env.MUN_BOX_ENGINE = process.platform === "win32" ? `sh ${fake}` : fake;

const store = await import("../src/store.js");
const box = await import("../src/box.js");
const broker = await import("../src/broker.js");
const { runTool } = await import("../src/tools.js");

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mun-early-work-"));
const agent = { id: "e1", name: "Eve", folder };
const signal = new AbortController().signal;
const mark = path.join(folder, "ran-on-host");
const cmd = "touch ran-on-host && echo hi";
store.setSettings({ boxes: true });

test("a box that fails to start asks first and never runs the command on its own", async () => {
  fs.writeFileSync(mode, "fail");
  const asked = [];
  await assert.rejects(runTool(agent, "run_command", { command: cmd, reason: "test" }, { ask: async (r) => (asked.push(r), "deny"), signal }), /denied/);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].act, box.EARLY);
  assert.equal(box.info().status, "error");
  assert.ok(!fs.existsSync(mark));
});

test("a full access agent that asks for the box gets an error, not this computer", async () => {
  const asked = [];
  await assert.rejects(runTool({ ...agent, full: true }, "run_command", { command: cmd, reason: "test", where: "box" }, { ask: async (r) => (asked.push(r), "allow"), signal }), /Boxes aren't ready/);
  assert.equal(asked.length, 0);
  assert.ok(!fs.existsSync(mark));
});

test("an old Allow Always for a command doesn't cover running it while the box sets up", () => {
  store.addRule("e1", { kind: "command", target: cmd, at: Date.now() });
  assert.equal(broker.allowed(agent, "command", cmd), true);
  assert.equal(broker.allowed(agent, "command", cmd, box.EARLY), false);
  store.addRule("e1", { kind: "command", target: cmd, act: box.EARLY, at: Date.now() });
  assert.equal(broker.allowed(agent, "command", cmd, box.EARLY), true);
  store.removeRule("e1", 1);
  store.removeRule("e1", 0);
});

test("a box that gets ready while you decide runs the command in the box, and the one you changed it to", async () => {
  fs.writeFileSync(mode, "slow");
  const asked = [];
  const ask = async (r) => {
    asked.push(r);
    ctx.edited = "echo changed";
    while (box.info().status !== "ready") await new Promise((res) => setTimeout(res, 50));
    return "allow";
  };
  const ctx = { ask, signal };
  const [mine, full] = await Promise.all([
    runTool(agent, "run_command", { command: cmd, reason: "test" }, ctx),
    runTool({ ...agent, id: "e2", full: true }, "run_command", { command: cmd, reason: "test", where: "box" }, { ask, signal }),
  ]);
  assert.equal(asked.length, 1);
  assert.match(mine.output, /^\[box\]\n\[The user changed your command, so this ran instead: echo changed\]\nexit code 0\nin the fake box/);
  assert.match(fs.readFileSync(path.join(home, "said"), "utf8"), /echo changed$/m);
  assert.match(full.output, /^\[box\]\nexit code 0\nin the fake box/);
  assert.ok(!fs.existsSync(mark));
});

test("building the screen doesn't start the box setup again", async () => {
  fs.writeFileSync(mode, "");
  const going = box.run({ ...agent, id: "e3", screen: true }, "true", { signal });
  while (box.info().status !== "building") await new Promise((res) => setTimeout(res, 20));
  await box.ready();
  assert.equal(box.info().status, "building");
  const asked = [];
  const out = await runTool(agent, "run_command", { command: cmd, reason: "test" }, { ask: async (r) => (asked.push(r), "allow"), signal });
  assert.equal(asked.length, 0);
  assert.match(out.output, /^\[box\]/);
  await going;
  assert.equal(box.info().status, "ready");
});
