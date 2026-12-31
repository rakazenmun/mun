import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-cmd-"));
process.env.MUN_COMMAND_LIMIT = "2000";
const engine = path.join(process.env.MUN_HOME, "engine");
const { runTool, endLeft, sweep } = await import("../src/tools.js");

const { same, startedAt } = await import("../src/procs.js");

const agent = { id: "c1", name: "C", folder: fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-cmd-f-"))), full: true };
const run = (command, signal = new AbortController().signal) => runTool(agent, "run_command", { command, reason: "test" }, { signal, ask: async () => "allow" });
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return !/^Z/.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1] || "");
  } catch (err) {
    return err.code === "ENOENT" && err.path && process.platform !== "linux";
  }
};
const until = async (check, tries = 200) => {
  for (let i = 0; i < tries; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
};
const win = process.platform === "win32";
const unix = { skip: win };

test("a server started with & doesn't hang the agent, keeps running, and ends with it", async () => {
  fs.writeFileSync(path.join(agent.folder, "s.cjs"), 'console.log("pid", process.pid); setTimeout(() => {}, 30000);');
  const start = Date.now();
  const res = await run(win ? "start /b node s.cjs" : "node s.cjs &");
  assert.ok(Date.now() - start < 1900);
  assert.match(res.output, /^\[host\]\nexit code 0\npid \d+/);
  assert.match(res.output, /still running/);
  const pid = Number(/pid (\d+)/.exec(res.output)[1]);
  assert.ok(alive(pid));
  await endLeft("c1");
  await until(() => !alive(pid));
});

test("one that sends its output to a file ends with the agent too", unix, async () => {
  const res = await run("node s.cjs > s.log 2>&1 &");
  assert.match(res.output, /still running/);
  await until(() => /pid \d+/.test(fs.readFileSync(path.join(agent.folder, "s.log"), "utf8")));
  const pid = Number(/pid (\d+)/.exec(fs.readFileSync(path.join(agent.folder, "s.log"), "utf8"))[1]);
  await endLeft("c1");
  await until(() => !alive(pid));
  assert.doesNotMatch((await run("true > t.log 2>&1 &")).output, /still running/);
});

test("what a command started ends when mun opens again after it was killed", async () => {
  const file = path.join(agent.folder, "pid");
  fs.writeFileSync(path.join(agent.folder, "hold.cjs"), `require("fs").writeFileSync(${JSON.stringify(file)}, String(process.pid)); setTimeout(() => {}, 60000);`);
  const code = `const { runTool } = await import(${JSON.stringify(new URL("../src/tools.js", import.meta.url).href)}); await runTool(${JSON.stringify(agent)}, "run_command", { command: "node hold.cjs", reason: "test" }, { signal: new AbortController().signal, ask: async () => "allow" });`;
  const mun = spawn(process.execPath, ["--input-type=module", "-e", code], { env: { ...process.env, MUN_COMMAND_LIMIT: "60000" }, stdio: "ignore" });
  const over = new Promise((r) => mun.on("exit", r));
  await until(() => fs.existsSync(file) && fs.readFileSync(file, "utf8"), 1000);
  const pid = Number(fs.readFileSync(file, "utf8"));
  const noted = path.join(process.env.MUN_HOME, "commands.json");
  await until(() => fs.existsSync(noted) && fs.readFileSync(noted, "utf8").includes('"pid"'));
  mun.kill("SIGKILL");
  await over;
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(alive(pid));
  sweep();
  await until(() => !alive(pid));
});

test("a command counts as the same one when a slow start put its note seconds late", () => {
  const at = startedAt(process.pid);
  assert.deepEqual([-60000, -4000, 0, 2000, 10000, 60000].map((ms) => same(process.pid, at + ms)), [false, false, true, true, true, false]);
});

test("mun leaves a program alone when it started long after the command it noted", async () => {
  const other = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
  const old = Date.now() - 6e5;
  fs.writeFileSync(path.join(process.env.MUN_HOME, "commands.json"), JSON.stringify([{ pid: process.pid, at: old, seen: old }, { pid: process.pid, at: old, seen: old, left: true, boot: 1 }]));
  sweep();
  await new Promise((r) => setTimeout(r, 1000));
  assert.ok(alive(other.pid));
  other.kill();
});

test("a process that left the command's group doesn't hang the agent", unix, async () => {
  const res = await run(`${JSON.stringify(process.execPath)} -e "require('child_process').spawn('sleep', ['4'], { detached: true, stdio: 'inherit' }).unref()"`);
  assert.match(res.output, /exit code 0/);
});

test("a command that runs too long says so", async () => {
  const res = await run(`${JSON.stringify(process.execPath)} -e "console.log('up'); setTimeout(() => {}, 20000)"`);
  assert.match(res.output, /^\[host\]\nstopped after 2 seconds\nup/);
});

test("a command gets the minutes the agent asks for, up to 30", async () => {
  const slow = `${JSON.stringify(process.execPath)} -e "setTimeout(() => console.log('built'), 3000)"`;
  const go = (minutes) => runTool(agent, "run_command", { command: slow, reason: "test", minutes }, { signal: new AbortController().signal, ask: async () => "allow" });
  const [short, long, more, odd] = await Promise.all([go(), go(1), go(9999), go("soon")]);
  assert.match(short.output, /stopped after 2 seconds[^]*set, up to 30\.$/);
  for (const r of [long, more]) assert.match(r.output, /^\[host\]\nexit code 0\nbuilt\s*$/);
  assert.match(odd.output, /stopped after 2 seconds/);
});

test("the output shows while a command still runs", async () => {
  const seen = [];
  const code = "let n = 0; const t = setInterval(() => (console.log('line', ++n), n === 5 && clearInterval(t)), 250)";
  await runTool(agent, "run_command", { command: `${JSON.stringify(process.execPath)} -e "${code}"`, reason: "test" }, { signal: new AbortController().signal, ask: async () => "allow", show: (t) => seen.push(t) });
  assert.match(seen[0], /^line 1\r?\n/);
  assert.ok(!seen[0].includes("line 5"));
  const n = seen.length;
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(seen.length, n);
});

test("a normal command has no extra note", async () => {
  assert.match((await run("echo hi")).output, /^\[host\]\nexit code 0\nhi\r?\n?$/);
});

test("a very long box output keeps its end, where the error is", unix, async () => {
  fs.writeFileSync(engine, `#!/usr/bin/env node\nconst a = process.argv.slice(2);\nif (a[0] === "exec") { process.stdout.write("line\\n".repeat(60000) + "Error: the build failed\\n"); } else console.log(a.includes("--format") ? "" : "ok");\n`, { mode: 0o755 });
  process.env.MUN_BOX_ENGINE = engine;
  const store = await import("../src/store.js");
  const box = await import("../src/box.js");
  store.setSettings({ boxes: true });
  await box.ready();
  const out = await box.run({ ...agent, full: false }, "make", {});
  assert.match(out, /Error: the build failed\s*$/);
  assert.ok(out.length < 17000);
});
