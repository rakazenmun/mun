import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-budget-"));
process.env.MUN_TEST_MODEL = "1";
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const mock = await mockServer();
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = (await (await fetch(base)).text()).match(/name="mun-token" content="(\w+)"/)[1];

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return { status: res.status, body: await res.json() };
}

async function until(check, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

test.after(() => {
  server.close();
  mock.server.close();
});

const calls = () => mock.seen.filter((s) => s.url.startsWith("/v1/messages")).length;
const live = async (id) => (await api("GET", `/api/agents/${id}`)).body;
const notes = async (id) => (await live(id)).events.filter((e) => e.type === "note").map((e) => e.text);

test("a budget stops the agent, warns near the cap and lets it go on when raised", async () => {
  const key = (await api("POST", "/api/keys", { provider: "anthropic", label: "Work", secret: "sk-ant-budget-0123456789" })).body;
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-sonnet-5-5", cap: 0.25 })).body;
  assert.equal(a.cap, 0.25);

  mock.queue.by.Ada = [
    Object.assign([{ tool: "list_files", input: { path: "." } }], { usage: { input_tokens: 150000, output_tokens: 0 } }),
    Object.assign([{ tool: "send_message", input: { to: "user", text: "Done." } }], { usage: { input_tokens: 1000, output_tokens: 0 } }),
  ];
  await api("POST", "/api/chat", { to: "Ada", text: "look around" });
  await until(async () => (await live(a.id)).agent.status === "budget");
  assert.equal(calls(), 1);
  assert.ok((await notes(a.id)).some((t) => t.startsWith("Stopped: Ada has spent $0.30 of its $0.25 budget.")));

  await api("POST", "/api/chat", { to: "Ada", text: "still there?" });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(calls(), 1);
  assert.equal((await live(a.id)).agent.status, "budget");

  await api("PATCH", `/api/agents/${a.id}`, { cap: 0.35 });
  await until(async () => (await api("GET", "/api/state")).body.chat.some((m) => m.from === "Ada" && m.text === "Done."));
  assert.equal(calls(), 2);
  assert.ok((await notes(a.id)).some((t) => t.includes("of its $0.35 budget. It stops when it reaches the cap.")));
  await until(async () => (await live(a.id)).agent.status === "idle");

  await api("PATCH", "/api/projects/main", { cap: 0.2 });
  await api("POST", "/api/chat", { to: "Ada", text: "one more" });
  await until(async () => (await live(a.id)).agent.status === "budget");
  assert.ok((await notes(a.id)).some((t) => t.startsWith("Stopped: The Main project has spent")));
  assert.equal(calls(), 2);

  mock.queue.by.Ada.push(Object.assign([{ tool: "send_message", input: { to: "user", text: "Back." } }], { usage: { input_tokens: 10, output_tokens: 0 } }));
  await api("PATCH", "/api/projects/main", { cap: 0 });
  await until(async () => (await api("GET", "/api/state")).body.chat.some((m) => m.text === "Back."));
});

test("free models never hit a budget", async () => {
  const t = (await api("POST", "/api/agents", { keyId: "test", name: "Tess", model: "mun-test", cap: 0.01 })).body;
  await api("POST", "/api/chat", { to: "Tess", text: "hello" });
  await until(async () => (await api("GET", "/api/state")).body.chat.some((m) => m.from === "Tess"));
  const s = await live(t.id);
  assert.equal(s.spend.total.cost, 0);
  assert.notEqual(s.agent.status, "budget");
});
