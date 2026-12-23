import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-cmd-"));
process.env.MUN_COMMAND_LIMIT = "2000";
const engine = path.join(process.env.MUN_HOME, "engine");
const { runTool, endLeft } = await import("../src/tools.js");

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
const until = async (check) => {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
};
const unix = { skip: process.platform === "win32" };

test("a server started with & doesn't hang the agent, keeps running, and ends with it", unix, async () => {
  const start = Date.now();
  const res = await run("sleep 30 & echo pid $!");
  assert.ok(Date.now() - start < 1900);
  assert.match(res.output, /^\[host\]\nexit code 0\npid \d+/);
  assert.match(res.output, /still running/);
  const pid = Number(/pid (\d+)/.exec(res.output)[1]);
  assert.ok(alive(pid));
  endLeft("c1");
  await until(() => !alive(pid));
});

test("a process that left the command's group doesn't hang the agent", unix, async () => {
  const res = await run(`${JSON.stringify(process.execPath)} -e "require('child_process').spawn('sleep', ['4'], { detached: true, stdio: 'inherit' }).unref()"`);
  assert.match(res.output, /exit code 0/);
});

test("a command that runs too long says so", async () => {
  const res = await run(`${JSON.stringify(process.execPath)} -e "console.log('up'); setTimeout(() => {}, 20000)"`);
  assert.match(res.output, /^\[host\]\nstopped after 2 seconds\nup/);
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
