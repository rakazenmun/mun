import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-cut-off-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
process.env.MUN_OPENAI_URL = mock.url + "/oa";
process.env.MUN_GEMINI_URL = mock.url;
const { start } = await import("../src/server.js");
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

const done = (output) => ({ type: "response.completed", response: { id: "resp", status: "completed", output, usage: { input_tokens: 1, output_tokens: 1 } } });
const gem = (parts) => [{ candidates: [{ content: { role: "model", parts }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } }];

const long = (text) => [{ type: "response.output_item.added", item: {} }, { type: "response.output_text.delta", delta: text }, { type: "response.incomplete", response: { ...done([{ type: "message", id: "m", role: "assistant", status: "incomplete", content: [{ type: "output_text", text, annotations: [] }] }]).response, status: "incomplete", incomplete_details: { reason: "max_output_tokens" } } }];
const short = (text) => [{ type: "response.output_item.added", item: {} }, { type: "response.output_text.delta", delta: text }, done([{ type: "message", id: "m", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] }])];

const cases = {
  anthropic: { key: { provider: "anthropic", secret: "sk-ant-test-123456" }, model: "claude-test", cut: (text) => [{ text, full: true }], say: (text) => [{ text }] },
  openai: { key: { provider: "openai", secret: "sk-test-123456" }, model: "gpt-test", cut: long, say: short },
  gemini: { key: { provider: "gemini", secret: "g-test-123456" }, model: "gemini-test", cut: (text) => gem([{ text }]).map((c) => ({ ...c, candidates: [{ ...c.candidates[0], finishReason: "MAX_TOKENS" }] })), say: (text) => gem([{ text }]) },
  ollama: { key: { provider: "ollama", url: mock.url }, model: "qwen3:8b", cut: (text) => [{ text }, { full: true }], say: (text) => [{ text }] },
};

for (const [name, c] of Object.entries(cases)) {
  test(`an answer cut off for its length goes on in ${name}`, async () => {
    const queue = mock.queue[name];
    const key = await api("POST", "/api/keys", { label: name, ...c.key });
    const agent = await api("POST", "/api/agents", { keyId: key.id, name: `Bot${name}`, model: c.model });
    const replies = async () => (await api("GET", "/api/state")).chat.filter((m) => m.from === agent.name).map((m) => m.text);
    const ask = async (text, n) => {
      await api("POST", "/api/chat", { to: agent.name, text });
      await until(async () => (await replies()).length === n && (await api("GET", "/api/state")).agents.find((a) => a.id === agent.id).status === "idle");
    };

    queue.push(c.cut("The bug is in the "), c.say("parser."));
    await ask("where is it?", 1);
    assert.deepEqual(await replies(), ["The bug is in the parser."]);
    assert.equal(queue.length, 0);

    queue.push(c.cut("one "), c.cut("two "), c.cut("three"), c.say("four"));
    await ask("count", 2);
    assert.equal((await replies())[1], "one two three");
    assert.equal(queue.length, 1);
    queue.length = 0;
    await api("DELETE", `/api/agents/${agent.id}`);
  });
}
