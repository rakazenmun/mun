import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-signs-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
const broker = await import("../src/broker.js");
const store = await import("../src/store.js");
const box = await import("../src/box.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
}

const key = await api("POST", "/api/keys", { provider: "anthropic", label: "k", secret: "sk-ant-test-123456" });
const say = (text) => [{ text }];
let n = 0;

async function team(...names) {
  const { id } = await api("POST", "/api/projects", { name: `P${++n}` });
  const list = [];
  for (const name of names) list.push(await api("POST", "/api/agents", { keyId: key.id, name, model: `claude-test-${n}`, project: id }));
  return { id, ids: list.map((a) => a.id) };
}

const post = (project, to, text) => api("POST", "/api/chat", { project, to, text });
const chat = async (project) => (await api("GET", "/api/state")).chat.filter((m) => m.project === project).map((m) => `${m.from}>${m.to}: ${m.text}`);
const calm = (...ids) => until(() => ids.every((id) => agents.get(id).status === "idle" && !agents.get(id).running));

test.after(() => {
  server.close();
  mock.server.close();
});

const waits = (a) => until(() => broker.list().find((r) => r.agentId === a));

test("an agent that waits for your OK still says so after a pause and a resume", async () => {
  const { id, ids: [a] } = await team("Ann");
  const r = agents.get(a);
  mock.queue.by.Ann = [[{ tool: "run_command", input: { command: "echo hi", reason: "to test" } }], say("Done.")];
  await post(id, "Ann", "say hi");
  const ask = await waits(a);
  assert.equal(r.status, "waiting");
  await api("POST", `/api/agents/${a}/pause`);
  assert.equal(r.status, "paused");
  await api("POST", `/api/agents/${a}/resume`);
  assert.equal(r.status, "waiting");
  await api("POST", `/api/agents/${a}/pause`);
  await api("POST", `/api/requests/${ask.id}`, { choice: "once" });
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(r.status, "paused");
  await api("POST", `/api/agents/${a}/resume`);
  await calm(a);
  assert.equal((await chat(id)).at(-1), "Ann>user: Done.");
});

test("a plan answered while it's paused leaves the agent paused", async () => {
  const { id, ids: [a] } = await team("Bea");
  await api("PATCH", `/api/agents/${a}`, { plan: true });
  mock.queue.by.Bea = [[{ tool: "show_plan", input: { plan: "1. Look" } }], say("Ok.")];
  await post(id, "Bea", "plan it");
  const ask = await waits(a);
  await api("POST", `/api/agents/${a}/pause`);
  await api("POST", `/api/requests/${ask.id}`, { choice: "once" });
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(agents.get(a).status, "paused");
  await api("POST", `/api/agents/${a}/resume`);
  await calm(a);
});

test("an agent that needs the screen you hold waits on you", async () => {
  const { ids: [a] } = await team("Cat");
  const seen = [];
  const stop = new AbortController();
  box.hold(a, true);
  const act = box.act(store.getAgentData(a), { action: "click", x: 1, y: 1 }, stop.signal, (on) => seen.push(on));
  assert.deepEqual(seen, [true]);
  stop.abort();
  await assert.rejects(act, /Stopped/);
  box.hold(a, false);
});

test("an agent that runs out of steps tells you it stopped", async () => {
  const { id, ids: [a] } = await team("Dot");
  mock.queue.by.Dot = Array(40).fill([{ tool: "list_files", input: {} }]);
  await post(id, "Dot", "go");
  await calm(a);
  const last = (await api("GET", "/api/state")).chat.filter((m) => m.project === id).at(-1);
  assert.deepEqual([last.from, last.to, last.text, last.about], ["mun", "user", "Dot stopped after 40 steps. Send it a message to keep it going.", a]);
});
