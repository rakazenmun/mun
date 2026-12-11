import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-reply-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
process.env.MUN_OPENAI_URL = mock.url + "/oa";
process.env.MUN_GEMINI_URL = mock.url;
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = (await (await fetch(base)).text()).match(/name="mun-token" content="(\w+)"/)[1];

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 5000) {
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

const done = (output) => ({ type: "response.completed", response: { id: "resp", status: "completed", output, usage: { input_tokens: 1, output_tokens: 1 } } });
const gem = (parts) => [{ candidates: [{ content: { role: "model", parts }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } }];

const cases = {
  anthropic: {
    key: { provider: "anthropic", secret: "sk-ant-test-123456" },
    model: "claude-test",
    send: (text) => [{ tool: "send_message", input: { to: "user", text } }],
    say: (text) => [{ text }],
  },
  openai: {
    key: { provider: "openai", secret: "sk-test-123456" },
    model: "gpt-test",
    send: (text) => [{ type: "response.output_item.added", item: {} }, done([{ type: "function_call", id: "fc", call_id: "c1", name: "send_message", arguments: JSON.stringify({ to: "user", text }), status: "completed" }])],
    say: (text) => [{ type: "response.output_item.added", item: {} }, { type: "response.output_text.delta", delta: text }, done([{ type: "message", id: "m", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] }])],
  },
  gemini: {
    key: { provider: "gemini", secret: "g-test-123456" },
    model: "gemini-test",
    send: (text) => gem([{ functionCall: { name: "send_message", args: { to: "user", text } } }]),
    say: (text) => gem([{ text }]),
  },
  ollama: {
    key: { provider: "ollama", url: mock.url },
    model: "qwen3:8b",
    send: (text) => [{ thinking: "say hi" }, { tool: "send_message", input: { to: "user", text } }],
    say: (text) => [{ thinking: "say hi" }, { text }],
  },
};

for (const [name, c] of Object.entries(cases)) {
  test(`one message gets one reply on ${name}`, async () => {
    const queue = mock.queue[name];
    const key = await api("POST", "/api/keys", { label: name, ...c.key });
    const agent = await api("POST", "/api/agents", { keyId: key.id, name: `Bot${name}`, model: c.model });
    const replies = async () => (await api("GET", "/api/state")).chat.filter((m) => m.from === agent.name).map((m) => m.text);
    const idle = async () => (await api("GET", "/api/state")).agents.find((a) => a.id === agent.id).status === "idle";

    queue.push(c.send("Hello!"), c.send("Hello again!"));
    await api("POST", "/api/chat", { to: agent.name, text: "hey" });
    await until(async () => (await replies()).length && (await idle()));
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(await replies(), ["Hello!"]);
    assert.equal(queue.length, 1);
    queue.length = 0;

    queue.push(c.say("Hi there"), c.say("Still here"));
    await api("POST", "/api/chat", { to: agent.name, text: "hey again" });
    await until(async () => (await replies()).length === 2 && (await idle()));
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(await replies(), ["Hello!", "Hi there"]);
    assert.equal(queue.length, 1);
    queue.length = 0;

    const state = await api("GET", "/api/state");
    assert.equal(state.chat.filter((m) => m.to === agent.name).length, 2);
    const events = (await api("GET", `/api/agents/${agent.id}`)).events;
    assert.equal(events.filter((e) => e.type === "msg" && e.dir === "in").length, 2);
    assert.equal(events.filter((e) => e.type === "msg" && e.dir === "out").length, 2);
    assert.ok(!events.some((e) => e.type === "text"));
    await api("DELETE", `/api/agents/${agent.id}`);
  });
}

test("thinking stops when the agent is stopped", async () => {
  const key = (await api("GET", "/api/state")).keys.find((k) => k.provider === "ollama" && !k.local);
  const agent = await api("POST", "/api/agents", { keyId: key.id, name: "Thinker", model: "qwen3:8b" });
  mock.queue.ollama.push([{ thinking: "hmm" }, { wait: true }]);
  await api("POST", "/api/chat", { to: "Thinker", text: "think" });
  await until(async () => (await api("GET", `/api/agents/${agent.id}`)).events.some((e) => e.type === "thinking"));
  await api("POST", `/api/agents/${agent.id}/stop`);
  await until(async () => (await api("GET", "/api/state")).agents.find((a) => a.id === agent.id).status === "idle");
  const think = (await api("GET", `/api/agents/${agent.id}`)).events.find((e) => e.type === "thinking");
  assert.ok(think.end && think.cut);
});
