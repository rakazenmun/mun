import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-key-help-"));
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const mock = await mockServer();
const no = { bad: [401, "authentication_error", "invalid x-api-key"], shut: [403, "permission_error", "This key can't list models"], down: [500, "api_error", "Oops"] };
// answers for the company, and says no to keys with a word from the list above in them
const gate = http.createServer((req, res) => {
  const key = `${req.headers["x-api-key"] || ""}${req.headers.authorization || ""}`;
  const hit = Object.keys(no).find((w) => key.includes(w)) || (key.includes("poor") && req.url.startsWith("/v1/messages") && "poor");
  if (!hit) return req.pipe(http.request(mock.url + req.url, { method: req.method, headers: req.headers }, (r) => (res.writeHead(r.statusCode, r.headers), r.pipe(res))));
  const [code, type, message] = no[hit] || [400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API."];
  res.writeHead(code, { "content-type": "application/json", "x-should-retry": "false" }).end(JSON.stringify({ type: "error", error: { type, message } }));
});
await new Promise((go) => gate.listen(0, "127.0.0.1", go));
process.env.MUN_ANTHROPIC_URL = `http://127.0.0.1:${gate.address().port}`;
process.env.MUN_OPENAI_URL = `http://127.0.0.1:${gate.address().port}/v1`;
const { start } = await import("../src/server.js");
const { looksKey } = await import("../web/secret.js");
const store = await import("../src/store.js");
const { bare } = await import("../src/hide.js");
const server = await start({ port: 0 });

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}
const keys = async () => (await api("GET", "/api/state")).keys.filter((k) => !k.local && !k.app).map((k) => k.label);

async function until(check) {
  const end = Date.now() + 8000;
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
  gate.close();
});

test("a key is told apart from a model's name", () => {
  for (const s of ["sk-ant-api03-abc_DEF-123456", " sk-proj-abcdefghijkl123 ", '"sk-or-v1-0123456789abcdef"', "AIza" + "a".repeat(35), "gsk_" + "b".repeat(30)]) assert.equal(looksKey(s), true, s);
  for (const s of ["", undefined, "claude-sonnet-5-5", "gpt-6.2-sol", "qwen2.5-coder:7b", "huihui_ai/qwen3-abliterated:8b", "anthropic/claude-sonnet-5.5", "default", "sk-1"]) assert.equal(looksKey(s), false, s);
});

test("Add Key says it when the company refuses the key, and keeps one it can't be sure about", async () => {
  const bad = await api("POST", "/api/keys", { provider: "anthropic", label: "a", secret: "sk-ant-bad-0123456789", check: true });
  assert.equal(bad.error, "Anthropic didn't accept this API key. Copy the whole key again, or make a new one on their site.");
  const other = await api("POST", "/api/keys", { provider: "openai", label: "b", secret: "sk-ant-bad-0123456789", check: true });
  assert.equal(other.error, "OpenAI didn't accept this API key. It looks like one from Anthropic. Pick Anthropic above.");
  assert.deepEqual(await keys(), []);
  for (const label of ["good", "shut", "down"]) assert.ok((await api("POST", "/api/keys", { provider: "anthropic", label, secret: `sk-ant-${label}-0123456789`, check: true })).id, label);
  assert.ok((await api("POST", "/api/keys", { provider: "anthropic", label: "unchecked", secret: "sk-ant-bad-0123456789" })).id);
  assert.deepEqual(await keys(), ["good", "shut", "down", "unchecked"]);
});

test("a key with no company named is added once and found again", async () => {
  const one = await api("POST", "/api/keys", { secret: ' "sk-ant-found-0123456789" ', guess: true, check: true });
  const two = await api("POST", "/api/keys", { secret: "sk-ant-found-0123456789", guess: true, check: true });
  assert.ok(one.id);
  assert.equal(two.id, one.id);
  assert.match((await api("POST", "/api/keys", { secret: "gsk_" + "b".repeat(30), guess: true })).error, /can't tell which company/);
});

test("a key copied with quotes, a line break or Bearer works, and one with a letter no key has is asked for again", async () => {
  const had = new Set((await api("GET", "/api/state")).keys.map((k) => k.id));
  for (const secret of ["“sk-ant-good-1123456789”", "sk-ant-good-\n2123456789", "Bearer sk-ant-good-3123456789", "‘sk-ant-good-4123456789’\r\n", "ANTHROPIC_API_KEY=sk-ant-good-5123456789", 'export ANTHROPIC_API_KEY="sk-ant-good-6123456789"\n', '$env:ANTHROPIC_API_KEY = "sk-ant-good-7123456789"']) {
    const { id } = await api("POST", "/api/keys", { provider: "anthropic", label: "pasted", secret, check: true });
    assert.match(store.getKey(id).secret, /^sk-ant-good-\d{10}$/, secret);
  }
  assert.match((await api("POST", "/api/keys", { provider: "anthropic", secret: "sk-ant-g–od-0123456789", check: true })).error, /^There's a – in that key/);
  for (const k of (await api("GET", "/api/state")).keys) if (!had.has(k.id)) await api("DELETE", `/api/keys/${k.id}`);
});

test("Google's newer keys are known as Google's, hidden, and never a model", async () => {
  const secret = `AQ.${"x".repeat(40)}`;
  const { id } = await api("POST", "/api/keys", { secret: `GEMINI_API_KEY='${secret}'`, guess: true });
  const key = store.getKey(id);
  await api("DELETE", `/api/keys/${id}`);
  assert.deepEqual([key.provider, key.secret], ["gemini", secret]);
  assert.equal(bare(`used ${secret} here`), "used [key hidden] here");
  assert.ok(looksKey(secret));
  const own = (await api("POST", "/api/keys", { provider: "anthropic", secret: "ABCDEFGHIJKLMNOP==" })).id;
  assert.equal(store.getKey(own).secret, "ABCDEFGHIJKLMNOP==");
  await api("DELETE", `/api/keys/${own}`);
});

test("a key never becomes a model or a name", async () => {
  const { id } = (await api("GET", "/api/state")).keys.find((k) => k.label === "good");
  const secret = "sk-ant-made-up-key";
  assert.match((await api("POST", "/api/agents", { keyId: id, name: "Jo", model: secret })).error, /^That's an API key, not a model\./);
  assert.match((await api("POST", "/api/agents", { keyId: id, name: secret, model: "claude-test" })).error, /^That's an API key, not a name\./);
  const a = await api("POST", "/api/agents", { keyId: id, name: "Jo", model: "claude-test" });
  assert.match((await api("PATCH", `/api/agents/${a.id}`, { model: secret })).error, /not a model/);
  assert.match((await api("PATCH", `/api/agents/${a.id}`, { cheap: secret })).error, /not a model/);
  assert.match((await api("PATCH", "/api/settings", { router: { keyId: id, model: secret } })).error, /not a model/);
  assert.doesNotMatch(JSON.stringify(await api("GET", "/api/state")), /api03-abcdefgh/);
});

test("an agent on a key with no credit moves to another key and does the same message", async () => {
  const poor = await api("POST", "/api/keys", { provider: "anthropic", label: "poor", secret: "sk-ant-poor-0123456789", check: true });
  const good = (await api("GET", "/api/state")).keys.find((k) => k.label === "good");
  const a = await api("POST", "/api/agents", { keyId: poor.id, name: "Ken", model: "claude-test", cheap: "claude-small" });
  await api("POST", "/api/chat", { to: "Ken", text: "write the email" });
  const bad = await until(async () => (await api("GET", `/api/agents/${a.id}`)).events.find((e) => e.type === "error"));
  assert.equal(bad.text, "Anthropic says this key is out of credit.");
  assert.equal(bad.way, "credit");
  const told = await until(async () => (await api("GET", "/api/state")).chat.find((m) => m.from === "mun" && m.agentId === a.id));
  assert.equal(told.way, "credit");
  mock.queue.by.Ken = [[{ text: "Here is the email." }]];
  assert.deepEqual(await api("POST", `/api/agents/${a.id}/switch`, { keyId: good.id }), {});
  const done = await until(async () => {
    const d = await api("GET", `/api/agents/${a.id}`);
    return d.events.some((e) => e.dir === "out" && e.text === "Here is the email.") && d;
  });
  assert.equal(done.events.filter((e) => e.type === "msg" && e.from === "user").length, 1);
  assert.deepEqual([done.agent.keyId, done.agent.model, done.agent.cheap], [good.id, "claude-test", ""]);
});

test("a message waits for the model that's still downloading", async () => {
  const key = await api("POST", "/api/keys", { provider: "ollama", label: "Box", url: mock.url });
  mock.queue.pullWait = true;
  await api("POST", `/api/keys/${key.id}/pull`, { model: "qwen3.5:4b" });
  await api("POST", `/api/keys/${key.id}/pull`, { model: "qwen3.5:4b" });
  const a = await api("POST", "/api/agents", { keyId: key.id, name: "Small", model: "qwen3.5:4b" });
  mock.queue.ollama.push([{ text: "Ready now." }]);
  await api("POST", "/api/chat", { to: "Small", text: "hello" });
  await until(async () => (await api("GET", `/api/agents/${a.id}`)).events.some((e) => e.text === "Small starts when Qwen Small is downloaded."));
  assert.equal(mock.seen.filter((x) => x.url === "/api/chat").length, 0);
  await until(() => mock.queue.release);
  assert.equal(mock.seen.filter((x) => x.url === "/api/pull").length, 1);
  mock.queue.release();
  await until(async () => (await api("GET", `/api/agents/${a.id}`)).events.some((e) => e.dir === "out" && e.text === "Ready now."));
});

test("stopping an agent that waits for its model ends the wait", async () => {
  const key = (await api("GET", "/api/state")).keys.find((k) => k.label === "Box");
  mock.queue.release = null;
  await api("POST", `/api/keys/${key.id}/pull`, { model: "slow:1b" });
  const a = await api("POST", "/api/agents", { keyId: key.id, name: "Slow", model: "slow:1b" });
  await api("POST", "/api/chat", { to: "Slow", text: "hello" });
  await until(async () => (await api("GET", `/api/agents/${a.id}`)).agent.status === "working");
  await api("POST", `/api/agents/${a.id}/stop`);
  await until(async () => (await api("GET", `/api/agents/${a.id}`)).agent.status === "idle");
  await until(() => mock.queue.release);
  mock.queue.release();
});
