import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-fail-"));
const mock = await mockServer();
const closed = await new Promise((done) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => {
    const port = s.address().port;
    s.close(() => done(`http://127.0.0.1:${port}`));
  });
});
Object.assign(process.env, { MUN_HOME: home, MUN_SAVE_MS: "50" });
process.env.MUN_OLLAMA_HOST = closed;
process.env.MUN_ANTHROPIC_URL = mock.url;
process.env.MUN_OPENAI_URL = mock.url + "/oa";
process.env.MUN_GEMINI_URL = mock.url;
process.env.MUN_GITHUB_API = closed;
const { start } = await import("../src/server.js");
const trigger = await import("../src/trigger.js");
const { explain } = await import("../src/errors.js");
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

const cases = {
  anthropic: { key: { provider: "anthropic", secret: "sk-ant-test-123456" }, model: "claude-test", send: (text) => [{ tool: "send_message", input: { to: "user", text } }] },
  openai: { key: { provider: "openai", secret: "sk-test-123456" }, model: "gpt-test", send: (text) => [{ type: "response.output_item.added", item: {} }, done([{ type: "function_call", id: "fc", call_id: "c1", name: "send_message", arguments: JSON.stringify({ to: "user", text }), status: "completed" }])] },
  gemini: { key: { provider: "gemini", secret: "g-test-123456" }, model: "gemini-test", send: (text) => gem([{ functionCall: { name: "send_message", args: { to: "user", text } } }]) },
  ollama: { key: { provider: "ollama", url: mock.url }, model: "qwen3:8b", send: (text) => [{ tool: "send_message", input: { to: "user", text } }] },
};

const faults = {
  "a bad request": [{ status: 400, message: "messages.0: bad thing" }, /bad thing/],
  "a bad key": [{ status: 401, message: "invalid x-api-key" }, /didn't accept this API key/],
  "a revoked key": [{ status: 403, message: "Your key was revoked" }, /didn't accept this API key/],
  "a model that doesn't exist": [{ status: 404, message: "model: nope" }, /has no model called|doesn't have/],
  "a server error": [{ status: 500, message: "Internal server error" }, /server error/],
  "an outage": [{ status: 503, message: "Service unavailable" }, /server error|overloaded/],
  "a gateway page": [{ junk: "<html><body>502 Bad Gateway</body></html>", status: 502, type: "text/html" }, /server error/],
  "a chat too long": [{ status: 400, message: "prompt is too long: 250000 tokens > 200000 maximum" }, /too long for/],
  "a stream that cuts off": [{ cut: true }, /stopped partway/],
  "an empty reply": [{ empty: true }, /couldn't read|without a reply/],
  "a reply that isn't JSON": [{ junk: "not json at all {{{" }, /couldn't read|without a reply/],
};

function plain(e) {
  assert.ok(e, "no error shown");
  for (const t of [e.text, e.fix || ""]) {
    assert.doesNotMatch(t, /[{}]|\bat .*:\d+:\d+|Error:|undefined|null|terminated|fetch failed|ECONN|ENOTFOUND|chunks/, t);
    assert.ok(t.length < 240, t);
  }
}

let n = 0;
async function agent(c) {
  const key = await api("POST", "/api/keys", { label: `k${n}`, ...c.key });
  return api("POST", "/api/agents", { keyId: key.id, name: `Bot${n++}`, model: c.model });
}

const view = (a) => api("GET", `/api/agents/${a.id}`);
const last = (s) => s.events.findLast((e) => e.type === "error" || (e.type === "note" && /without a reply/.test(e.text)));

async function settle(a, after, ms) {
  return until(async () => {
    const s = await view(a);
    const e = last(s);
    return e && e.n > after && s.agent.status !== "working" ? s : null;
  }, ms);
}

for (const [name, c] of Object.entries(cases)) {
  for (const [what, [f, want]] of Object.entries(faults)) {
    test(`${name} shows a plain error for ${what}, and Retry works after`, async () => {
      const a = await agent(c);
      mock.queue.fail[name] = f;
      await api("POST", "/api/chat", { to: a.name, text: "hey" });
      const s = await settle(a, 0);
      mock.queue.fail[name] = null;
      const e = last(s);
      plain(e);
      assert.match(e.text, want);
      assert.notEqual(s.agent.status, "limit");
      if (e.type !== "error") return;
      mock.queue[name].push(c.send("Back"));
      await api("POST", `/api/agents/${a.id}/retry`);
      await until(async () => (await api("GET", "/api/state")).chat.some((m) => m.from === a.name && m.text === "Back"));
    });
  }

  if (name === "ollama") continue;
  test(`${name} waits out a rate limit with a countdown`, async (t) => {
    t.after(() => (mock.queue.fail[name] = null));
    const a = await agent(c);
    mock.queue.fail[name] = name === "gemini" ? { status: 429, body: { error: { code: 429, message: "slow down", status: "RESOURCE_EXHAUSTED", details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "40s" }] } } } : { status: 429, message: "slow down", headers: { "retry-after": "40" } };
    await api("POST", "/api/chat", { to: a.name, text: "hey" });
    const s = await until(async () => {
      const s = await view(a);
      return s.agent.status === "limit" ? s : null;
    });
    const e = last(s);
    plain(e);
    assert.match(e.text, /limit reached/);
    assert.ok(Math.abs(s.agent.until - Date.now() - 40000) < 5000, String(s.agent.until - Date.now()));
    const hits = mock.queue.failed;
    await api("POST", `/api/agents/${a.id}/stop`);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal((await view(a)).agent.status, "idle");
    assert.equal(mock.queue.failed, hits);
  });
}

test("a rate limit that never lifts stops after three waits", async () => {
  const a = await agent(cases.anthropic);
  mock.queue.fail.anthropic = { status: 429, message: "slow down", headers: { "retry-after": "1" } };
  const before = mock.queue.failed;
  await api("POST", "/api/chat", { to: a.name, text: "hey" });
  const s = await until(async () => {
    const s = await view(a);
    return s.agent.status === "error" ? s : null;
  }, 15000);
  mock.queue.fail.anthropic = null;
  assert.equal(mock.queue.failed - before, 4);
  const e = last(s);
  plain(e);
  assert.match(e.fix, /3 times/);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(mock.queue.failed - before, 4);
  assert.ok((await api("GET", "/api/state")).chat.some((m) => m.from === "mun" && m.text.includes(a.name)));
});

async function away(name, url, ms) {
  const env = `MUN_${name.toUpperCase()}_URL`;
  const was = process.env[env];
  const c = name === "ollama" ? { ...cases.ollama, key: { provider: "ollama", url } } : cases[name];
  const a = await agent(c);
  process.env[env] = url;
  try {
    await api("POST", "/api/chat", { to: a.name, text: "hey" });
    const e = last(await settle(a, 0, ms));
    plain(e);
    return e;
  } finally {
    process.env[env] = was;
  }
}

for (const name of Object.keys(cases)) {
  test(`${name} says plainly when it can't be reached`, async () => {
    const e = await away(name, name === "openai" ? closed + "/v1" : closed);
    assert.match(e.text, name === "ollama" ? /Ollama isn't running/ : /Couldn't reach/);
  });
}

test("a name that doesn't resolve reads as no internet", async () => {
  const e = await away("openai", "http://mun-nowhere.invalid/v1", 90000);
  assert.match(e.text, /Couldn't reach OpenAI/);
  assert.match(e.fix, /internet/);
});

test("a router that fails tells the user in the chat and nobody hangs", async () => {
  const p = await api("POST", "/api/projects", { name: "Fails" });
  const key = await api("POST", "/api/keys", { label: "team", ...cases.anthropic.key });
  const one = await api("POST", "/api/agents", { keyId: key.id, name: "Ann", model: "claude-test", project: p.id, role: "writes" });
  const two = await api("POST", "/api/agents", { keyId: key.id, name: "Ben", model: "claude-test", project: p.id, role: "checks" });
  mock.queue.fail.anthropic = { status: 401, message: "invalid x-api-key" };
  await api("POST", "/api/chat", { to: "everyone", text: "what should we build", project: p.id });
  const msg = await until(async () => (await api("GET", "/api/state")).chat.find((m) => m.from === "mun" && m.project === p.id && /No one answered/.test(m.text)));
  mock.queue.fail.anthropic = null;
  assert.match(msg.text, /didn't accept this API key/);
  assert.doesNotMatch(msg.text, /[{}]/);
  for (const a of [one, two]) assert.notEqual((await view(a)).agent.status, "working");
});

test("a GitHub trigger that can't reach GitHub says so plainly", async () => {
  await assert.rejects(trigger.poll({ id: "t", repo: "me/app", on: ["push"] }, () => {}), /Couldn't reach GitHub/);
});

test("a full disk stops the agent with a plain error and nothing crashes", async () => {
  const a = await agent(cases.anthropic);
  const write = fs.writeFileSync;
  const append = fs.appendFileSync;
  const full = (fn) => (file, ...rest) => {
    if (String(file).startsWith(path.join(home, "agents", a.id))) throw Object.assign(new Error(`ENOSPC: no space left on device, write`), { code: "ENOSPC" });
    return fn(file, ...rest);
  };
  mock.queue.anthropic.push(cases.anthropic.send("Saved?"));
  fs.writeFileSync = full(write);
  fs.appendFileSync = full(append);
  try {
    await api("POST", "/api/chat", { to: a.name, text: "hey" });
    const s = await settle(a, 0);
    assert.equal(s.agent.status, "error");
    const e = last(s);
    plain(e);
    assert.match(e.text, /disk is full/);
    assert.ok((await api("GET", "/api/state")).agents.length);
  } finally {
    fs.writeFileSync = write;
    fs.appendFileSync = append;
  }
});

test("a disk that fails only once the answer is there doesn't make the job look failed", async () => {
  const a = await agent(cases.anthropic);
  const write = fs.writeFileSync;
  mock.queue.by[a.name] = [cases.anthropic.send("All of it is here.")];
  let failed = 0;
  fs.writeFileSync = (file, data, ...rest) => {
    if (String(file).startsWith(path.join(home, "agents", a.id, "history.json")) && String(data).includes("All of it is here.") && failed++ < 1) throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
    return write(file, data, ...rest);
  };
  try {
    await api("POST", "/api/chat", { to: a.name, text: "is it?" });
    const s = await until(async () => {
      const v = await view(a);
      return failed && v.agent.status !== "working" ? v : null;
    });
    assert.equal(s.agent.status, "idle");
    assert.ok(!s.events.some((e) => e.type === "error"));
  } finally {
    fs.writeFileSync = write;
  }
});

test("a disk that fills up in the middle of a job stops the agent, and mun stays open", async () => {
  const a = await agent(cases.anthropic);
  const write = fs.writeFileSync;
  const append = fs.appendFileSync;
  const full = (fn) => (file, ...rest) => {
    if (!String(file).startsWith(home)) return fn(file, ...rest);
    if (String(file).endsWith(".tmp")) fn(file, "half");
    throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
  };
  mock.queue.by[a.name] = [() => {
    fs.writeFileSync = full(write);
    fs.appendFileSync = full(append);
    return [{ tool: "list_files", input: {} }];
  }];
  try {
    await api("POST", "/api/chat", { to: a.name, text: "hey" });
    const s = await settle(a, 0);
    assert.equal(s.agent.status, "error");
    assert.match(last(s).text, /disk is full/);
  } finally {
    fs.writeFileSync = write;
    fs.appendFileSync = append;
  }
  assert.ok(!fs.readdirSync(path.join(home, "agents", a.id)).some((f) => f.endsWith(".tmp")));
  assert.ok(!fs.existsSync(path.join(home, "chat.json.tmp")));
});

test("a message you send on a full disk is saved once there's room, and mun says so", async () => {
  const a = await agent(cases.anthropic);
  mock.queue.anthropic.push(cases.anthropic.send("Saved?"));
  const write = fs.writeFileSync;
  fs.writeFileSync = (file, ...rest) => {
    if (String(file).startsWith(home)) throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
    return write(file, ...rest);
  };
  try {
    await api("POST", "/api/chat", { to: a.name, text: "keep me please" });
    await settle(a, 0);
    assert.match((await api("GET", "/api/state")).saves.stuck, /can't save right now\. Your disk is full/);
  } finally {
    fs.writeFileSync = write;
  }
  for (let i = 0; i < 100 && (await api("GET", "/api/state")).saves.stuck; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal((await api("GET", "/api/state")).saves.stuck, null);
  assert.ok(["chat.json", "chat-new.jsonl"].some((f) => fs.existsSync(path.join(home, f)) && fs.readFileSync(path.join(home, f), "utf8").includes("keep me please")));
});

test("timeouts, missing models and long chats read plainly from every provider's wording", () => {
  const key = { provider: "gemini" };
  const stall = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("Headers Timeout Error"), { code: "UND_ERR_HEADERS_TIMEOUT" }) });
  assert.match(explain(stall, key, "g").line, /took too long/);
  const quiet = Object.assign(new TypeError("terminated"), { cause: Object.assign(new Error("Body Timeout Error"), { code: "UND_ERR_BODY_TIMEOUT" }) });
  assert.match(explain(quiet, key, "g").line, /took too long/);
  const sdk = Object.assign(new Error("Request timed out."), { name: "APIConnectionTimeoutError" });
  assert.match(explain(sdk, { provider: "anthropic" }, "c").line, /Anthropic took too long/);
  for (const at of ["/opt/mun/src/providers/chat.js:80:5", "C:\\mun\\node_modules\\openai\\streaming.mjs:9:1"]) {
    const stray = Object.assign(new TypeError("Cannot read properties of null (reading 'error')"), { stack: `TypeError: x\n    at read (${at})` });
    assert.match(explain(stray, { provider: "openrouter" }, "m").line, /sent a reply mun couldn't read/);
  }
  const gone = Object.assign(new Error("400 The requested model 'gpt-9' does not exist."), { status: 400, error: { message: "The requested model 'gpt-9' does not exist.", type: "invalid_request_error", code: "model_not_found" } });
  assert.match(explain(gone, { provider: "openai" }, "gpt-9").line, /no model called gpt-9/);
  const long = Object.assign(new Error("400"), { status: 400, error: { message: "Your input exceeds the context window of this model.", code: "context_length_exceeded" } });
  assert.match(explain(long, { provider: "openai" }, "gpt-x").line, /too long for gpt-x/);
  const big = Object.assign(new Error("{\"error\":{\"code\":400,\"message\":\"The input token count (2000000) exceeds the maximum number of tokens allowed (1048576).\",\"status\":\"INVALID_ARGUMENT\"}}"), { status: 400 });
  assert.match(explain(big, key, "g").line, /too long for g/);
  assert.match(explain(Object.assign(new Error("413"), { status: 413 }), { provider: "anthropic" }, "c").line, /too long/);
  assert.match(explain(Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }), key, "g").line, /disk is full/);
});

test("an agent whose model comes from a plugin that's gone says so and mun stays open", async () => {
  const store = await import("../src/store.js");
  const a = await api("POST", "/api/agents", { keyId: store.addKey({ provider: "gone", secret: "x-test-123456" }), name: "Pip", model: "m" });
  await api("POST", "/api/chat", { to: "Pip", text: "hi" });
  const { agent, events } = await api("GET", `/api/agents/${a.id}`);
  assert.equal(agent.status, "error");
  assert.match(events.at(-1).text, /comes from a plugin that's off or removed/);
});
