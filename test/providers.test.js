import test from "node:test";
import assert from "node:assert/strict";
import { mockServer } from "./mock.js";
import { openai } from "../src/providers/openai.js";
import { gemini } from "../src/providers/gemini.js";
import { ollama, setCap, cut } from "../src/providers/ollama.js";
import { tools } from "../src/tools.js";
import { explain } from "../src/errors.js";

const mock = await mockServer();
test.after(() => mock.server.close());

test("openai reasoning, tool calls and fallback without reasoning", async () => {
  const done = {
    type: "response.completed",
    response: {
      id: "resp_1",
      status: "completed",
      output: [
        { type: "reasoning", id: "rs_1", summary: [{ type: "summary_text", text: "plan" }] },
        { type: "function_call", id: "fc_1", call_id: "call_1", name: "write_file", arguments: '{"path":"a.txt","content":"x"}', status: "completed" },
      ],
      usage: { input_tokens: 7, output_tokens: 3 },
    },
  };
  mock.queue.openai.push(
    { fail: "Unsupported parameter: 'reasoning.summary' is not supported with this model." },
    [{ type: "response.output_item.added", item: {} }, { type: "response.output_text.delta", delta: "Hi " }, done],
    [{ type: "response.reasoning_summary_part.added" }, { type: "response.reasoning_summary_text.delta", delta: "plan" }, done],
  );
  const api = openai("sk-test", mock.url + "/oa");
  const seen = [];
  const history = [];
  api.addUser(history, "go");
  const r1 = await api.step({ model: "old", system: "sys", history, tools, on: (k, t) => seen.push([k, t]) });
  assert.deepEqual(r1.calls, [{ id: "call_1", name: "write_file", input: { path: "a.txt", content: "x" } }]);
  assert.ok(seen.some(([k, t]) => k === "text" && t === "Hi "));
  api.addResults(history, [{ id: "call_1", name: "write_file", output: "ok" }]);
  await api.step({ model: "new", system: "sys", history, tools, on: (k, t) => seen.push([k, t]) });
  assert.ok(seen.some(([k, t]) => k === "thinking" && t === "plan"));
  const bodies = mock.seen.filter((s) => s.url.startsWith("/oa")).map((s) => s.body);
  assert.ok(bodies[0].reasoning && !bodies[1].reasoning && bodies[2].reasoning);
  assert.equal(bodies[2].input.at(-1).type, "function_call_output");
  assert.equal(r1.usage.input, 7);
});

test("gemini thoughts, function calls and signatures", async () => {
  mock.queue.gemini.push([
    { candidates: [{ content: { role: "model", parts: [{ text: "Let me ", thought: true }] } }] },
    { candidates: [{ content: { role: "model", parts: [{ text: "think.", thought: true }] } }] },
    { candidates: [{ content: { role: "model", parts: [{ text: "Reading." }] } }] },
    { candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "read_file", args: { path: "a.txt" } }, thoughtSignature: "c2ln" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 4, thoughtsTokenCount: 2 } },
  ]);
  const api = gemini("g-test", mock.url);
  const seen = [];
  const history = [];
  api.addUser(history, "go");
  const r = await api.step({ model: "gm", system: "sys", history, tools, on: (k, t) => t && seen.push([k, t]) });
  assert.deepEqual(seen, [["thinking", "Let me "], ["thinking", "think."], ["text", "Reading."]]);
  assert.equal(r.calls[0].name, "read_file");
  assert.deepEqual(r.calls[0].input, { path: "a.txt" });
  assert.equal(history[1].parts[0].text, "Let me think.");
  assert.equal(history[1].parts.at(-1).thoughtSignature, "c2ln");
  assert.equal(r.usage.output, 6);
  api.addResults(history, [{ id: r.calls[0].id, name: "read_file", output: "x" }]);
  assert.equal(history.at(-1).parts[0].functionResponse.response.output, "x");
  const call = mock.seen.find((s) => s.url.includes(":streamGenerateContent"));
  assert.ok(call.body.generationConfig?.thinkingConfig?.includeThoughts || call.body.thinkingConfig || JSON.stringify(call.body).includes("includeThoughts"));
});

test("the short step-in check works on openai and gemini", async () => {
  const bodies = () => mock.seen.filter((s) => !s.body?.stream && /responses|generateContent/.test(s.url)).map((s) => s.body);
  mock.queue.check = () => "YES";
  const oa = openai("sk-test", mock.url + "/oa");
  assert.deepEqual(await oa.ask({ model: "gpt-x", system: "sys", text: "step in?" }), { text: "YES", usage: { input: 20, cached: 0, written: 0, output: 1 } });
  assert.deepEqual(bodies().at(-1).reasoning, { effort: "minimal" });
  mock.queue.noReasoning = true;
  assert.equal((await oa.ask({ model: "gpt-old", system: "sys", text: "step in?" })).text, "YES");
  assert.equal(bodies().at(-1).reasoning, undefined);

  const gm = gemini("g-test", mock.url);
  mock.queue.check = () => "NO";
  assert.equal((await gm.ask({ model: "gemini-2.5-flash", system: "sys", text: "step in?" })).text, "NO");
  assert.equal(bodies().at(-1).generationConfig.thinkingConfig.thinkingBudget, 0);
  mock.queue.mustThink = true;
  assert.equal((await gm.ask({ model: "gemini-2.5-pro", system: "sys", text: "step in?" })).text, "NO");
  assert.equal(bodies().at(-1).generationConfig.thinkingConfig.thinkingBudget, 128);
});

test("an agent's local model gets the router model unloaded instead of a small window", async () => {
  Object.assign(mock.queue, { tags: ["qwen3:8b", "granite4:3b"], sizes: { "qwen3:8b": 5.2e9, "granite4:3b": 2.1e9 }, check: () => "{}" });
  setCap(10);
  const p = ollama("", mock.url);
  await p.ask({ model: "granite4:3b", system: "route", text: "who?" });
  mock.queue.ps = [{ name: "granite4:3b", size: 3.2e9 }];
  mock.queue.ollama.push([{ text: "hi" }]);
  const history = [];
  p.addUser(history, "hi");
  await p.step({ model: "qwen3:8b", system: "sys", history, tools: [], on: () => {} });
  assert.equal(mock.seen.filter((x) => x.url === "/api/chat").at(-1).body.options.num_ctx, 8192);
  assert.ok(mock.seen.some((x) => x.url === "/api/generate" && x.body.model === "granite4:3b" && x.body.keep_alive === 0));
  assert.deepEqual(mock.queue.ps, []);
});

test("an idle model from before goes first so the router stays loaded next to an 8b", async () => {
  Object.assign(mock.queue, { tags: ["qwen3:8b", "granite4:3b", "tiny:1b"], sizes: { "qwen3:8b": 5.2e9, "granite4:3b": 2.1e9, "tiny:1b": 1e9 }, check: () => "{}" });
  setCap(12);
  const p = ollama("", mock.url);
  await p.ask({ model: "granite4:3b", system: "route", text: "who?" });
  mock.queue.ps = [{ name: "granite4:3b", size: 3.2e9 }, { name: "tiny:1b", size: 1e9 }];
  mock.queue.ollama.push([{ text: "hi" }]);
  const history = [];
  p.addUser(history, "hi");
  await p.step({ model: "qwen3:8b", system: "sys", history, tools: [], on: () => {} });
  assert.equal(mock.seen.filter((x) => x.url === "/api/chat").at(-1).body.options.num_ctx, 8192);
  assert.deepEqual(mock.queue.ps.map((m) => m.name), ["granite4:3b"]);
});

test("the router unloads an agent's idle model instead of hitting the memory cap", async () => {
  Object.assign(mock.queue, { tags: ["qwen3:8b", "granite4:3b"], sizes: { "qwen3:8b": 5.2e9, "granite4:3b": 2.1e9 }, check: () => "{}" });
  setCap(10);
  const p = ollama("", mock.url);
  mock.queue.ps = [{ name: "qwen3:8b", size: 7.8e9 }];
  assert.equal((await p.ask({ model: "granite4:3b", system: "route", text: "who?" })).text, "{}");
  assert.deepEqual(mock.queue.ps, []);
});

test("the router never unloads the model an agent is using right now", async () => {
  Object.assign(mock.queue, { tags: ["qwen3:8b", "granite4:3b"], sizes: { "qwen3:8b": 5.2e9, "granite4:3b": 2.1e9 }, check: () => "{}", ps: [], live: 0 });
  setCap(10);
  const p = ollama("", mock.url);
  mock.queue.ollama.push([{ slow: 200 }, { text: "busy" }]);
  const history = [];
  p.addUser(history, "go");
  const turn = p.step({ model: "qwen3:8b", system: "sys", history, tools: [], on: () => {} });
  while (!mock.queue.live) await new Promise((r) => setTimeout(r, 5));
  mock.queue.ps = [{ name: "qwen3:8b", size: 7.8e9 }];
  await assert.rejects(p.ask({ model: "granite4:3b", system: "route", text: "who?" }), /memory cap with qwen3:8b loaded/);
  assert.deepEqual(mock.queue.ps.map((m) => m.name), ["qwen3:8b"]);
  await turn;
  assert.equal(history.at(-1).content, "busy");
});

test("several agents on one local model take turns instead of piling up in ollama", async () => {
  Object.assign(mock.queue, { tags: ["qwen3:8b", "tiny:1b"], sizes: {}, ps: [], most: 0, live: 0 });
  setCap(10);
  const p = ollama("", mock.url);
  mock.queue.ollama.push(...[0, 1, 2, 3].map((i) => [{ slow: 80 }, { text: `reply ${i}` }]));
  const said = await Promise.all(
    [0, 1, 2, 3].map(async () => {
      const history = [];
      p.addUser(history, "go");
      await p.step({ model: "qwen3:8b", system: "sys", history, tools: [], on: () => {} });
      return history.at(-1).content;
    }),
  );
  assert.equal(mock.queue.most, 1);
  assert.deepEqual(said.sort(), ["reply 0", "reply 1", "reply 2", "reply 3"]);
});

test("a stopped agent leaves the local queue without waiting its turn", async () => {
  Object.assign(mock.queue, { tags: ["qwen3:8b"], sizes: {}, ps: [] });
  const p = ollama("", mock.url);
  mock.queue.ollama.push([{ slow: 300 }, { text: "first" }], [{ text: "third" }]);
  const run = (signal) => {
    const history = [];
    p.addUser(history, "go");
    return p.step({ model: "qwen3:8b", system: "sys", history, tools: [], on: () => {}, signal }).then(() => history.at(-1).content);
  };
  const first = run();
  const stop = new AbortController();
  const second = run(stop.signal);
  const third = run();
  await new Promise((r) => setTimeout(r, 50));
  stop.abort();
  await assert.rejects(second, { name: "AbortError" });
  assert.equal(await first, "first");
  assert.equal(await third, "third");
});

test("a local model that sends nothing for too long reads as a timeout and not as ollama being down", async () => {
  Object.assign(mock.queue, { tags: ["qwen3:8b"], sizes: {}, ps: [] });
  const slot = Symbol.for("undici.globalDispatcher.1");
  await fetch(mock.url + "/api/version");
  const was = globalThis[slot];
  globalThis[slot] = new was.constructor({ headersTimeout: 300, bodyTimeout: 300 });
  try {
    const p = ollama("", mock.url);
    mock.queue.ollama.push([{ hold: true }], [{ hold: true }], [{ hold: true }]);
    const history = [];
    p.addUser(history, "go");
    const err = await p.step({ model: "qwen3:8b", system: "sys", history, tools: [], on: () => {} }).catch((e) => e);
    assert.equal(err.code, "timeout");
    const why = explain(err, { provider: "ollama", url: mock.url }, "qwen3:8b");
    assert.equal(why.line, "qwen3:8b sent nothing for 15 minutes, so mun stopped waiting.");
    assert.doesNotMatch(why.line, /isn't running/);

    mock.queue.ollama.push([{ hold: true }], [{ hold: true }], [{ text: "Read it all." }]);
    const res = await p.step({ model: "qwen3:8b", system: "sys", history, tools: [], on: () => {} });
    assert.equal(history.at(-1).content, "Read it all.");
    assert.equal(res.calls.length, 0);
  } finally {
    globalThis[slot] = was;
  }
});

test("a local reply that breaks off while ollama is still up says it stopped and not that ollama is down", async () => {
  Object.assign(mock.queue, { tags: ["qwen3:8b"], sizes: {}, ps: [] });
  const p = ollama("", mock.url);
  mock.queue.ollama.push([{ text: "half a rep" }, { wait: true }]);
  const history = [];
  p.addUser(history, "go");
  const going = p.step({ model: "qwen3:8b", system: "sys", history, tools: [], on: () => {} }).catch((e) => e);
  await new Promise((r) => setTimeout(r, 100));
  mock.server.closeAllConnections();
  const err = await going;
  assert.equal(err.code, "dropped");
  assert.equal(explain(err, { provider: "ollama", url: mock.url }, "qwen3:8b").line, "Ollama stopped partway through qwen3:8b's reply.");
});

test("mun's own stop words are cut from the answer and held back while they could still be one", () => {
  assert.deepEqual(cut("Done.\n[chat] user to you: ok"), { text: "Done.", done: true, safe: 5 });
  assert.deepEqual(cut("Done.\n[ch"), { text: "Done.\n[ch", done: false, safe: 5 });
  assert.deepEqual(cut("a [chat] b"), { text: "a [chat] b", done: false, safe: 10 });
});

test("a local model whose thinking fills the window tries again with a bigger one", async () => {
  mock.queue.tags.push("qwen3:full");
  const p = ollama("", mock.url);
  mock.queue.ollama.push([{ thinking: "long thinking" }, { full: true }], [{ thinking: "short" }, { text: "Done." }]);
  const history = [];
  p.addUser(history, "hi");
  const res = await p.step({ model: "qwen3:full", system: "sys", history, tools: [], on: () => {} });
  const sent = mock.seen.filter((x) => x.url === "/api/chat" && x.body.model === "qwen3:full").map((x) => x.body);
  assert.deepEqual(sent.map((b) => b.options.num_ctx), [8192, 16384]);
  assert.ok(sent.every((b) => b.shift === false && b.think === true && !b.options.stop.includes("\n[chat]")));
  assert.equal(history[1].content, "Done.");
  assert.equal(res.full, false);
  assert.deepEqual(history.map((m) => m.role), ["user", "assistant"]);
});

test("a local model whose window can't grow tries again without thinking, then says the window was full", async () => {
  mock.queue.tags.push("qwen3:tiny");
  mock.queue.window = { "qwen3:tiny": 8192 };
  const p = ollama("", mock.url);
  mock.queue.ollama.push([{ thinking: "long" }, { full: true }], [{ full: true }]);
  const history = [];
  p.addUser(history, "hi");
  const res = await p.step({ model: "qwen3:tiny", system: "sys", history, tools: [], on: () => {} });
  const sent = mock.seen.filter((x) => x.url === "/api/chat" && x.body.model === "qwen3:tiny").map((x) => x.body);
  assert.deepEqual(sent.map((b) => [b.options.num_ctx, b.think]), [[8192, true], [8192, false]]);
  assert.equal(res.full, true);
  assert.equal(history.length, 2);
});

test("the free test model fills every required field of the tool it picks", async () => {
  const { test: free } = await import("../src/providers/test.js");
  const api = free();
  const asks = ["run a command", "read https://example.com", "click my screen", "write a file", "delete it", "read the notes", "list my folder", "check tasks", "hi"];
  for (const text of asks) {
    const history = [];
    api.addUser(history, `[chat] user to you: ${text}`);
    const { calls } = await api.step({ system: "", history, on: () => {} });
    const tool = tools.find((t) => t.name === calls[0].name);
    for (const k of tool.params.required || []) assert.ok(k in calls[0].input, `${text}: ${tool.name} has no ${k}`);
  }
});

test("a local reply that ends before ollama says it's done isn't taken as whole", async () => {
  const p = ollama("", mock.url);
  const args = (history) => ({ model: "qwen3:8b", system: "s", history, tools: [], on: () => {} });
  const history = [];
  p.addUser(history, "count to ten");
  mock.queue.fail.ollama = (body) => body.stream && { junk: '{"message":{"role":"assistant","content":"1, 2, 3"},"done":false}\n', type: "application/x-ndjson" };
  const err = await p.step(args(history)).catch((e) => e);
  mock.queue.fail.ollama = null;
  assert.match(explain(err, { provider: "ollama", url: mock.url }, "qwen3:8b").line, /stopped partway through/);
  assert.equal(history.length, 1);
});

test("a photo doesn't make a local model load with a bigger window", async () => {
  Object.assign(mock.queue, { tags: ["gemma3:4b"], sizes: { "gemma3:4b": 3.3e9 }, ps: [] });
  setCap(16);
  const p = ollama("", mock.url);
  mock.queue.ollama.push([{ text: "a cat" }]);
  const history = [];
  p.addUser(history, "what is it?", [{ type: "image/png", data: "A".repeat(4e5) }]);
  await p.step({ model: "gemma3:4b", system: "sys", history, tools: [], on: () => {} });
  assert.equal(mock.seen.filter((x) => x.url === "/api/chat").at(-1).body.options.num_ctx, 8192);
});
