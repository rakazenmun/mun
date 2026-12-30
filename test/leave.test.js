import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mockServer } from "./mock.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const mock = await mockServer();
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-leave-")));
const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-leave-box-")));
fs.writeFileSync(path.join(home, "keys.json"), JSON.stringify([{ id: "k1", provider: "ollama", label: "Ollama", secret: "", url: mock.url, added: 1 }]));
fs.writeFileSync(path.join(home, "agents.json"), JSON.stringify(["Ada", "Bo"].map((name, i) => ({ id: `a${i}`, keyId: "k1", name, model: "qwen3:8b", role: "", folder, full: true, added: 1 }))));

let mun = null;

function open() {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [path.join(root, "bin", "mun.js")], { env: { ...process.env, MUN_HOME: home, PORT: "0", MUN_NO_OPEN: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9" }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => {
      out += d;
      const m = /localhost:(\d+)\/\?k=(\w+)/.exec(out);
      if (m) done((mun = { child, base: `http://localhost:${m[1]}`, token: m[2] }));
    });
    child.stderr.on("data", (d) => (out += d));
    child.on("exit", (code) => fail(new Error(`mun quit with ${code}\n${out}`)));
  });
}

async function api(method, url, data) {
  const res = await fetch(mun.base + url, { method, headers: { "x-mun-token": mun.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function quit() {
  const { child } = mun;
  child.removeAllListeners("exit");
  const over = new Promise((done) => child.on("exit", done));
  assert.deepEqual(await api("POST", "/api/quit", { now: true }), {});
  await over;
  mun = null;
}

async function until(check, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error("timed out");
}

const agent = (id = "a0") => api("GET", `/api/agents/${id}`);
const calls = () => mock.seen.filter((x) => x.url === "/api/chat").length;

test.after(async () => {
  if (mun) await quit();
  mock.server.close();
  for (const d of [home, folder]) await fs.promises.rm(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
});

test("quitting in the middle of a command stops it, and it goes on only when you say so", async () => {
  await open();
  const mark = path.join(folder, "started");
  const code = `require("fs").writeFileSync(${JSON.stringify(mark)}, "1"); setTimeout(() => {}, 60000)`;
  fs.writeFileSync(path.join(folder, "slow.cjs"), code);
  mock.queue.ollama.push([{ tool: "run_command", input: { command: "node slow.cjs", reason: "test" } }]);
  await api("POST", "/api/chat", { to: "Ada", text: "run it" });
  await until(() => fs.existsSync(mark));
  await api("POST", "/api/chat", { to: "Ada", text: "then tell me" });
  assert.deepEqual(await api("POST", "/api/quit", {}), { busy: ["Ada"] });
  await quit();
  await open();
  const before = calls();
  const a = await agent();
  assert.deepEqual([a.agent.status, a.agent.cut, a.agent.ended, a.agent.queued], ["idle", true, "stopped", 1]);
  assert.deepEqual([a.events.at(-1).type, a.events.at(-1).text], ["note", "mun closed while Ada was working."]);
  assert.match(a.events.findLast((e) => e.type === "tool").output, /mun closed before this finished\.$/);
  assert.ok(!a.events.some((e) => e.type === "error" || e.text === "Stopped."));
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(calls(), before);
  mock.queue.ollama.push([{ tool: "send_message", input: { to: "user", text: "all told" } }], [{ text: "" }]);
  await api("POST", "/api/agents/a0/retry");
  await until(async () => (await agent()).events.some((e) => e.text === "all told"));
  const sent = JSON.stringify(mock.seen.filter((x) => x.url === "/api/chat")[before].body);
  for (const text of ["run it", "then tell me", "mun closed before this finished"]) assert.ok(sent.includes(text), text);
  const now = await until(async () => (await agent()).agent.status === "idle" && agent());
  assert.deepEqual([now.agent.cut, now.events.some((e) => e.text === "Resumed.")], [false, true]);
  assert.ok(!fs.existsSync(path.join(home, "agents", "a0", "rest.json")));
});

test("a command that ends because mun closes isn't followed by the next one", async () => {
  await until(async () => (await agent()).agent.status === "idle");
  const mark = path.join(folder, "started");
  const ran = path.join(folder, "went-on");
  fs.rmSync(mark, { force: true });
  fs.writeFileSync(path.join(folder, "next.cjs"), `require("fs").writeFileSync(${JSON.stringify(ran)}, "1")`);
  const command = (name) => ({ tool: "run_command", input: { command: `node ${name}.cjs`, reason: "test" } });
  mock.queue.ollama.push([command("slow"), command("next")], [command("next")]);
  await api("POST", "/api/chat", { to: "Ada", text: "run both" });
  await until(() => fs.existsSync(mark));
  const before = calls();
  await quit();
  await open();
  await new Promise((r) => setTimeout(r, 700));
  assert.deepEqual([calls(), fs.existsSync(ran), (await agent()).agent.cut], [before, false, true]);
  mock.queue.ollama.length = 0;
  mock.queue.ollama.push([{ text: "both are done" }]);
  await api("POST", "/api/agents/a0/retry");
  await until(async () => (await agent()).agent.status === "idle" && calls() > before);
});

test("half an answer that was coming in when mun closed is asked for again", async () => {
  mock.queue.ollama.push([{ text: "the answer is" }, { wait: true }]);
  await api("POST", "/api/chat", { to: "Ada", text: "what is it" });
  await until(() => mock.queue.live === 1);
  await quit();
  await open();
  assert.equal((await agent()).agent.cut, true);
  mock.queue.ollama.push([{ text: "forty two" }]);
  const { again } = await api("POST", "/api/agents/a0/retry");
  assert.equal(again, true);
  await until(async () => (await api("GET", "/api/state")).chat.some((m) => m.text === "forty two"));
});

test("an agent you paused stays paused, one that was done stays done", async () => {
  await until(async () => (await agent()).agent.status === "idle");
  mock.queue.ollama.push([{ text: "hm" }, { wait: true }]);
  await api("POST", "/api/chat", { to: "Bo", text: "slow one" });
  await until(() => mock.queue.live === 1);
  await api("POST", "/api/agents/a1/pause");
  await quit();
  await open();
  const { agents } = await api("GET", "/api/state");
  assert.deepEqual(agents.map((a) => [a.name, a.status, a.cut]), [["Ada", "idle", false], ["Bo", "paused", false]]);
  mock.queue.ollama.push([{ text: "here you go" }]);
  await api("POST", "/api/agents/a1/resume");
  await until(async () => (await api("GET", "/api/state")).chat.some((m) => m.text === "here you go"));
});

test("a job with a test waits too, and its test runs once it went on", async () => {
  mock.queue.ollama.push([{ text: "let me see" }, { wait: true }]);
  await api("POST", "/api/agents/a0/goal", { text: "make it pass", command: "node -e 0" });
  await until(() => mock.queue.live === 1);
  await quit();
  await open();
  const goal = async () => (await api("GET", "/api/state")).goals.find((g) => g.agentId === "a0");
  assert.deepEqual([(await goal()).state, (await goal()).why], ["hold", "mun closed before it was done."]);
  mock.queue.ollama.push([{ text: "done with it" }]);
  await api("POST", "/api/agents/a0/retry");
  await until(async () => (await goal()).state === "pass");
});
