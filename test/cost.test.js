import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";
import { anthropic } from "../src/providers/anthropic.js";
import { openai } from "../src/providers/openai.js";
import { gemini } from "../src/providers/gemini.js";
import { cost, known, price } from "../src/prices.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-cost-"));
process.env.MUN_TEST_MODEL = "1";
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const mock = await mockServer();
process.env.MUN_ANTHROPIC_URL = mock.url;
const { tools } = await import("../src/tools.js");
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = server.token;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return { status: res.status, body: await res.json() };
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

const sent = (prefix) => mock.seen.filter((s) => s.url.startsWith(prefix)).at(-1).body;

test("anthropic caches the prompt and sends the thinking setting", async () => {
  const api = anthropic("sk-ant-x", mock.url);
  const history = [];
  api.addUser(history, "go");
  mock.queue.anthropic.push(Object.assign([{ text: "hi" }], { usage: { input_tokens: 40, cache_read_input_tokens: 900, cache_creation_input_tokens: 60, output_tokens: 0 } }));
  const r = await api.step({ model: "claude-sonnet-5-5", system: "sys", history, tools, on: () => {}, think: "high" });
  let body = sent("/v1/messages");
  assert.deepEqual(body.cache_control, { type: "ephemeral" });
  assert.deepEqual(body.system, [{ type: "text", text: "sys", cache_control: { type: "ephemeral" } }]);
  assert.deepEqual(body.output_config, { effort: "high" });
  assert.equal(body.thinking.type, "adaptive");
  assert.deepEqual(r.usage, { input: 1000, cached: 900, written: 60, output: 20 });

  mock.queue.anthropic.push({ fail: "thinking: type 'disabled' is not supported for this model" }, [{ text: "ok" }]);
  api.addUser(history, "again");
  await api.step({ model: "claude-opus-5-5", system: "sys", history, tools, on: () => {}, think: "off" });
  body = sent("/v1/messages");
  assert.equal(body.thinking.type, "adaptive");
  assert.deepEqual(body.output_config, { effort: "low" });
});

test("openai gets a cache key and an effort level", async () => {
  const done = { type: "response.completed", response: { id: "r", status: "completed", output: [{ type: "message", id: "m", role: "assistant", status: "completed", content: [{ type: "output_text", text: "hi", annotations: [] }] }], usage: { input_tokens: 500, input_tokens_details: { cached_tokens: 400 }, output_tokens: 5 } } };
  mock.queue.openai.push([done]);
  const oa = openai("sk-x", mock.url + "/oa");
  const history = [];
  oa.addUser(history, "go");
  const r = await oa.step({ model: "gpt-6.2-sol", system: "sys", history, tools, on: () => {}, think: "low", cacheKey: "agent-1" });
  const body = sent("/oa");
  assert.equal(body.prompt_cache_key, "agent-1");
  assert.equal(body.reasoning.effort, "low");
  assert.equal(r.usage.cached, 400);
});

test("gemini turns thinking down and reports cached tokens", async () => {
  mock.queue.gemini.push([{ candidates: [{ content: { role: "model", parts: [{ text: "hi" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 300, cachedContentTokenCount: 200, candidatesTokenCount: 2 } }]);
  const g = gemini("g-x", mock.url);
  const history = [];
  g.addUser(history, "go");
  const r = await g.step({ model: "gemini-2.5-flash-lite", system: "sys", history, tools, on: () => {}, think: "off" });
  const body = mock.seen.filter((x) => x.url.includes("gemini-2.5-flash-lite")).at(-1).body;
  assert.deepEqual(body.generationConfig.thinkingConfig, { includeThoughts: false, thinkingBudget: 0 });
  assert.equal(r.usage.cached, 200);
});

test("cost counts cached tokens at the cheaper rate", () => {
  const full = cost("anthropic", "claude-sonnet-5-5", { input: 10000, output: 1000 });
  const warm = cost("anthropic", "claude-sonnet-5-5", { input: 10000, cached: 9000, output: 1000 });
  assert.equal(full, 0.03);
  assert.equal(warm, 0.0129);
  assert.equal(cost("anthropic", "claude-unknown", { input: 1e6, output: 1e6 }), 60);
  assert.equal(cost("test", "mun-test", { input: 1e6, output: 1e6 }), 0);
});

test("only dated names share a model's price and pro models get a higher guess", () => {
  assert.deepEqual(known("anthropic", "claude-haiku-4-5-20251001"), [1, 0.1, 5]);
  assert.equal(known("openai", "gpt-6.2-sol-pro"), null);
  assert.equal(known("anthropic", "claude-opus-5-9"), null);
  assert.deepEqual(price("openai", "gpt-6.2-sol-pro"), [30, 30, 180]);
  assert.deepEqual(price("ollama", "anything"), [0, 0, 0]);
  assert.deepEqual(price("chatgpt", "gpt-9"), [0, 0, 0]);
});

test("long prompts cost more past each provider's limit", () => {
  assert.deepEqual(price("openai", "gpt-6.2-sol", 272000), [2, 0.1, 10]);
  assert.deepEqual(price("openai", "gpt-6.2-sol", 272001), [4, 0.2, 15]);
  assert.deepEqual(price("openai", "gpt-5.4-mini", 300000), [0.75, 0.075, 4.5]);
  assert.deepEqual(price("gemini", "gemini-3.1-pro-preview", 200001), [4, 0.4, 18]);
  assert.deepEqual(price("anthropic", "claude-haiku-5-5", 100001), [0.5, 0.05, 2.5]);
  assert.deepEqual(price("anthropic", "claude-sonnet-5-5", 900000), [2, 0.1, 10]);
});

test("openai cache writes and thinking tokens are counted", async () => {
  const done = { type: "response.completed", response: { id: "r", status: "completed", output: [], usage: { input_tokens: 10000, input_tokens_details: { cached_tokens: 2000, cache_write_tokens: 7000 }, output_tokens: 900, output_tokens_details: { reasoning_tokens: 850 } } } };
  mock.queue.openai.push([done]);
  const oa = openai("sk-x", mock.url + "/oa");
  const history = [];
  oa.addUser(history, "go");
  const { usage } = await oa.step({ model: "gpt-6.2-sol", system: "sys", history, tools, on: () => {} });
  assert.deepEqual(usage, { input: 10000, cached: 2000, written: 7000, output: 900 });
  assert.equal(Math.round(cost("openai", "gpt-6.2-sol", usage) * 1e6), 1000 * 2 + 2000 * 0.1 + 7000 * 2.5 + 900 * 10);

  mock.queue.gemini.push([{ candidates: [{ content: { role: "model", parts: [{ text: "hi" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 2, thoughtsTokenCount: 500 } }]);
  const g = gemini("g-x", mock.url);
  const h = [];
  g.addUser(h, "go");
  assert.equal((await g.step({ model: "gemini-4-neon", system: "sys", history: h, tools, on: () => {} })).usage.output, 502);
});

test("the test model works with no key and costs nothing", async () => {
  const state = (await api("GET", "/api/state")).body;
  assert.ok(state.keys.some((k) => k.id === "test" && k.fixed));
  const a = (await api("POST", "/api/agents", { keyId: "test", name: "Tess", model: "mun-test", think: "low" })).body;
  assert.equal(a.think, "low");
  await api("POST", "/api/chat", { to: "Tess", text: "please write a note" });
  const done = await until(async () => {
    const d = (await api("GET", `/api/agents/${a.id}`)).body;
    return d.events.some((e) => e.type === "msg" && e.dir === "out" && e.text.startsWith("Done.")) && d;
  });
  assert.ok(done.events.some((e) => e.type === "thinking"));
  assert.ok(done.events.some((e) => e.type === "tool" && e.name === "write_file" && e.status === "done"));
  assert.ok(fs.readFileSync(path.join(a.folder, "notes.md"), "utf8").includes("please write a note"));
  await until(async () => (await api("GET", `/api/agents/${a.id}`)).body.spend.runs.at(-1)?.end);
  const spend = (await api("GET", `/api/agents/${a.id}`)).body.spend;
  assert.equal(spend.runs.length, 1);
  assert.equal(spend.runs[0].steps, 2);
  assert.ok(spend.total.input > 0 && spend.total.cost === 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, "agents", a.id, "spend.json"), "utf8")).total.input, spend.total.input);
});

test("an anthropic run adds up tokens and cost per run", async () => {
  const key = (await api("POST", "/api/keys", { provider: "anthropic", label: "k", secret: "sk-ant-cost" })).body;
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Penny", model: "claude-sonnet-5-5" })).body;
  mock.queue.by.Penny = [Object.assign([{ text: "hello" }], { usage: { input_tokens: 1000, cache_read_input_tokens: 9000, output_tokens: 0 } })];
  await api("POST", "/api/chat", { to: "Penny", text: "hi" });
  const spend = await until(async () => {
    const s = (await api("GET", `/api/agents/${a.id}`)).body.spend;
    return s.runs.at(-1)?.end && s;
  });
  assert.equal(spend.total.input, 10000);
  assert.equal(spend.total.cached, 9000);
  assert.equal(Math.round(spend.total.cost * 1e6), Math.round((1000 * 2 + 9000 * 0.1 + 20 * 10)));
  const k = (await api("GET", "/api/state")).body.keys.find((x) => x.id === key.id);
  assert.ok(k.usage.cost > 0);
  const listed = (await api("GET", "/api/state")).body.agents.find((x) => x.id === a.id);
  assert.equal(listed.spent.cost, spend.total.cost);
});
