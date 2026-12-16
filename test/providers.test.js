import test from "node:test";
import assert from "node:assert/strict";
import { mockServer } from "./mock.js";
import { openai } from "../src/providers/openai.js";
import { gemini } from "../src/providers/gemini.js";
import { ollama, setCap } from "../src/providers/ollama.js";
import { tools } from "../src/tools.js";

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
  assert.deepEqual(await oa.ask({ model: "gpt-x", system: "sys", text: "step in?" }), { text: "YES", usage: { input: 20, output: 1 } });
  assert.deepEqual(bodies().at(-1).reasoning, { effort: "minimal" });
  mock.queue.noReasoning = true;
  assert.equal((await oa.ask({ model: "gpt-old", system: "sys", text: "step in?" })).text, "YES");
  assert.equal(bodies().at(-1).reasoning, undefined);

  const gm = gemini("g-test", mock.url);
  mock.queue.check = () => "NO";
  assert.equal((await gm.ask({ model: "flash", system: "sys", text: "step in?" })).text, "NO");
  assert.equal(bodies().at(-1).generationConfig.thinkingConfig.thinkingBudget, 0);
  mock.queue.mustThink = true;
  assert.equal((await gm.ask({ model: "pro", system: "sys", text: "step in?" })).text, "NO");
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
