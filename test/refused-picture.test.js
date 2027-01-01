import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-refused-"));
const why = "image dimensions exceed max allowed size: 8000 pixels";
const good = "aGVsbG8gZ29vZA==";
const bad = "aGVsbG8gYmFk";
const locked = "bG9ja2VkIHBkZg==";
const pdfs = { anthropic: "The PDF specified is password protected.", openai: "The file could not be processed: the document is encrypted.", gemini: "The document has no pages." };
const seen = [];
const sse = (list) => list.map((e) => `${e.type ? `event: ${e.type}\n` : ""}data: ${JSON.stringify(e)}\n\n`).join("");
const replies = {
  anthropic: sse([{ type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }, { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "fine" } }, { type: "content_block_stop", index: 0 }, { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } }, { type: "message_stop" }]),
  openai: sse([{ type: "response.completed", response: { status: "completed", output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "fine", annotations: [] }] }], usage: {} } }]),
  gemini: sse([{ candidates: [{ content: { role: "model", parts: [{ text: "fine" }] }, finishReason: "STOP" }] }]),
  custom: sse([{ choices: [{ delta: { content: "fine" }, finish_reason: "stop" }] }]),
  ollama: JSON.stringify({ message: { role: "assistant", content: "fine" }, done: true, done_reason: "stop" }) + "\n",
};

// turns down the bad picture, and says where it is the way each company does
const server = http.createServer((q, r) => {
  let raw = "";
  q.on("data", (d) => (raw += d));
  q.on("end", () => {
    const json = (code, x) => r.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(x));
    const who = q.url.split("/")[1];
    if (q.url.endsWith("/api/show")) return json(200, { capabilities: ["completion", "vision", "tools"] });
    if (/\/api\/(ps|tags)$/.test(q.url)) return json(200, { models: [] });
    if (q.method === "GET") return json(200, { data: [] });
    seen.push(raw);
    const all = raw.includes(locked) && pdfs[who];
    if (all) return json(400, { type: "error", error: { type: "invalid_request_error", message: who === "anthropic" ? `messages.2.content.0.pdf.source.base64.data: ${all}` : all, code: 400 } });
    if (!raw.includes(bad)) return r.writeHead(200, { "content-type": who === "ollama" ? "application/x-ndjson" : "text/event-stream" }).end(replies[who]);
    const at = who === "anthropic" && JSON.parse(raw).messages.findIndex((m) => JSON.stringify(m).includes(bad));
    const message = who === "anthropic" ? `messages.${at}.content.0.image.source.base64.data: At least one of the ${why}` : who === "ollama" ? "Failed to load image or audio file" : `The ${why}`;
    json(who === "ollama" ? 500 : 400, who === "ollama" ? { error: message } : { type: "error", error: { type: "invalid_request_error", message, code: 400 } });
  });
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const url = `http://127.0.0.1:${server.address().port}`;
const { anthropic } = await import("../src/providers/anthropic.js");
const { openai } = await import("../src/providers/openai.js");
const { gemini } = await import("../src/providers/gemini.js");
const { chat } = await import("../src/providers/chat.js");
const { ollama } = await import("../src/providers/ollama.js");
const { refused } = await import("../src/providers/blind.js");
const makers = { anthropic: anthropic("k", `${url}/anthropic`), openai: openai("k", `${url}/openai`), gemini: gemini("k", `${url}/gemini`), custom: chat("custom", "", `${url}/custom`), ollama: ollama("", `${url}/ollama`) };

test.after(() => {
  server.closeAllConnections();
  server.close();
});

const pic = (data) => [{ type: "image/png", name: "a.png", data }];

for (const [who, api] of Object.entries(makers)) test(`one picture ${who} turns down doesn't end the chat`, async () => {
  const history = [];
  const step = () => api.step({ model: "m", system: "s", history, tools: [], signal: new AbortController().signal, on() {} });
  api.addUser(history, "first", pic(good));
  api.addReply(history, "nice", []);
  api.addUser(history, "second", pic(bad));
  seen.length = 0;
  await step();
  const s = JSON.stringify(history);
  assert.ok(!s.includes(bad), s);
  assert.ok(s.includes(good), "the other picture stays");
  assert.match(s, /\[mun\] A picture was here, and the service turned it down/);
  assert.match(s, who === "ollama" ? /Failed to load image/ : /8000 pixels/);
  assert.ok(s.includes("second") && s.includes("fine"));
  assert.ok(history.every(api.own), s);
  const before = seen.length;
  api.addUser(history, "third");
  await step();
  assert.equal(seen.length, before + 1, "and it isn't sent again");
});

for (const who of Object.keys(pdfs)) test(`a locked PDF ${who} turns down doesn't end the chat`, async () => {
  const api = makers[who];
  const history = [];
  const step = () => api.step({ model: "m", system: "s", history, tools: [], on() {} });
  api.addUser(history, "first", pic(good));
  api.addReply(history, "nice", []);
  api.addUser(history, "second", [{ type: "application/pdf", name: "bank.pdf", data: locked }]);
  await step();
  const s = JSON.stringify(history);
  assert.ok(!s.includes(locked) && s.includes(good), s);
  assert.match(s, /\[mun\] A PDF was here, and the service turned it down/);
  assert.ok(s.includes(pdfs[who]) && s.includes("fine"));
  assert.ok(history.every(api.own), s);
});

test("an older picture Claude turns down goes, and the newer one stays", async () => {
  const history = [];
  makers.anthropic.addUser(history, "first", pic(bad));
  makers.anthropic.addReply(history, "nice", []);
  makers.anthropic.addUser(history, "second", pic(good));
  await makers.anthropic.step({ model: "m", system: "s", history, tools: [], on() {} });
  const s = JSON.stringify(history);
  assert.ok(!s.includes(bad) && s.includes(good), s);
});

test("with too many pictures the oldest goes, not the one just sent", () => {
  const history = [];
  makers.openai.addUser(history, "first", pic(good));
  makers.openai.addUser(history, "second", pic(bad));
  assert.ok(refused(new Error("400 Too many images in request. A maximum of 100 images is allowed."), history));
  const s = JSON.stringify(history);
  assert.ok(s.includes(bad) && !s.includes(good), s);
});
