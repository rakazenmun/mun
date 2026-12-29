import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-self-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const { post, addTask } = await import("../src/agent.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = server.token;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 20000) {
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

const sends = () => mock.seen.filter((s) => s.url.startsWith("/v1/messages") && s.body?.stream);

test("an agent can't send a message to itself", async () => {
  const key = await api("POST", "/api/keys", { label: "Claude", provider: "anthropic", secret: "sk-ant-test-123456" });
  const agent = await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-test" });
  const state = async () => api("GET", "/api/state");
  const idle = async () => (await state()).agents.find((a) => a.id === agent.id).status === "idle";

  const before = sends().length;
  mock.queue.anthropic.push([{ tool: "send_message", input: { to: "ada", text: "note to self" } }], [{ tool: "send_message", input: { to: "user", text: "Done." } }], [{ text: "extra turn" }]);
  await api("POST", "/api/chat", { to: agent.name, text: "hey" });
  await until(async () => (await state()).chat.some((m) => m.from === "Ada" && m.to === "user") && (await idle()));
  await new Promise((r) => setTimeout(r, 300));

  const chat = (await state()).chat.filter((m) => m.from === "Ada");
  assert.deepEqual(chat.map((m) => [m.to, m.text]), [["user", "Done."]]);
  assert.equal(sends().length - before, 2);
  const result = sends().at(-1).body.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).find((b) => b.type === "tool_result");
  assert.equal(result.is_error, true);
  assert.match(JSON.stringify(result.content), /can't send a message to yourself/);
  assert.equal(mock.queue.anthropic.length, 1);
  mock.queue.anthropic.length = 0;
});

test("a message from an agent to itself never wakes it", async () => {
  const { agents } = await api("GET", "/api/state");
  const ada = agents.find((a) => a.name === "Ada");
  const before = sends().length;
  mock.queue.anthropic.push([{ text: "should not run" }]);
  post({ from: "Ada", to: "Ada", text: "loop", hop: 1, project: ada.project || "main" });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(sends().length, before);
  assert.equal((await api("GET", "/api/state")).agents.find((a) => a.id === ada.id).status, "idle");
  mock.queue.anthropic.length = 0;
});

test("a task an agent gives itself doesn't wake it", async () => {
  const { agents } = await api("GET", "/api/state");
  const ada = agents.find((a) => a.name === "Ada");
  const before = sends().length;
  mock.queue.anthropic.push([{ text: "should not run" }]);
  const task = addTask({ title: "check the notes", to: "Ada", by: "Ada", hop: 1, project: ada.project || "main" });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(task.to, "Ada");
  assert.equal(sends().length, before);
  assert.equal((await api("GET", "/api/state")).agents.find((a) => a.id === ada.id).status, "idle");
  mock.queue.anthropic.length = 0;
});
