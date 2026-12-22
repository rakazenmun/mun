import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";
import { fakeClouds } from "./fakes.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-switch-"));
const mock = await mockServer();
const fake = await fakeClouds();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
process.env.MUN_OPENAI_URL = fake.openaiUrl;
process.env.MUN_GEMINI_URL = fake.geminiUrl;
const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
const { adopt, convert } = await import("../src/switch.js");
const { anthropic } = await import("../src/providers/anthropic.js");
const { openai } = await import("../src/providers/openai.js");
const { gemini } = await import("../src/providers/gemini.js");
const { ollama } = await import("../src/providers/ollama.js");
const { test: free } = await import("../src/providers/test.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 8000) {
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
  fake.server.close();
});

const makers = {
  anthropic: anthropic("sk-ant-x", mock.url),
  openai: openai("sk-x", fake.openaiUrl),
  chatgpt: openai("", fake.openaiUrl, { token: async () => "x" }),
  gemini: gemini("g", fake.geminiUrl),
  ollama: ollama("", mock.url),
  test: free(),
};
const png = "iVBORw0KGgo=";

const native = {
  anthropic: (h) => h.push({ role: "assistant", content: [{ type: "thinking", thinking: "secret plan", signature: "sig" }, { type: "text", text: "Reading both." }, { type: "tool_use", id: "toolu_1", name: "read_file", input: { path: "a.txt" } }, { type: "tool_use", id: "toolu_2", name: "read_file", input: { path: "b.txt" } }] }),
  openai: (h) => h.push({ type: "reasoning", id: "rs_1", summary: [{ type: "summary_text", text: "secret plan" }] }, { type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text: "Reading both.", annotations: [] }] }, { type: "function_call", id: "fc_1", call_id: "toolu_1", name: "read_file", arguments: '{"path":"a.txt"}' }, { type: "function_call", id: "fc_2", call_id: "toolu_2", name: "read_file", arguments: '{"path":"b.txt"}' }),
  chatgpt: (h) => h.push({ type: "reasoning", id: "rs_1", summary: [], encrypted_content: "secret plan" }, { type: "message", role: "assistant", content: [{ type: "output_text", text: "Reading both.", annotations: [] }] }, { type: "function_call", call_id: "toolu_1", namespace: "mun", name: "read_file", arguments: '{"path":"a.txt"}' }, { type: "function_call", call_id: "toolu_2", namespace: "mun", name: "read_file", arguments: '{"path":"b.txt"}' }),
  gemini: (h) => h.push({ role: "model", parts: [{ text: "secret plan", thought: true }, { text: "Reading both." }, { functionCall: { id: "toolu_1", name: "read_file", args: { path: "a.txt" } }, thoughtSignature: "sig" }, { functionCall: { id: "toolu_2", name: "read_file", args: { path: "b.txt" } } }] }),
  ollama: (h) => h.push({ role: "assistant", content: "Reading both.", thinking: "secret plan", tool_calls: [{ function: { name: "read_file", arguments: { path: "a.txt" } } }, { function: { name: "read_file", arguments: { path: "b.txt" } } }] }),
  test: (h) => h.push({ role: "assistant", text: "Reading both.", calls: [{ id: "toolu_1", name: "read_file", input: { path: "a.txt" } }, { id: "toolu_2", name: "read_file", input: { path: "b.txt" } }] }),
};

function sample(name) {
  const h = [];
  const marks = [];
  const add = (text, images) => {
    const at = h.length;
    const last = at ? structuredClone(h[at - 1]) : null;
    makers[name].addUser(h, text, images);
    marks.push({ at, msgs: [{ id: text }], last: h.length === at ? last : null });
  };
  add("look at this", [{ type: "image/png", name: "a.png", data: png }]);
  native[name](h);
  makers[name].addResults(h, [{ id: "toolu_1", name: "read_file", output: "alpha" }, { id: "toolu_2", name: "read_file", output: "no such file", isError: true }]);
  add("and now?");
  makers[name].addUser(h, "are you there?");
  return { history: h, marks };
}

const plain = { ollama: 1, test: 1 };

for (const from of Object.keys(makers)) for (const to of Object.keys(makers)) {
  if (from === to) {
    test(`a chat that stays on ${from} isn't touched`, () => {
      const r = sample(from);
      const was = structuredClone(r);
      assert.equal(adopt(r, makers[to]), false);
      assert.deepEqual(r, was);
    });
    continue;
  }
  test(`a chat moves from ${from} to ${to}`, () => {
    const r = sample(from);
    const old = structuredClone(r);
    assert.equal(adopt(r, makers[to]), true);
    assert.ok(r.history.every(makers[to].own), JSON.stringify(r.history));
    assert.equal(adopt(r, makers[to]), false);
    const s = JSON.stringify(r.history);
    for (const t of ["look at this", "Reading both.", "a.txt", "b.txt", "alpha", "no such file", "and now?", "are you there?"]) assert.equal(s.split(t).length, 2, `${t} is there once: ${s}`);
    assert.doesNotMatch(s, /secret plan|"sig"|rs_1|toolu_/);
    if (from !== "test" && to !== "test") assert.ok(s.includes(png) && (to === "ollama" || s.includes("image/png")), s);
    for (const id of plain[to] ? [] : ["call_1", "call_2"]) assert.equal(s.split(`"${id}"`).length, 3, `${id} has its call and its result`);

    const mark = r.marks[1];
    const back = r.history.slice(0, mark.at);
    if (mark.last) back[mark.at - 1] = mark.last;
    const want = old.history.slice(0, old.marks[1].at);
    if (old.marks[1].last) want[old.marks[1].at - 1] = old.marks[1].last;
    assert.deepEqual(back, convert(want, makers[to]));
    assert.doesNotMatch(JSON.stringify(back), /and now/);
    assert.deepEqual(r.marks[0].at, 0);
  });
}

test("a tool call that never got a result is closed", () => {
  const h = [{ role: "user", content: "go" }, { role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name: "read_file", input: {} }] }];
  const out = convert(h, makers.openai);
  assert.deepEqual(out.at(-1), { type: "function_call_output", call_id: "call_1", output: "Stopped before this ran." });
});

test("a plugin provider keeps its own history", () => {
  const r = { history: [{ role: "user", content: "hi" }, { role: "tool", results: [] }], marks: [] };
  assert.equal(adopt(r, { step() {} }), false);
  adopt(r, makers.anthropic);
  assert.ok(r.history.every(makers.anthropic.own));
});

const keys = {};
const live = (id) => api("GET", `/api/agents/${id}`);
const errors = (d) => d.events.filter((e) => e.type === "error").map((e) => e.text);
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];
const idle = (id, runs) => until(async () => {
  const d = await live(id);
  return d.spend.runs.length >= runs && d.spend.runs.at(-1).end && d;
});

test("keys for three companies get added", async () => {
  keys.anthropic = await api("POST", "/api/keys", { provider: "anthropic", label: "an", secret: "sk-ant-test-switch" });
  keys.openai = await api("POST", "/api/keys", { provider: "openai", label: "oa", secret: fake.oaKey });
  keys.gemini = await api("POST", "/api/keys", { provider: "gemini", label: "gm", secret: fake.gKey });
  assert.ok(keys.anthropic.id && keys.openai.id && keys.gemini.id);
});

test("an agent moved from an anthropic key to an openai key can debate", async () => {
  const a = await api("POST", "/api/agents", { keyId: keys.anthropic.id, name: "Pro", model: "claude-test" });
  const b = await api("POST", "/api/agents", { keyId: keys.openai.id, name: "Con", model: "gpt-6.2-sol" });
  mock.queue.by.Pro = [[{ thinking: "Save it." }, { tool: "write_file", input: { path: "a.txt", content: "alpha" } }], say("Saved.")];
  await api("POST", "/api/chat", { to: "Pro", text: "write a.txt" });
  await idle(a.id, 1);
  await api("PATCH", `/api/agents/${a.id}`, { keyId: keys.openai.id, model: "gpt-6.2-sol" });
  fake.scripts.Pro = [say("Yes, two years is enough.")];
  fake.scripts.Con = [say("No, it isn't.")];
  const { id } = await api("POST", "/api/debates", { question: "Is two years enough?", a: a.id, b: b.id, rounds: 1 });
  const d = await until(async () => {
    const x = (await api("GET", "/api/state")).debates.find((x) => x.id === id);
    return x.status !== "running" && x;
  });
  assert.equal(d.status, "done", d.why);
  assert.deepEqual(d.entries.map((e) => e.text), ["Yes, two years is enough.", "No, it isn't."]);
  assert.deepEqual(errors(await live(a.id)), []);
  const { input } = fake.seen.find((s) => s.body?.instructions?.includes("You are Pro,")).body;
  assert.match(JSON.stringify(input), /write a\.txt/);
  assert.match(JSON.stringify(input), /alpha/);
});

test("an agent that already failed after the switch works again on Retry", async () => {
  const a = await api("POST", "/api/agents", { keyId: keys.openai.id, name: "Stuck", model: "gpt-6.2-sol" });
  const r = agents.get(a.id);
  r.history = [{ role: "user", content: [{ type: "text", text: "hello" }] }, { role: "assistant", content: [{ type: "thinking", thinking: "x", signature: "s" }, { type: "text", text: "Hi." }] }, { role: "user", content: "[debate] The user started a debate." }];
  fake.scripts.Stuck = [say("Back.")];
  await api("POST", `/api/agents/${a.id}/retry`);
  const d = await idle(a.id, 1);
  assert.deepEqual(errors(d), []);
  assert.ok(d.events.some((e) => e.type === "msg" && e.text === "Back."));
  assert.equal(JSON.parse(fs.readFileSync(path.join(r.dir, "history.json"), "utf8"))[0].content, "hello");
});

test("one chat goes from anthropic to gemini to openai and back, and an old message can still be edited", async () => {
  const a = await api("POST", "/api/agents", { keyId: keys.anthropic.id, name: "Mover", model: "claude-test" });
  const work = (n) => [[{ tool: "write_file", input: { path: `${n}.txt`, content: n } }], say(`Wrote ${n}.`)];
  const steps = [["anthropic", "claude-test"], ["gemini", "gemini-3.8-flash"], ["openai", "gpt-6.2-sol"], ["anthropic", "claude-test"]];
  for (const [i, [k, model]] of steps.entries()) {
    await api("PATCH", `/api/agents/${a.id}`, { keyId: keys[k].id, model });
    (k === "anthropic" ? mock.queue.by : fake.scripts).Mover = work(`n${i}`);
    await api("POST", "/api/chat", { to: "Mover", text: `make n${i}` });
    const d = await idle(a.id, i + 1);
    assert.deepEqual(errors(d), [], k);
    assert.ok(d.events.some((e) => e.type === "msg" && e.text === `Wrote n${i}.`), k);
  }
  const sent = JSON.stringify(mock.seen.filter((s) => s.url.startsWith("/v1/messages")).at(-1).body.messages);
  for (const n of ["n0", "n1", "n2", "n3"]) assert.ok(sent.includes(`make ${n}`), n);

  const d = await live(a.id);
  const ev = d.events.find((e) => e.type === "msg" && e.from === "user" && e.text === "make n1");
  mock.queue.by.Mover = [say("Changed.")];
  await api("POST", `/api/agents/${a.id}/rewind`, { n: ev.n, text: "make n9" });
  await until(async () => (await live(a.id)).events.some((e) => e.type === "msg" && e.text === "Changed."));
  const now = JSON.stringify(mock.seen.filter((s) => s.url.startsWith("/v1/messages")).at(-1).body.messages);
  assert.ok(now.includes("make n0") && now.includes("make n9"));
  assert.doesNotMatch(now, /make n[123]/);
});

test("a run cut off by an error carries on from its tool results on gemini", async () => {
  const a = await api("POST", "/api/agents", { keyId: keys.gemini.id, name: "Half", model: "gemini-3.8-flash" });
  const r = agents.get(a.id);
  r.history = [{ role: "user", content: "go" }, { type: "reasoning", id: "rs_9", summary: [] }, { type: "function_call", id: "fc_9", call_id: "c9", name: "list_files", arguments: "{}" }, { type: "function_call_output", call_id: "c9", output: "a.txt" }];
  fake.scripts.Half = [say("One file.")];
  await api("POST", `/api/agents/${a.id}/retry`);
  const d = await idle(a.id, 1);
  assert.deepEqual(errors(d), []);
  assert.ok(d.events.some((e) => e.type === "msg" && e.text === "One file."));
});
