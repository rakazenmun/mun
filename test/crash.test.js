import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mockServer } from "./mock.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const mock = await mockServer();
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-crash-"));
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mun-crash-box-"));
fs.writeFileSync(path.join(home, "keys.json"), JSON.stringify([{ id: "k1", provider: "ollama", label: "Ollama", secret: "", url: mock.url, added: 1 }]));
fs.writeFileSync(path.join(home, "agents.json"), JSON.stringify([{ id: "a1", keyId: "k1", name: "Doall", model: "qwen3:8b", role: "", folder, full: true, added: 1 }]));

let mun = null;

function open() {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [path.join(root, "bin", "mun.js")], { env: { ...process.env, MUN_HOME: home, PORT: "0", MUN_NO_OPEN: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9" }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => {
      out += d;
      const m = /localhost:(\d+)\/\?k=(\w+)/.exec(out);
      if (m) done((mun = { child, base: `http://localhost:${m[1]}`, token: m[2] }));
    });
    child.stderr.on("data", (d) => (err += d));
    child.on("exit", (code) => fail(new Error(`mun quit with ${code}\n${err}`)));
  });
}

function crash() {
  const { child } = mun;
  mun = null;
  return new Promise((done) => {
    child.removeAllListeners("exit");
    child.on("exit", done);
    child.kill("SIGKILL");
  });
}

async function api(method, url, data) {
  const res = await fetch(mun.base + url, { method, headers: { "x-mun-token": mun.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error("timed out");
}

const agent = () => api("GET", "/api/agents/a1");
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

if (process.platform === "win32") process.exit(0);

test.after(async () => {
  if (mun) await crash();
  mock.server.close();
});

const fake = `#!/usr/bin/env node
const [host, port] = process.env.OLLAMA_HOST.split(":");
require("http").createServer((q, s) => s.end(q.url === "/api/tags" ? '{"models":[]}' : '{"version":"0.0.1"}')).listen(Number(port), host);
`;

test("a crash mid reply leaves a note and the next message still works", async () => {
  await open();
  mock.queue.ollama.push([{ thinking: "let me think" }, { text: "half a rep" }, { wait: true }]);
  await api("POST", "/api/chat", { to: "Doall", text: "first ask" });
  await until(() => mock.queue.live === 1);
  await until(async () => (await agent()).agent.status === "working");
  await new Promise((r) => setTimeout(r, 200));
  await crash();
  assert.match(fs.readFileSync(path.join(home, "agents", "a1", "history.json"), "utf8"), /first ask/);
  await open();
  const a = await agent();
  assert.deepEqual([a.agent.status, a.agent.cut, a.agent.ended], ["idle", true, "stopped"]);
  const ins = a.events.filter((e) => e.type === "msg" && e.dir === "in");
  assert.deepEqual(ins.map((e) => e.text), ["first ask"]);
  assert.ok(a.events.some((e) => e.cut && /closed while/.test(e.text)), JSON.stringify(a.events));
  mock.queue.ollama.push([{ tool: "send_message", input: { to: "user", text: "all good" } }], [{ text: "" }]);
  await api("POST", "/api/chat", { to: "Doall", text: "second ask" });
  const done = await until(async () => {
    const x = await agent();
    return x.events.some((e) => e.type === "msg" && e.dir === "out" && e.text === "all good") && x.agent.status === "idle" && x;
  });
  assert.equal(done.events.filter((e) => e.type === "msg" && e.dir === "out").length, 1);
  const { chat } = await api("GET", "/api/state");
  assert.equal(chat.filter((m) => m.text === "first ask").length, 1);
});

test("a crash mid command kills the command when mun opens again", async () => {
  const mark = path.join(folder, "still-running");
  mock.queue.ollama.push([{ tool: "run_command", input: { command: `sleep 0.3; while true; do date > "${mark}"; sleep 0.2; done`, reason: "test" } }]);
  await api("POST", "/api/chat", { to: "Doall", text: "run it" });
  await until(() => fs.existsSync(mark));
  await crash();
  const pids = () => execFileSync("ps", ["-eo", "pid=,args="]).toString().split("\n").filter((l) => l.includes(mark) && !l.includes("ps -eo")).map((l) => Number(l.trim().split(/\s+/)[0]));
  assert.ok(pids().length, "the command should outlive the crash");
  await open();
  await until(() => pids().every((p) => !alive(p)));
  fs.rmSync(mark, { force: true });
  await new Promise((r) => setTimeout(r, 500));
  assert.ok(!fs.existsSync(mark));
  const a = await agent();
  assert.equal(a.agent.cut, true);
  const cut = a.events.findLast((e) => e.type === "tool");
  assert.equal(cut.status, "failed");
  assert.match(cut.output, /closed before this finished/);
});

test("mun opened twice by mistake leaves the first one's work alone", async () => {
  const mark = path.join(folder, "first-one");
  mock.queue.ollama.push([{ tool: "run_command", input: { command: `touch "${mark}"; sleep 2.5; echo made it`, reason: "test" } }], [{ tool: "send_message", input: { to: "user", text: "done" } }], [{ text: "" }]);
  await api("POST", "/api/chat", { to: "Doall", text: "take a while" });
  await until(() => fs.existsSync(mark));
  await new Promise((r) => setTimeout(r, 300));
  for (const port of [new URL(mun.base).port, "0"]) {
    const two = spawnSync(process.execPath, [path.join(root, "bin", "mun.js")], { env: { ...process.env, MUN_HOME: home, PORT: port, MUN_NO_OPEN: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9" }, encoding: "utf8", timeout: 10000 });
    assert.equal(two.status, 1);
    assert.match(two.stderr, /mun is already open/);
  }
  const done = await until(async () => (await agent()).events.find((e) => e.type === "tool" && e.label?.includes("first-one") && e.status !== "running"));
  assert.match(done.output, /made it/);
  await until(async () => (await agent()).agent.status === "idle");
});

test("a crash while an ask is open drops the ask and marks the tool cut", async () => {
  await api("PATCH", "/api/agents/a1", { full: false });
  const outside = path.join(os.tmpdir(), `mun-crash-outside-${process.pid}.txt`);
  mock.queue.ollama.push([{ tool: "write_file", input: { path: outside, content: "x", reason: "test" } }]);
  await api("POST", "/api/chat", { to: "Doall", text: "write outside" });
  await until(async () => (await api("GET", "/api/state")).requests.length === 1);
  await crash();
  await open();
  const state = await api("GET", "/api/state");
  assert.deepEqual(state.requests, []);
  const a = await agent();
  assert.equal(a.agent.cut, true);
  const cut = a.events.findLast((e) => e.type === "tool");
  assert.equal(cut.name, "write_file");
  assert.equal(cut.status, "failed");
  assert.ok(a.events.at(-1).type === "note" && /closed while/.test(a.events.at(-1).text));
  assert.ok(!fs.existsSync(outside));
  await api("PATCH", "/api/agents/a1", { full: true });
});

test("a message queued while the agent worked comes back after a crash", async () => {
  mock.queue.ollama.push([{ text: "busy" }, { wait: true }]);
  await api("POST", "/api/chat", { to: "Doall", text: "long job" });
  await until(() => mock.queue.live === 1);
  await api("POST", "/api/chat", { to: "Doall", text: "also check the tests" });
  await until(async () => (await agent()).agent.queued === 1);
  await crash();
  await open();
  assert.equal((await agent()).agent.queued, 1);
  const before = mock.seen.length;
  mock.queue.ollama.push([{ tool: "send_message", input: { to: "user", text: "on it" } }], [{ text: "" }]);
  await api("POST", "/api/agents/a1/retry");
  await until(async () => (await agent()).events.some((e) => e.text === "on it"));
  const sent = JSON.stringify(mock.seen.slice(before).find((x) => x.url === "/api/chat")?.body);
  assert.match(sent, /long job/);
  assert.match(sent, /also check the tests/);
  assert.equal((await agent()).agent.queued, 0);
});

test("a paused job and a job that waited for a limit go on after mun closes, but only when you say so", async () => {
  mock.queue.ollama.push([{ tool: "run_command", input: { command: "sleep 0.5", reason: "wait" } }]);
  await api("POST", "/api/chat", { to: "Doall", text: "pause me" });
  await until(async () => (await agent()).events.some((e) => e.type === "tool" && e.label === "sleep 0.5"));
  await api("POST", "/api/agents/a1/pause");
  await new Promise((r) => setTimeout(r, 900));
  await crash();
  await open();
  assert.equal((await agent()).agent.status, "paused");
  mock.queue.ollama.push([{ tool: "send_message", input: { to: "user", text: "after the pause" } }]);
  await api("POST", "/api/agents/a1/resume");
  await until(async () => (await agent()).events.some((e) => e.text === "after the pause"));
  await crash();
  fs.writeFileSync(path.join(home, "agents", "a1", "rest.json"), JSON.stringify({ status: "limit", until: Date.now() + 1500, again: true }));
  await open();
  const calls = () => mock.seen.filter((x) => x.url === "/api/chat").length;
  const before = calls();
  mock.queue.ollama.push([{ tool: "send_message", input: { to: "user", text: "after the limit" } }]);
  await new Promise((r) => setTimeout(r, 2500));
  assert.deepEqual([(await agent()).agent.status, (await agent()).agent.cut, calls()], ["idle", true, before]);
  await api("POST", "/api/agents/a1/retry");
  await until(async () => (await agent()).events.some((e) => e.text === "after the limit"));
});

test("half written files don't stop mun from opening", async () => {
  await crash();
  const dir = path.join(home, "agents", "a1");
  fs.writeFileSync(path.join(dir, "history.json"), '[{"role":"user","con');
  fs.writeFileSync(path.join(dir, "spend.json"), "");
  fs.writeFileSync(path.join(dir, "calls.json"), "[{");
  fs.writeFileSync(path.join(dir, "memory.json"), "");
  fs.writeFileSync(path.join(dir, "marks.json"), "");
  fs.appendFileSync(path.join(dir, "events.jsonl"), '{"type":"msg","dir":"in","te');
  fs.appendFileSync(path.join(dir, "log.jsonl"), '{"kind":"msg","te');
  fs.writeFileSync(path.join(home, "settings.json"), '{"boxes":');
  await open();
  const a = await agent();
  assert.equal(a.agent.name, "Doall");
  assert.ok(fs.readdirSync(home).some((f) => f.startsWith("settings.json.broken")), "the broken file is kept to the side");
  mock.queue.ollama.push([{ tool: "send_message", input: { to: "user", text: "back again" } }], [{ text: "" }]);
  await api("POST", "/api/chat", { to: "Doall", text: "you there" });
  await until(async () => (await agent()).events.some((e) => e.text === "back again"));
  await api("GET", "/api/agents/a1/log");
  await api("GET", "/api/agents/a1/runs");
});

test("ollama left running by a crash is picked up, not started twice", async () => {
  await crash();
  const bin = path.join(home, "ollama", "app", "ollama");
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(bin, fake, { mode: 0o755 });
  await open();
  const first = await until(async () => {
    const { local } = await api("GET", "/api/state");
    return local.status === "running" && local.url;
  });
  const { pid } = JSON.parse(fs.readFileSync(path.join(home, "ollama-serve.json"), "utf8"));
  await crash();
  assert.ok(alive(pid), "ollama outlives the crash");
  await open();
  const again = await until(async () => {
    const { local } = await api("GET", "/api/state");
    return local.status === "running" && local.url;
  });
  assert.equal(again, first);
  const serves = execFileSync("ps", ["-eo", "pid=,args="]).toString().split("\n").filter((l) => l.includes(bin) && !l.includes("ps -eo"));
  assert.equal(serves.length, 1, serves.join("\n"));
  await crash();
  process.kill(pid);
});
