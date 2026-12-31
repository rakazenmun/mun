import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "./mock.js";

const win = process.platform === "win32";
const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".mun-asks-walls-")));
const vault = win ? path.join(os.homedir(), ".aws", `mun-asks-${process.pid}`) : top;
fs.mkdirSync(vault, { recursive: true });
const secret = path.join(vault, "taxes.txt");
fs.writeFileSync(secret, "hidden-word\n");
const script = (f) => fs.existsSync(f) && fs.readFileSync(f).subarray(0, 2).toString() === "#!";
process.env.PATH = process.env.PATH.split(path.delimiter).filter((d) => !script(path.join(d, "git"))).join(path.delimiter);
process.env.MUN_HOME = path.join(top, "mun");
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const mock = await mockServer();
const { start } = await import("../src/server.js");
const wall = await import("../src/wall/wall.js");
const broker = await import("../src/broker.js");
const store = await import("../src/store.js");
const { runTool, paths } = await import("../src/tools.js");
const { clear } = await import("../src/copies.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
await wall.ready();
const on = { skip: wall.info().status !== "ready" && wall.info().why };

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

const key = await api("POST", "/api/keys", { label: "local", provider: "ollama", url: mock.url });
const ada = await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "qwen3:8b" });
const file = (p) => path.join(ada.folder, p);
const state = () => api("GET", "/api/state");
const waits = (was) => until(async () => (await state()).requests.find((r) => r.id !== was));
const idle = () => until(async () => !mock.queue.ollama.length && (await state()).agents[0].status === "idle");
const last = async () => (await api("GET", `/api/agents/${ada.id}`)).events.filter((e) => e.type === "tool").at(-1);
const answer = (r, data) => api("POST", `/api/requests/${r.id}`, data);
const show = `${win ? "type" : "cat"} "${secret}"`;

async function go(...commands) {
  mock.queue.ollama.push(...commands.map((command) => [{ tool: "run_command", input: { command, reason: "try" } }]), [{ tool: "send_message", input: { to: "user", text: "ok" } }]);
  await api("POST", "/api/chat", { to: "Ada", text: "go" });
}

test.beforeEach(() => store.dropRules(ada.id, () => true));
test.after(async () => {
  server.close();
  mock.server.close();
  await clear(top);
  await clear(vault);
});

test("the wall holds the changed command, and asks about that one", on, async () => {
  await go("echo one> one.txt");
  const first = await waits();
  assert.ok(first.walled);
  await answer(first, { choice: "once", command: `echo two>> two.txt && ${show}` });
  const next = await waits(first.id);
  assert.deepEqual([next.kind, next.target, next.command], ["path", secret, `echo two>> two.txt && ${show}`]);
  assert.match((await answer(next, { choice: "once", command: "echo three> three.txt" })).error, /Only a command can be changed/);
  await answer(next, { choice: "deny" });
  await idle();
  const step = await last();
  assert.equal(step.label, `echo two>> two.txt && ${show}`);
  assert.doesNotMatch(step.output, /hidden-word/);
  assert.match(step.output, /The user changed your command, so this ran instead: echo two[\s\S]*The user said no/);
  assert.deepEqual(["one.txt", "two.txt", "three.txt"].map((f) => fs.existsSync(file(f))), [false, true, false]);
});

test("a yes to what the wall stopped runs the changed command again and not the first one", on, async () => {
  await go("echo one> first.txt");
  const first = await waits();
  await answer(first, { choice: "once", command: show });
  await answer(await waits(first.id), { choice: "once" });
  await idle();
  assert.match((await last()).output, /hidden-word/);
  assert.ok(!fs.existsSync(file("first.txt")));
});

test("Allow Always on a changed command holds behind the wall only", on, async () => {
  await go("echo a> a.txt", "echo b> b.txt");
  await answer(await waits(), { choice: "always", command: "echo b> b.txt" });
  await idle();
  assert.deepEqual(store.rulesFor(ada.id).map((r) => [r.target, r.walled]), [["echo b> b.txt", true]]);
  await wall.change({ walls: false });
  try {
    await go("echo b> b.txt");
    const r = await waits();
    assert.equal(r.again, "wall");
    await answer(r, { choice: "deny" });
    await idle();
  } finally {
    await wall.change({ walls: true });
  }
});

test("a command that already ran or that you picked can't be changed", async () => {
  for (const act of [wall.LOOSE, wall.NET, "setup"]) {
    const wait = broker.ask(store.getAgentData(ada.id), { kind: "command", act, target: "npm ci" });
    const { id } = broker.list()[0];
    assert.match((await answer({ id }, { choice: "once", command: "rm x" })).error, /Only a command can be changed/);
    assert.equal(broker.list().length, 1);
    await answer({ id }, { choice: "deny" });
    assert.equal((await wait).choice, "deny");
  }
});

const git = (...args) => execFileSync("git", ["-C", ada.folder, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" });
async function reads(command, between = () => {}) {
  const asked = [];
  const ask = async (r) => {
    asked.push(r);
    between();
    return "allow";
  };
  const { output } = await runTool(store.getAgentData(ada.id), "run_command", { command, reason: "look" }, { signal: new AbortController().signal, ask });
  return { asked, output };
}

test("a command that only reads says the same behind the wall", on, async () => {
  git("init", "-q", "-b", "main");
  fs.writeFileSync(file("note.txt"), "one\n");
  git("add", "note.txt");
  git("commit", "-qm", "first");
  fs.writeFileSync(file("note.txt"), "one\ntwo words\n");
  for (const command of ["git diff", "git log --oneline -1", 'git diff -- "note.txt"', ...(win ? [] : ["cat note.txt | grep -n two", "git diff | head -3"])]) {
    const walled = await reads(command);
    assert.deepEqual(walled.asked.map((r) => r.reads), [true], command);
    await wall.change({ walls: false });
    const free = await reads(command).finally(() => wall.change({ walls: true }));
    assert.equal(walled.output, free.output);
    assert.match(walled.output, /exit code 0/);
  }
});

test("a file swapped for a link after the check stays unread, and nothing asks to get past the wall", { skip: on.skip || (win && "cmd has no cat") }, async () => {
  fs.writeFileSync(file("mine.txt"), "mine\n");
  const { asked, output } = await reads("cat mine.txt", () => {
    fs.rmSync(file("mine.txt"));
    fs.symlinkSync(secret, file("mine.txt"));
  });
  fs.rmSync(file("mine.txt"));
  assert.doesNotMatch(output, /hidden-word/);
  assert.equal(asked.length, 1);
});

test("git settings planted after the check can't run code outside the wall", on, async () => {
  const mark = path.join(vault, "ran.txt");
  const was = fs.readFileSync(file(".git/config"), "utf8");
  const run = win ? `cmd /c echo x > ${mark.replaceAll("\\", "/")}` : `touch ${mark}; cat`;
  await reads("git diff", () => {
    fs.writeFileSync(file(".gitattributes"), "* filter=bad diff=bad\n");
    fs.appendFileSync(file(".git/config"), `[filter "bad"]\n\tclean = "${run}"\n[diff "bad"]\n\ttextconv = "${run}"\n`);
  });
  fs.writeFileSync(file(".git/config"), was);
  fs.rmSync(file(".gitattributes"));
  assert.ok(!fs.existsSync(mark));
});

test("a program in the agent's own temp folder or cache never stands in for the real one", on, async () => {
  const bins = paths.get(ada.id);
  for (const name of ["tmp", "cache"]) {
    const dir = path.join(store.agentDir(ada.id), name, "bin");
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(process.execPath, path.join(dir, win ? "git.exe" : "git"));
    paths.set(ada.id, `${dir}${path.delimiter}${process.env.PATH}`);
    assert.deepEqual((await reads("git diff")).asked.map((r) => !!r.reads), [false]);
    fs.rmSync(dir, { recursive: true, maxRetries: 10, retryDelay: 300 });
  }
  bins ? paths.set(ada.id, bins) : paths.delete(ada.id);
});

test("what a command changed is the agent's own, also when the wall stopped it once", on, async () => {
  const ctx = { signal: new AbortController().signal, ask: async () => "allow" };
  const a = store.getAgentData(ada.id);
  await runTool(a, "write_file", { path: "own.txt", content: "one\n" }, ctx);
  const { output } = await runTool(a, "run_command", { command: `echo two>> own.txt && ${show}`, reason: "x" }, ctx);
  assert.match(output, /hidden-word/);
  await runTool(a, "write_file", { path: "own.txt", content: "three\n" }, ctx);
  assert.equal(fs.readFileSync(file("own.txt"), "utf8"), "three\n");
});

test("the walls move with an agent to the first repo it gets, and open for the second", on, async () => {
  const sh = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=Me", "-c", "user.email=me@x", ...args]);
  const [one, two] = ["one", "two"].map((name) => {
    const dir = path.join(top, name);
    fs.mkdirSync(dir);
    sh(dir, "init", "-q", "-b", "main");
    sh(dir, "commit", "-q", "--allow-empty", "-m", "first");
    return dir;
  });
  const b = await api("POST", "/api/agents", { keyId: key.id, name: "Bo", model: "qwen3:8b" });
  const run = async (command) => {
    const asked = [];
    const ask = async (r) => (r.kind === "path" ? (asked.push(r.target), "deny") : "allow");
    await runTool(store.getAgentData(b.id), "run_command", { command, reason: "x" }, { signal: new AbortController().signal, ask });
    return asked;
  };
  await run("echo hi");
  const { folder, git } = await api("POST", `/api/agents/${b.id}/folders`, { folder: one });
  assert.ok(store.sameDir(git.repo, one));
  await run("echo mine> here.txt");
  assert.ok(fs.existsSync(path.join(folder, "here.txt")));
  await run(`echo no> "${path.join(one, "bad.txt")}"`);
  assert.deepEqual(fs.readdirSync(one), [".git"]);
  assert.deepEqual(await run(show), [secret]);
  const { repos } = await api("POST", `/api/agents/${b.id}/folders`, { folder: two });
  await run(`echo mine> "${path.join(repos[1].folder, "there.txt")}"`);
  assert.ok(fs.existsSync(path.join(repos[1].folder, "there.txt")));
});
