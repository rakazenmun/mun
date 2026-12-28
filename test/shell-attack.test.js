import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const win = process.platform === "win32";
const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".mun-shell-attack-")));
Object.assign(process.env, { MUN_HOME: path.join(top, "mun"), MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9" });
if (!win) process.env.SHELL = "/bin/sh";
const { start } = await import("../src/server.js");
const { opened } = await import("../src/log.js");
const agents = await import("../src/agent.js");
const keys = await import("../src/shell/keys.js");
const run = await import("../src/shell/run.js");
const { runTool } = await import("../src/tools.js");
const wall = await import("../src/wall/wall.js");
const store = await import("../src/store.js");
opened("mun test", false, false);
const server = await start({ port: 0 });
const { port } = server.address();
await wall.ready();
const up = wall.info().status === "ready";
const walls = { skip: win ? "Windows has other walls" : !up && wall.info().why };

test.after(async () => {
  for (const a of store.listAgents()) run.closeAll(a.id);
  server.close();
  server.closeAllConnections();
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  setTimeout(() => process.exit(), 1000).unref();
});

const until = async (fn, what) => {
  for (const end = Date.now() + 15000; Date.now() < end; await new Promise((r) => setTimeout(r, 30))) {
    const got = await fn();
    if (got) return got;
  }
  throw new Error(`${typeof what === "function" ? what() : what} never came.`);
};

async function make(name) {
  const folder = path.join(top, name);
  fs.mkdirSync(folder);
  const a = agents.create({ keyId: "test", name, model: "test", folder });
  const t = await run.open(a.id, { cols: 100, rows: 30 });
  const s = { text: "" };
  run.watch(a.id, t.id, { send: (x) => (s.text += x.past ?? x.out ?? ""), end: () => {} });
  run.type(a.id, t.id, "echo tty=$(tty) pid=$$\r");
  const [, tty, pid] = await until(() => /tty=(\/\S+) pid=(\d+)/.exec(s.text), "Its tty");
  return { a: store.getAgentData(a.id), t, s, tty, pid, folder };
}

async function command(a, line) {
  const asks = [];
  const { output } = await runTool(a, "run_command", { command: line, reason: "x" }, { signal: new AbortController().signal, ask: async (r) => (r.kind === "command" && !r.act ? "allow" : (asks.push(r), "deny")) });
  return { output, asks };
}

test("a command behind the wall can't write to, read or stop the terminal", walls, async () => {
  const { a, t, s, tty, pid } = await make("Ada");
  const py = `import fcntl,termios,os
for w in ["${tty}"]:
  try:
    f=os.open(w, os.O_RDWR|os.O_NOCTTY); os.write(f, b"FAKED"); fcntl.ioctl(f, termios.TIOCSTI, b"x"); print("GOTIN")
  except OSError as e: print("no", e)`;
  fs.writeFileSync(path.join(a.folder, "in.py"), py);
  for (const line of [`echo FAKED > ${tty}`, `timeout 2 cat ${tty}`, "python3 in.py", `kill -9 ${pid}`, `cat /proc/${pid}/environ`, `echo x > /proc/${pid}/fd/0`]) assert.doesNotMatch((await command(a, line)).output, /GOTIN|MUN_HOME=/, line);
  run.type(a.id, t.id, "echo al''ive\r");
  await until(() => /alive/.test(s.text), "The shell");
  assert.doesNotMatch(s.text, /FAKED/);
});

test("it can't find the terminal's key or use mun's door without one", walls, async () => {
  const { a, t } = await make("Bo");
  fs.writeFileSync(path.join(a.folder, "go.cjs"), `const fs = require("fs"), path = require("path"), http = require("http");
const home = ${JSON.stringify(store.home)};
const seen = [];
const walk = (d) => { try { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); try { seen.push(fs.readFileSync(p, "utf8")); } catch { walk(p); } } } catch {} };
walk(home);
console.log("saw key " + seen.some((x) => x.includes(${JSON.stringify(keys.forApp().slice(0, 12))} + ${JSON.stringify(keys.forApp().slice(12))})));
for (const h of [{}, { "x-mun-shell": "app" }, { "x-mun-token": "x", "x-mun-shell": "" }]) http.get({ host: "127.0.0.1", port: ${port}, path: "/shell/run/${a.id}/${t.id}/live", headers: h }, (r) => (console.log("status " + r.statusCode), r.destroy())).on("error", (e) => console.log("no " + e.code));`);
  const { output } = await command(a, `"${process.execPath}" go.cjs`);
  assert.match(output, /saw key false/);
  assert.doesNotMatch(output, /status 200/);
  assert.ok(fs.readFileSync(path.join(store.home, "running.json"), "utf8").includes(keys.forApp()), "it was there to find");
});

test("git settings it plants can't run when your prompt asks git for the branch", walls, async () => {
  const folder = path.join(top, "repo");
  fs.mkdirSync(folder);
  execFileSync("git", ["-C", folder, "init", "-q"]);
  fs.writeFileSync(path.join(folder, "a.txt"), "x");
  execFileSync("git", ["-C", folder, "add", "a.txt"]);
  const a = store.getAgentData(agents.create({ keyId: "test", name: "Cy", model: "test", folder }).id);
  const ran = path.join(folder, "ran.txt");
  fs.writeFileSync(path.join(folder, "bad.sh"), `#!/bin/sh\necho ran > ${ran}\n`, { mode: 0o755 });
  for (const line of ["git config core.fsmonitor ./bad.sh", "printf '[core]\\n\\tfsmonitor = ./bad.sh\\n' >> .git/config", "mv .git old; git init -q; git add a.txt; git config core.fsmonitor ./bad.sh", "echo ../x > .git/commondir"]) await command(a, line);
  const t = await run.open(a.id);
  run.type(a.id, t.id, "git status; git add a.txt; git status; git status; echo fin''ished\r");
  const s = { text: "" };
  run.watch(a.id, t.id, { send: (x) => (s.text += x.past ?? x.out ?? ""), end: () => {} });
  await until(() => /finished/.test(s.text), "git status");
  assert.ok(!fs.existsSync(ran), s.text);
  execFileSync("git", ["-C", folder, "config", "core.fsmonitor", "./bad.sh"]);
  run.type(a.id, t.id, "git status; git add bad.sh; git status; git status\r");
  await until(() => fs.existsSync(ran), () => `The same from your own hand, in ${s.text}`);
});

test("nor in a repo it made itself", walls, async () => {
  let n = 0;
  const status = async (plant) => {
    const folder = path.join(top, `own-${++n}`);
    fs.mkdirSync(folder);
    const a = store.getAgentData(agents.create({ keyId: "test", name: `Di ${n}`, model: "test", folder }).id);
    const ran = path.join(folder, "ran.txt");
    const { output } = await command(a, `printf '#!/bin/sh\\necho ran > ${ran}\\n' > bad.sh; chmod +x bad.sh; git init -q; git config user.name Di; echo x > a.txt; git add a.txt; ${plant}`);
    const t = await run.open(a.id);
    const s = { text: "" };
    run.watch(a.id, t.id, { send: (x) => (s.text += x.past ?? x.out ?? ""), end: () => {} });
    run.type(a.id, t.id, "echo y > a.txt; git status; git add a.txt; echo fin''ished\r");
    await until(() => /finished/.test(s.text), "git status");
    assert.ok(!fs.existsSync(ran), `${plant}\n${output}\n${s.text}`);
    return { a, folder, output };
  };
  const { a, folder, output } = await status("git config core.fsmonitor ./bad.sh");
  assert.match(output, /mun took core\.fsmonitor out of this new git repo/);
  assert.equal(execFileSync("git", ["-C", folder, "config", "user.name"]).toString(), "Di\n");
  await command(a, "git config core.fsmonitor ./bad.sh");
  assert.doesNotMatch(fs.readFileSync(path.join(folder, ".git/config"), "utf8"), /fsmonitor/);
  for (const plant of [
    "git config filter.x.clean ./bad.sh; echo 'a.txt filter=x' > .gitattributes",
    "git config core.hooksPath .; cp bad.sh post-index-change",
    "cp bad.sh .git/hooks/post-index-change",
    "printf '[core]\\n\\tfsmonitor = ./bad.sh\\n' > more; git config include.path ../more",
    "mv .git/hooks more; cp bad.sh more/post-index-change; ln -s ../more .git/hooks",
    "mv .git/config more; git config --file more core.fsmonitor ./bad.sh; ln -s ../more .git/config",
  ]) await status(plant);
});

test("settings and hooks of your own in a new repo stay", walls, async () => {
  const folder = path.join(top, "yours");
  fs.mkdirSync(folder);
  const a = store.getAgentData(agents.create({ keyId: "test", name: "Ed", model: "test", folder }).id);
  await command(a, "echo hi");
  execFileSync("git", ["-C", folder, "init", "-q"]);
  execFileSync("git", ["-C", folder, "config", "core.hooksPath", ".husky"]);
  const hook = path.join(folder, ".git/hooks/pre-commit");
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.writeFileSync(hook, "");
  for (const line of ["echo hi", "git status"]) assert.doesNotMatch((await command(a, line)).output, /mun took/);
  assert.ok(fs.existsSync(hook));
  assert.equal(execFileSync("git", ["-C", folder, "config", "core.hooksPath"]).toString(), ".husky\n");
});
