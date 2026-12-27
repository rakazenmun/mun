import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakeChats } from "./fake-chats.js";
import { fakeClouds, told } from "./fakes.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-chat-"));
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const fake = await fakeChats();
const clouds = await fakeClouds();
process.env.MUN_OPENROUTER_URL = `${fake.url}/openrouter/api/v1`;
process.env.MUN_OPENAI_URL = clouds.openaiUrl;
const { start } = await import("../src/server.js");
const { address, chat } = await import("../src/providers/chat.js");
const { cost, price } = await import("../src/prices.js");
const { explain } = await import("../src/errors.js");
const { lighten, shorten } = await import("../src/agent.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 15000) {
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
  fake.server.closeAllConnections();
  fake.server.close();
  clouds.server.close();
});

const live = (id) => api("GET", `/api/agents/${id}`);
const finished = (id, runs = 1) => until(async () => {
  const d = await live(id);
  return d.spend.runs.length >= runs && d.spend.runs.at(-1).end && ["idle", "error"].includes(d.agent.status) && d;
});
const sent = (name) => fake.seen.filter((s) => s.body?.messages?.[0].content.includes(`You are ${name},`)).map((s) => s.body);
const errors = (d) => d.events.filter((e) => e.type === "error").map((e) => e.text);
const work = [
  [{ think: "I should write it first." }, { text: "Writing." }, { tool: "write_file", input: { path: "a.txt", content: "one" } }, { tool: "write_file", input: { path: "b.txt", content: "two" } }],
  [{ think: "Now read it back." }, { tool: "read_file", input: { path: "a.txt" } }],
  [{ tool: "send_message", input: { to: "user", text: "Both are written." } }],
];

const keys = {};
test("keys for openrouter, lm studio and other addresses get added", async () => {
  keys.openrouter = await api("POST", "/api/keys", { provider: "openrouter", secret: fake.key });
  keys.lmstudio = await api("POST", "/api/keys", { provider: "lmstudio", url: `${fake.url}/lmstudio/v1` });
  keys.deepseek = await api("POST", "/api/keys", { provider: "custom", label: "DeepSeek", url: `${fake.url}/deepseek/v1/chat/completions`, secret: "sk-deep-1234567890" });
  keys.mistral = await api("POST", "/api/keys", { provider: "custom", label: "Mistral", url: `${fake.url}/mistral/v1/` });
  keys.plain = await api("POST", "/api/keys", { provider: "custom", label: "Plain", url: `${fake.url}/plain/v1`, free: true });
  for (const k of Object.values(keys)) assert.ok(k.id, JSON.stringify(k));
  const list = (await api("GET", "/api/state")).keys;
  const by = (id) => list.find((k) => k.id === id);
  assert.equal(by(keys.deepseek.id).url, `${fake.url}/deepseek/v1`);
  assert.equal(by(keys.lmstudio.id).label, "LM Studio");
  assert.equal(by(keys.plain.id).free, true);
  assert.ok(!JSON.stringify(list).includes("sk-deep-1234567890"));
  assert.match((await api("POST", "/api/keys", { provider: "custom", secret: "x" })).error, /address/);
  assert.match((await api("POST", "/api/keys", { provider: "openrouter" })).error, /full API key/);
});

test("addresses get tidied and a key never goes over plain http to the internet", () => {
  assert.equal(address("localhost:8080"), "http://localhost:8080/v1");
  assert.equal(address("192.168.1.9:1234/"), "http://192.168.1.9:1234/v1");
  assert.equal(address("api.groq.com/openai/v1"), "https://api.groq.com/openai/v1");
  assert.equal(address("https://api.x.ai/v1/chat/completions"), "https://api.x.ai/v1");
  assert.equal(address("http://my-box:8000/v1", "secret"), "http://my-box:8000/v1");
  assert.equal(address("http://[::1]:8000", "secret"), "http://[::1]:8000/v1");
  assert.throws(() => address("http://api.example.com/v1", "secret"), /https/);
  assert.throws(() => address("http://localhost.example.com/v1", "secret"), /https/);
  assert.throws(() => address("http://10.example.com/v1", "secret"), /https/);
  assert.throws(() => address("https://me:pass@example.com/v1"), /own field/);
  assert.throws(() => address("https://example.com/v1?key=abc"), /own field/);
  assert.throws(() => address("file:///etc/passwd"), /address/);
  assert.throws(() => address(""), /address/);
});

test("model lists leave out what can't chat, and a service with no list gives none", async () => {
  const models = async (k) => (await api("GET", `/api/keys/${keys[k].id}/models`)).models;
  assert.deepEqual(await models("openrouter"), ["anthropic/claude-sonnet-5.5", "openrouter/auto", "x/always-thinks"]);
  assert.deepEqual(await models("lmstudio"), ["qwen/qwen3.8-27b"]);
  assert.deepEqual(await models("plain"), []);
  const bad = await api("POST", "/api/keys", { provider: "openrouter", label: "bad", secret: "sk-or-v1-wrongwrongwrong" });
  assert.match((await api("GET", `/api/keys/${bad.id}/models`)).error, /OpenRouter didn't accept this API key/);
});

for (const [k, model] of [["openrouter", "anthropic/claude-sonnet-5.5"], ["openrouter", "x/always-thinks"], ["lmstudio", "qwen/qwen3.8-27b"], ["deepseek", "deepseek-v5"], ["mistral", "mistral-large-4"]]) {
  test(`one ${model} agent on ${k} thinks, uses tools and answers twice`, async () => {
    const name = "W" + model.replace(/\W/g, "");
    const a = await api("POST", "/api/agents", { keyId: keys[k].id, name, model });
    fake.scripts[name] = structuredClone(work);
    await api("POST", "/api/chat", { to: name, text: "write two files" });
    const d = await finished(a.id);
    assert.deepEqual(errors(d), []);
    assert.equal(fs.readFileSync(path.join(d.agent.folder, "b.txt"), "utf8"), "two");
    assert.deepEqual(d.events.filter((e) => e.type === "thinking").map((e) => e.text), ["I should write it first.", "Now read it back."]);
    assert.ok(d.events.some((e) => e.type === "text" && e.text === "Writing."));
    assert.ok(d.events.some((e) => e.type === "msg" && e.dir === "out" && e.text === "Both are written."));
    fake.scripts[name] = [[{ text: "You're welcome." }]];
    await api("POST", "/api/chat", { to: name, text: "thanks" });
    const e = await finished(a.id, 2);
    assert.deepEqual(errors(e), []);
    assert.ok(e.spend.total.input > 0 && e.spend.total.output > 0);
  });
}

test("openrouter gets thinking back unchanged, one session per agent, and its own cost counts", async () => {
  const all = sent("Wanthropicclaudesonnet55");
  assert.equal(new Set(all.map((b) => b.session_id)).size, 1);
  assert.deepEqual(all[0].reasoning, { effort: "medium" });
  assert.deepEqual(all[0].cache_control, { type: "ephemeral" });
  const back = all[1].messages.find((m) => m.role === "assistant");
  assert.equal(back.reasoning_details.length, 1);
  assert.equal(back.reasoning_details[0].text, "I should write it first.");
  assert.ok(back.reasoning_details[0].signature);
  assert.deepEqual(sent("Wxalwaysthinks")[0].reasoning, { effort: "low" });
  const a = (await api("GET", "/api/state")).agents.find((x) => x.name === "Wanthropicclaudesonnet55");
  assert.ok(Math.abs(a.spent.cost - 0.0123 * 4) < 1e-9, a.spent.cost);
  assert.equal(a.spent.priced, true);
});

test("prices come from openrouter's list, other services get the high guess and free ones cost nothing", async () => {
  assert.deepEqual(price("openrouter", "anthropic/claude-sonnet-5.5"), [2, 0.09999999999999999, 10]);
  assert.deepEqual(price("openrouter", "anthropic/claude-sonnet-5.5:nitro"), price("openrouter", "anthropic/claude-sonnet-5.5"));
  assert.deepEqual(price("openrouter", "x/no-tools:free"), [0, 0, 0]);
  assert.deepEqual(price("openrouter", "openrouter/auto"), [10, 1, 50]);
  assert.deepEqual(price("custom", "gpt-6-luna"), [10, 1, 50]);
  assert.equal(cost("lmstudio", "qwen", { input: 1e6, output: 1e6 }), 0);
  const agents = (await api("GET", "/api/state")).agents;
  const deep = agents.find((x) => x.name === "Wdeepseekv5");
  assert.ok(deep.spent.cost > 0 && deep.spent.priced === false);
  const lm = agents.find((x) => x.name === "Wqwenqwen3827b");
  assert.ok(lm.spent.cost === 0 && lm.spent.priced !== false);
});

test("a model with no known price stops at its budget", async () => {
  const a = await api("POST", "/api/agents", { keyId: keys.deepseek.id, name: "Capped", model: "deepseek-v5", cap: 0.01 });
  fake.scripts.Capped = Array.from({ length: 10 }, () => [{ tool: "write_file", input: { path: "a.txt", content: "x".repeat(400) } }]);
  await api("POST", "/api/chat", { to: "Capped", text: "go" });
  const d = await until(async () => {
    const d = await live(a.id);
    return d.agent.status === "budget" && d;
  });
  assert.ok(d.spend.runs[0].steps < 10);
});

test("a service with no tool support, usage, thinking or model list still does the work", async () => {
  const a = await api("POST", "/api/agents", { keyId: keys.plain.id, name: "Plainy", model: "old-model" });
  fake.scripts.Plainy = [
    [{ text: '{"name": "write_file", "arguments": {"path": "a.txt", "content": "hi"}}' }],
    [{ text: "All done." }],
  ];
  await api("POST", "/api/chat", { to: "Plainy", text: "write a file" });
  await until(async () => (await live(a.id)).agent.status === "waiting");
  const [ask] = (await api("GET", "/api/state")).requests;
  await api("POST", `/api/requests/${ask.id}`, { choice: "once" });
  const d = await finished(a.id);
  assert.deepEqual(errors(d), []);
  assert.equal(fs.readFileSync(path.join(d.agent.folder, "a.txt"), "utf8"), "hi");
  assert.ok(d.events.some((e) => e.type === "msg" && e.dir === "out" && e.text === "All done."));
  assert.equal(d.spend.total.cost, 0);
  const last = sent("Plainy").at(-1);
  assert.ok(!last.tools && !last.stream_options && !last.reasoning_effort);
  assert.match(last.messages.at(-1).content, /^\[result\] write_file/);
});

test("the router works on each service", async () => {
  for (const [k, model] of [["openrouter", "anthropic/claude-sonnet-5.5"], ["deepseek", "deepseek-v5"], ["plain", "old-model"]]) {
    const p = await api("POST", "/api/projects", { name: `R${k}` });
    await api("PATCH", "/api/settings", { router: { keyId: keys[k].id, model } });
    for (const n of ["One", "Two"]) await api("POST", "/api/agents", { keyId: keys[k].id, name: n + k, model, project: p.id });
    await api("POST", "/api/chat", { to: "everyone", text: `someone check this for ${k}` });
    const e = await until(async () => (await api("GET", "/api/router")).log.find((x) => x.text.includes(`for ${k}`)));
    assert.equal(e.error, undefined, JSON.stringify(e));
    assert.deepEqual(e.decisions.filter((x) => x.yes).map((x) => x.name), [`Two${k}`]);
  }
  await api("PATCH", "/api/settings", { router: null });
  await api("PATCH", "/api/projects/main", { current: true });
});

test("an agent keeps its chat when it moves between companies", async () => {
  const oa = await api("POST", "/api/keys", { provider: "openai", label: "oa", secret: clouds.oaKey });
  const a = await api("POST", "/api/agents", { keyId: oa.id, name: "Mover", model: "gpt-6.2-sol" });
  clouds.scripts.Mover = [[{ think: "hm" }, { tool: "write_file", input: { path: "a.txt", content: "one" } }], [{ text: "The code word is plum." }]];
  await api("POST", "/api/chat", { to: "Mover", text: "start" });
  let runs = 1;
  assert.deepEqual(errors(await finished(a.id, runs)), []);
  const hops = [["openrouter", "anthropic/claude-sonnet-5.5"], ["deepseek", "deepseek-v5"], ["mistral", "mistral-large-4"], ["lmstudio", "qwen/qwen3.8-27b"], ["openrouter", "x/always-thinks"]];
  for (const [k, model] of hops) {
    await api("PATCH", `/api/agents/${a.id}`, { keyId: keys[k].id, model });
    fake.scripts.Mover = [[{ think: "Let me look." }, { tool: "read_file", input: { path: "a.txt" } }], [{ text: `Hello from ${model}.` }]];
    await api("POST", "/api/chat", { to: "Mover", text: `now ${model}` });
    const d = await finished(a.id, ++runs);
    assert.deepEqual(errors(d), [], model);
    const text = JSON.stringify(sent("Mover").at(-1).messages);
    assert.ok(text.includes("The code word is plum.") && text.includes("write_file"), model);
  }
  await api("PATCH", `/api/agents/${a.id}`, { keyId: oa.id, model: "gpt-6.2-sol" });
  clouds.scripts.Mover = [[{ text: "Back home." }]];
  await api("POST", "/api/chat", { to: "Mover", text: "and back" });
  assert.deepEqual(errors(await finished(a.id, ++runs)), []);
  const input = JSON.stringify(clouds.seen.filter((s) => told(s.body).includes("You are Mover,")).at(-1).body.input);
  assert.ok(input.includes("Hello from mistral-large-4.") && !input.includes("reasoning_details") && !input.includes("Let me look."));
});

test("a model switch on one key doesn't send the old model's signed thinking", async () => {
  const a = await api("POST", "/api/agents", { keyId: keys.openrouter.id, name: "Cheapy", model: "anthropic/claude-sonnet-5.5", cheap: "x/always-thinks" });
  fake.scripts.Cheapy = structuredClone(work);
  await api("POST", "/api/chat", { to: "Cheapy", text: "go" });
  const d = await finished(a.id);
  assert.deepEqual(errors(d), []);
  assert.equal(d.events.filter((e) => /cheap model/.test(e.text || "")).length, 0);
  assert.deepEqual(sent("Cheapy").map((b) => b.model), ["anthropic/claude-sonnet-5.5", "x/always-thinks", "x/always-thinks"]);
});

test("stop ends a stream that hangs", async () => {
  const a = await api("POST", "/api/agents", { keyId: keys.openrouter.id, name: "Hanger", model: "anthropic/claude-sonnet-5.5" });
  fake.scripts.Hanger = [[{ think: "Thinking for a long time." }, { hang: true }]];
  await api("POST", "/api/chat", { to: "Hanger", text: "go" });
  await until(async () => (await live(a.id)).events.some((e) => e.type === "thinking"));
  await api("POST", `/api/agents/${a.id}/stop`);
  const d = await until(async () => {
    const d = await live(a.id);
    return d.agent.status === "idle" && d;
  });
  assert.ok(d.events.some((e) => e.text === "Stopped."));
});

test("a busy service is tried again and a dropped stream says so", async () => {
  const a = await api("POST", "/api/agents", { keyId: keys.openrouter.id, name: "Busy", model: "anthropic/claude-sonnet-5.5" });
  fake.scripts.Busy = [[{ status: 502, body: { error: { message: "Bad gateway", code: 502 } } }], [{ text: "Made it." }]];
  await api("POST", "/api/chat", { to: "Busy", text: "go" });
  assert.deepEqual(errors(await finished(a.id)), []);
  fake.scripts.Busy = Array.from({ length: 4 }, () => [{ text: "Half of a" }, { cut: true }]);
  await api("POST", "/api/chat", { to: "Busy", text: "again" });
  assert.match(errors(await finished(a.id, 2)).join(), /OpenRouter sent a reply mun couldn't read/);
  fake.scripts.Busy = [[{ text: "Half" }, { error: { code: 402, message: "Insufficient credits" } }]];
  await api("POST", "/api/chat", { to: "Busy", text: "again" });
  assert.match(errors(await finished(a.id, 3)).at(-1), /out of credit/);
});

test("little credit left caps the reply instead of stopping", async () => {
  const a = await api("POST", "/api/agents", { keyId: keys.openrouter.id, name: "Poor", model: "anthropic/claude-sonnet-5.5" });
  fake.scripts.Poor = [[{ status: 402, body: { error: { message: "This request requires more credits, or fewer max_tokens. You requested up to 64000 tokens, but can only afford 9000.", code: 402 } } }], [{ text: "Short." }]];
  await api("POST", "/api/chat", { to: "Poor", text: "go" });
  assert.deepEqual(errors(await finished(a.id)), []);
  assert.deepEqual(sent("Poor").map((b) => b.max_tokens), [undefined, 8900]);
});

test("a long chat gets summarized before it outgrows the context lm studio loaded", async () => {
  fake.loaded = 24000;
  const a = await api("POST", "/api/agents", { keyId: keys.lmstudio.id, name: "Longy", model: "qwen/qwen3.8-27b" });
  fake.scripts.Longy = Array.from({ length: 14 }, () => [{ text: Array.from({ length: 1500 }, (_, i) => `w${i} `).join("") }]);
  for (let i = 1; i < 14; i++) {
    await api("POST", "/api/chat", { to: "Longy", text: `part ${i}` });
    await finished(a.id, i);
  }
  const d = await live(a.id);
  assert.deepEqual(errors(d), []);
  assert.ok(d.events.some((e) => /Summarized older messages/.test(e.text || "")));
  for (const b of sent("Longy")) assert.ok(JSON.stringify(b).length / 3 < 24000);
});

test("images go along, and a model that can't read them gets told", async () => {
  const q = [];
  const p = chat("custom", "", `${fake.url}/plain/v1`);
  p.addUser(q, "[chat] user to you: look", [{ type: "image/png", name: "a.png", data: "iVBORw0KGgo=" }, { type: "application/pdf", name: "b.pdf", data: "JVBERi0=" }]);
  assert.equal(q[0].content[1].image_url.url, "data:image/png;base64,iVBORw0KGgo=");
  assert.match(q[0].content[0].text, /b\.pdf left out/);
  const n = fake.seen.length;
  await p.step({ model: "blind", system: "s", history: q, tools: [], on() {} });
  assert.match(fake.seen.slice(n).at(-1).body.messages[1].content, /look\n[\s\S]*\[mun\] The user sent a picture here\. You can't see pictures/);
});

test("old big pictures and written files come out of the chat in this format too", () => {
  const p = chat("custom", "", `${fake.url}/plain/v1`);
  const h = [];
  for (let i = 0; i < 3; i++) p.addUser(h, `look ${i}`, [{ type: "image/png", name: "a.png", data: "A".repeat(9e6) }]);
  lighten(h);
  assert.deepEqual(h.map((m) => m.content[1].type), ["text", "image_url", "image_url"]);
  p.addReply(h, "", [{ id: "c1", name: "write_file", input: { path: "a.txt", content: "x".repeat(9000) } }]);
  p.addResults(h, [{ id: "c1", name: "write_file", output: "y".repeat(9000) }]);
  shorten(h, h.length);
  assert.ok(h.every(p.own));
  assert.equal(JSON.parse(h[3].tool_calls[0].function.arguments).path, "a.txt");
  assert.ok(h[3].tool_calls[0].function.arguments.length < 500 && h[4].content.length < 2000);
});

test("think tags, odd tool call chunks and plain json replies are read right", async () => {
  const make = async (parts, type = "text/event-stream") => {
    const old = globalThis.fetch;
    globalThis.fetch = async (url) => (String(url).endsWith("/models") ? new Response("{}", { status: 404 }) : new Response(type.includes("json") ? JSON.stringify(parts) : parts.map((d) => `data:${JSON.stringify(d)}\r\n\r\n`).join(""), { headers: { "content-type": type } }));
    const heard = [];
    const history = [];
    try {
      const out = await chat("custom", "", "http://odd.local/v1").step({ model: "m" + Math.random(), system: "s", history, tools: [{ name: "read_file", description: "", params: { type: "object", properties: {} } }], on: (k, t) => t && heard.push([k, t]) });
      return { out, history, thinking: heard.filter((h) => h[0] === "thinking").map((h) => h[1]).join(""), text: heard.filter((h) => h[0] === "text").map((h) => h[1]).join("") };
    } finally {
      globalThis.fetch = old;
    }
  };
  const say = (...list) => [...list.map((content) => ({ choices: [{ delta: { content } }] })), { choices: [{ delta: {}, finish_reason: "stop" }] }];
  let r = await make(say("<th", "ink>plan a</t", "hink>\n\nThe an", "swer"));
  assert.deepEqual([r.thinking, r.text, r.history[0].content], ["plan a", "The answer", "The answer"]);
  r = await make(say("[TOOL_REQUEST]", '{"name": "read_file", "arguments": {"path": "a"}}', "[END_TOOL_REQUEST]"));
  assert.deepEqual([r.out.calls.map((c) => [c.name, c.input, c.text]), r.text], [[["read_file", { path: "a" }, true]], ""]);
  const call = (c) => ({ choices: [{ delta: { tool_calls: [c] } }] });
  r = await make([call({ index: 0, id: "a", function: { name: "read_file", arguments: '{"path":"1"}' } }), call({ index: 0, id: "b", function: { name: "read_file", arguments: '{"path":"2"}' } }), { choices: [{ delta: {}, finish_reason: "tool_calls" }] }]);
  assert.deepEqual(r.out.calls.map((c) => [c.id, c.input.path]), [["a", "1"], ["b", "2"]]);
  r = await make([call({ function: { name: "read_file", arguments: { path: "1" } } }), call({ function: { name: "read_file", arguments: { path: "2" } } }), { choices: [{ delta: {}, finish_reason: "tool_calls" }] }]);
  assert.deepEqual(r.out.calls.map((c) => c.input.path), ["1", "2"]);
  r = await make({ choices: [{ message: { role: "assistant", content: "Whole reply", reasoning_content: "why" }, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 6, total_tokens: 31, completion_tokens_details: { reasoning_tokens: 20 } } }, "application/json");
  assert.deepEqual([r.text, r.thinking, r.out.usage.output], ["Whole reply", "why", 26]);
});

test("errors name the service and say what to do", () => {
  const lm = { provider: "lmstudio", label: "LM Studio", url: "http://localhost:1234/v1" };
  const own = { provider: "custom", label: "Groq", url: "https://api.groq.com/openai/v1" };
  const or = { provider: "openrouter", label: "OR", secret: "x" };
  const err = (status, message, more = {}) => Object.assign(new Error(message), { status, error: { message, code: status, ...more } });
  const down = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  assert.equal(explain(down, lm, "m").line, "LM Studio isn't running at http://localhost:1234.");
  assert.equal(explain(down, own, "m").line, "Couldn't reach Groq.");
  assert.equal(explain(err(401, "no"), own, "m").line, "Groq needs an API key.");
  assert.equal(explain(Object.assign(new Error("404 Not Found"), { status: 404, web: true }), own, "m").line, "Groq sent back a web page, not a model's answer.");
  assert.match(explain(err(400, "The number of tokens to keep from the initial prompt is greater than the context length."), lm, "m").fix, /longer context/);
  assert.equal(explain(err(403, "Key limit exceeded"), or, "m").line, "Key limit exceeded");
  assert.equal(explain(err(400, "Provider returned error", { metadata: { raw: '{"error":{"message":"The real reason"}}' } }), or, "m").line, "The real reason");
  assert.match(explain(err(404, "No endpoints found matching your data policy"), or, "m").fix, /privacy settings/);
});

test("the key goes only to its own address and stays out of chats and shared runs", async () => {
  const secret = "sk-deep-1234567890";
  for (const s of fake.seen) if (JSON.stringify(s.headers).includes(secret)) assert.equal(s.name, "deepseek");
  for (const s of fake.seen) if (JSON.stringify(s.headers).includes(fake.key)) assert.equal(s.name, "openrouter");
  assert.ok(!clouds.seen.some((s) => JSON.stringify(s.headers).includes(secret) || JSON.stringify(s.headers).includes(fake.key)));
  const a = await api("POST", "/api/agents", { keyId: keys.deepseek.id, name: "Leaky", model: "deepseek-v5" });
  fake.scripts.Leaky = [[{ tool: "write_file", input: { path: "a.txt", content: secret } }], [{ tool: "read_file", input: { path: "a.txt" } }], [{ text: `The key is ${secret}.` }]];
  await api("POST", "/api/chat", { to: "Leaky", text: "go" });
  const d = await finished(a.id);
  assert.ok(!JSON.stringify(d.events.filter((e) => e.type === "tool")).includes(secret));
  assert.ok(!JSON.stringify(await api("POST", `/api/agents/${a.id}/share`, { run: 0 })).includes(secret));
});

test("a pasted openrouter key starts an agent on openrouter", async () => {
  const a = await api("POST", "/api/try", { secret: fake.key });
  assert.equal(a.model, "anthropic/claude-sonnet-5.5");
  const key = (await api("GET", "/api/state")).keys.find((k) => k.id === a.keyId);
  assert.equal(key.provider, "openrouter");
});

test("a team file from a custom address leaves the address out and asks for a model", async () => {
  const p = await api("POST", "/api/projects", { name: "Share" });
  await api("POST", "/api/agents", { keyId: keys.deepseek.id, name: "Solo", model: "deepseek-v5", project: p.id });
  const t = await api("GET", `/api/projects/${p.id}/team`);
  assert.equal(t.agents[0].provider, "");
  assert.ok(!JSON.stringify(t).includes(fake.url));
  assert.match((await api("POST", "/api/teams", { team: t, keyId: keys.mistral.id })).error, /Pick a model/);
});
