import test from "node:test";
import assert from "node:assert/strict";
import { mockServer } from "./mock.js";
import { anthropic } from "../src/providers/anthropic.js";
import { openai } from "../src/providers/openai.js";
import { gemini } from "../src/providers/gemini.js";

const mock = await mockServer();
test.after(() => mock.server.close());
const tools = [{ name: "read_file", description: "Read", params: { type: "object", properties: {} } }];
const from = (path) => {
  const n = mock.seen.length;
  return () => mock.seen.slice(n).filter((s) => s.url.includes(path)).map((s) => s.body);
};
const pics = [{ type: "image/png", data: "UE5H" }, { type: "application/pdf", name: "a.pdf", data: "UERG" }];

test("a Claude that turns down a setting still answers, and isn't asked for it again", async () => {
  const api = anthropic("sk-ant-x", mock.url);
  const sent = from("/v1/messages");
  const step = (model, more) => {
    const history = [];
    api.addUser(history, "go");
    return api.step({ model, system: "s", history, tools, on: () => {}, ...more });
  };
  mock.queue.anthropic.push({ fail: "This model does not support the effort parameter." }, { fail: "adaptive thinking is not supported on this model" }, [{ text: "Hi" }], [{ text: "Hi" }]);
  assert.equal((await step("claude-old")).stop, "end_turn");
  await step("claude-old");
  assert.deepEqual(sent().map((b) => [!!b.output_config, !!b.thinking]), [[true, true], [false, true], [false, true], [false, true]]);
  assert.deepEqual(sent().at(-1).thinking.type, "enabled");
  mock.queue.anthropic.push({ fail: "max_tokens: too large" });
  await assert.rejects(step("claude-new"), /too large/);
  assert.equal(sent().length, 5);
});

test("a second message before the answer joins the first, with its pictures", async () => {
  const api = anthropic("sk-ant-x", mock.url);
  const history = [{ role: "user", content: "one" }];
  api.addUser(history, "two", pics);
  assert.deepEqual(history, [{ role: "user", content: [{ type: "text", text: "one" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "UE5H" } }, { type: "document", source: { type: "base64", media_type: "application/pdf", data: "UERG" } }, { type: "text", text: "two" }] }]);
  const oa = [];
  openai("sk-x", mock.url).addUser(oa, "two", pics);
  assert.deepEqual(oa[0].content, [{ type: "input_text", text: "two" }, { type: "input_image", image_url: "data:image/png;base64,UE5H" }, { type: "input_file", filename: "a.pdf", file_data: "data:application/pdf;base64,UERG" }]);
  const g = [];
  gemini("g", mock.url).addUser(g, "one");
  gemini("g", mock.url).addUser(g, "two", pics);
  assert.deepEqual(g, [{ role: "user", parts: [{ text: "one" }, { inlineData: { mimeType: "image/png", data: "UE5H" } }, { inlineData: { mimeType: "application/pdf", data: "UERG" } }, { text: "two" }] }]);
});

test("an OpenAI model gets the lowest thinking it takes, and a failed run says why", async () => {
  const api = openai("sk-x", `${mock.url}/oa`);
  const sent = from("/oa");
  const ok = (more) => [{ type: "response.completed", response: { status: "completed", output: [], usage: {}, ...more } }];
  const step = (think) => api.step({ model: "gpt-odd", system: "s", history: [], tools, on: () => {}, think });
  const no = (level) => ({ fail: `Unsupported value: '${level}' is not supported with the 'gpt-odd' model.` });
  mock.queue.openai.push(no("none"), no("minimal"), ok(), ok(), no("high"), ok());
  await step("off");
  await step("off");
  await step("high");
  assert.deepEqual(sent().map((b) => b.reasoning.effort), ["none", "minimal", "low", "low", "high", undefined]);
  mock.queue.openai.push([{ type: "response.failed", response: { error: { code: "server_error", message: "It broke" } } }], [{ type: "error", message: "Busy" }], [{ type: "response.created" }]);
  await assert.rejects(step("low"), (e) => e.message === "It broke" && e.code === "server_error");
  await assert.rejects(step("low"), /^Error: Busy$/);
  await assert.rejects(step("low"), /ended early/);
  mock.queue.openai.push([{ type: "response.incomplete", response: { status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [{ type: "function_call", call_id: "c", name: "read_file", arguments: '{"path": "a' }] } }]);
  const cut = await step("low");
  assert.deepEqual([cut.stop, cut.calls], ["length", [{ id: "c", name: "read_file", input: null }]]);
});

test("a Gemini that can't think still answers, and each signed thought goes back as it came", async () => {
  const api = gemini("g-x", mock.url);
  const sent = from("gemini-3-old");
  const bit = (parts, more) => ({ candidates: [{ content: { role: "model", parts }, ...more }] });
  mock.queue.fail.gemini = (body) => body.generationConfig?.thinkingConfig && { status: 400, message: "Thinking is not enabled for this model" };
  mock.queue.gemini.push([bit([{ text: "Hi" }], { finishReason: "MAX_TOKENS" })]);
  const history = [];
  api.addUser(history, "go");
  const r = await api.step({ model: "gemini-3-old", system: "s", history, tools, on: () => {} });
  assert.equal(r.stop, "length");
  assert.deepEqual(sent().map((b) => !!b.generationConfig?.thinkingConfig), [true, false]);
  mock.queue.fail.gemini = null;
  mock.queue.gemini.push([bit([{ text: "a", thought: true }]), bit([{ text: "b", thought: true, thoughtSignature: "c2ln" }]), bit([{ text: "c", thought: true }]), bit([{ text: "", thoughtSignature: "ZW5k" }]), bit([{ functionCall: { name: "read_file" } }, { functionCall: { name: "read_file", args: { path: "x" } } }], { finishReason: "STOP" })]);
  const out = await api.step({ model: "gemini-3-new", system: "s", history, tools, on: () => {} });
  assert.deepEqual(history.at(-1).parts.filter((p) => p.thought).map((p) => [p.text, p.thoughtSignature]), [["a", undefined], ["b", "c2ln"], ["c", undefined]]);
  assert.ok(history.at(-1).parts.some((p) => p.thoughtSignature === "ZW5k"));
  assert.deepEqual(out.calls.map((c) => c.input), [{}, { path: "x" }]);
  assert.notEqual(out.calls[0].id, out.calls[1].id);
});
