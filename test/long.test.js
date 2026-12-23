import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-long-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(check, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await sleep(10);
  }
  throw new Error("timed out");
}

test.after(() => {
  server.close();
  mock.server.close();
});

const key = await api("POST", "/api/keys", { provider: "anthropic", label: "one", secret: "sk-ant-first-key-1" });
const other = await api("POST", "/api/keys", { provider: "anthropic", label: "two", secret: "sk-ant-second-key-2" });
const make = async (name, more) => agents.get((await api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", full: true, ...more })).id);
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];
const look = [{ tool: "list_files", input: {} }];
const nap = [{ tool: "run_command", input: { command: `${JSON.stringify(process.execPath)} -e "setTimeout(() => {}, 5000)"`, reason: "wait" } }];
const tell = (r, text) => api("POST", "/api/chat", { to: r.data.name, text });
const rest = (r) => until(() => !r.running && !["working", "waiting", "limit"].includes(r.status));
const heard = (r, text) => r.events.some((e) => e.type === "msg" && e.dir === "out" && e.text === text);
const busy = (r) => until(() => r.events.some((e) => e.type === "tool" && e.status === "running"));
const sent = (name) => mock.seen.filter((s) => s.url.startsWith("/v1/messages") && JSON.stringify(s.body.system).includes(`You are ${name},`));

test("a message sent right after Stop gets an answer", async () => {
  const r = await make("Stopper");
  mock.queue.by.Stopper = [nap, say("New job done.")];
  await tell(r, "old job");
  await busy(r);
  agents.stop(r.data.id);
  agents.post({ from: "user", to: "Stopper", text: "new job" });
  await until(() => heard(r, "New job done."));
  await rest(r);
  assert.equal(r.status, "idle");
});

test("Clear while a tool runs leaves an empty chat that still works", async () => {
  const r = await make("Clearer");
  mock.queue.by.Clearer = [nap, say("Fresh.")];
  await tell(r, "old job");
  await busy(r);
  agents.clear(r.data.id);
  await until(() => !r.running);
  assert.deepEqual([r.history, r.events], [[], []]);
  await tell(r, "hi");
  await until(() => heard(r, "Fresh."));
  assert.equal(sent("Clearer").at(-1).body.messages.length, 1);
});

test("deleting a working agent takes its saved chat with it and it doesn't come back", async () => {
  const r = await make("Leaver");
  const ops = [];
  const { bus } = await import("../src/bus.js");
  const on = (p) => ops.push(p);
  bus.on("out", on);
  mock.queue.by.Leaver = [nap];
  await tell(r, "work");
  await busy(r);
  agents.remove(r.data.id);
  await until(() => !r.running);
  await until(() => !fs.existsSync(r.dir));
  bus.off("out", on);
  const at = ops.findIndex((p) => p.op === "removed");
  assert.ok(at > 0);
  assert.ok(!ops.slice(at).some((p) => p.op === "agent" && p.agent.id === r.data.id));
});

test("a new key and model take over at the next step of a running job", async () => {
  const r = await make("Mover");
  mock.queue.by.Mover = [look, () => (agents.edit(r.data.id, { keyId: other.id, model: "claude-new" }), look), look, say("Moved.")];
  await tell(r, "work");
  await until(() => heard(r, "Moved."));
  await rest(r);
  assert.deepEqual(sent("Mover").map((s) => [s.body.model, /second-key/.test(JSON.stringify(s.headers))]), [["claude-test", false], ["claude-test", false], ["claude-new", true], ["claude-new", true]]);
});

test("a job that waits for a limit goes on after a pause and a resume", async () => {
  const r = await make("Waiter", { model: "claude-wait" });
  mock.queue.by.Waiter = [look, { limit: 1 }, say("Back.")];
  await tell(r, "work");
  await until(() => r.status === "limit");
  agents.pause(r.data.id);
  await until(() => !r.until);
  agents.resume(r.data.id);
  await until(() => heard(r, "Back."));
});

test("a job that waits for a limit goes on at once on another key", async () => {
  const r = await make("Hopper", { model: "claude-hop" });
  mock.queue.by.Hopper = [look, { limit: 60 }, say("Other key.")];
  await tell(r, "work");
  await until(() => r.status === "limit");
  agents.edit(r.data.id, { keyId: other.id });
  await until(() => heard(r, "Other key."));
  assert.equal(r.until, 0);
});

test("a message near the step limit gets its own steps", async () => {
  const r = await make("Counter");
  mock.queue.by.Counter = [...Array(38).fill(look), () => (agents.post({ from: "user", to: "Counter", text: "and this" }), look), look, look, say("Both done.")];
  await tell(r, "work");
  await until(() => heard(r, "Both done."));
});
