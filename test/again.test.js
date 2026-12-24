import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-again-"));
const mock = await mockServer();
Object.assign(process.env, { MUN_HOME: home, MUN_RETRY_SECONDS: "0.05,0.05,30", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: mock.url, MUN_OPENAI_URL: mock.url + "/oa", MUN_GEMINI_URL: mock.url });
const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
const { chat } = await import("../src/providers/chat.js");
const { explain } = await import("../src/errors.js");
const server = await start({ port: 0 });

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("timed out");
}

test.after(() => {
  server.closeAllConnections();
  server.close();
  mock.server.closeAllConnections();
  mock.server.close();
});

const keys = {};
for (const provider of ["anthropic", "openai", "gemini"]) keys[provider] = await api("POST", "/api/keys", { provider, secret: `${{ anthropic: "sk-ant", openai: "sk", gemini: "g" }[provider]}-test-123456` });
keys.ollama = await api("POST", "/api/keys", { provider: "ollama", url: mock.url });
const other = await api("POST", "/api/keys", { provider: "anthropic", label: "two", secret: "sk-ant-second-key-2" });
const models = { anthropic: "claude-test", openai: "gpt-test", gemini: "gemini-test", ollama: "qwen3:8b" };
const make = async (name, provider = "anthropic") => agents.get((await api("POST", "/api/agents", { keyId: keys[provider].id, name, model: models[provider], full: true })).id);
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];
const tell = (r, text) => api("POST", "/api/chat", { to: r.data.name, text });
const heard = (r, text) => r.events.filter((e) => e.type === "msg" && e.dir === "out" && e.text === text).length;
const notes = (r) => r.events.filter((e) => e.type === "note").map((e) => e.text);
const calls = (name) => mock.seen.filter((s) => JSON.stringify(s.body || "").includes(`You are ${name},`)).length;
const about = (name) => (body) => JSON.stringify(body).includes(`You are ${name},`);

function drop(name, times, first = 0) {
  let n = 0;
  mock.queue.fail.anthropic = (body) => about(name)(body) && ++n > first && n <= first + times && { cut: true };
}

test("a dropped connection is tried again and a tool that already ran doesn't run twice", async () => {
  const r = await make("Ada");
  drop("Ada", 2, 1);
  mock.queue.by.Ada = [[{ tool: "run_command", input: { command: "echo one >> log.txt", reason: "x" } }], say("All done.")];
  await tell(r, "go");
  await until(() => heard(r, "All done.") && !r.running);
  assert.equal(fs.readFileSync(path.join(r.data.folder, "log.txt"), "utf8").trim(), "one");
  assert.equal(calls("Ada"), 4);
  assert.deepEqual(notes(r), ["The connection dropped. Trying again in 0.05 seconds, 1 of 3.", "The connection dropped. Trying again in 0.05 seconds, 2 of 3."]);
  assert.equal(r.events.filter((e) => e.type === "error").length, 0);
  assert.equal(r.history.filter((m) => m.role === "assistant").length, 2);
  assert.equal(r.status, "idle");
});

test("Stop ends the tries", async () => {
  const r = await make("Bo");
  drop("Bo", 99);
  await tell(r, "go");
  await until(() => notes(r).length === 3);
  assert.equal(calls("Bo"), 3);
  await api("POST", `/api/agents/${r.data.id}/stop`);
  await until(() => !r.running, 1000);
  assert.equal(r.status, "idle");
  assert.equal(calls("Bo"), 3);
  assert.equal(notes(r).at(-1), "Stopped.");
});

test("a new message during the wait goes out at once with the first one", async () => {
  const r = await make("Cy");
  drop("Cy", 3);
  mock.queue.by.Cy = [say("Got both.")];
  await tell(r, "first thing");
  await until(() => notes(r).length === 3);
  await tell(r, "second thing");
  await until(() => heard(r, "Got both.") && !r.running, 2000);
  const last = JSON.stringify(mock.seen.filter((s) => JSON.stringify(s.body || "").includes("You are Cy,")).at(-1).body.messages);
  assert.ok(last.includes("first thing") && last.includes("second thing"));
});

test("a new key during the wait is used at once", async () => {
  const r = await make("Di");
  drop("Di", 3);
  mock.queue.by.Di = [say("New key works.")];
  await tell(r, "go");
  await until(() => notes(r).length === 3);
  await api("PATCH", `/api/agents/${r.data.id}`, { keyId: other.id });
  await until(() => heard(r, "New key works.") && !r.running, 2000);
  assert.match(JSON.stringify(mock.seen.filter((s) => JSON.stringify(s.body || "").includes("You are Di,")).at(-1).headers), /sk-ant-second-key-2/);
});

test("it gives up after three more tries and Retry still works", async () => {
  const r = await make("Ed");
  drop("Ed", 99);
  await tell(r, "go");
  await until(() => notes(r).length === 3);
  r.nudge();
  await until(() => r.status === "error");
  assert.equal(calls("Ed"), 4);
  const e = r.events.at(-1);
  assert.equal(e.text, "Anthropic stopped partway through claude-test's reply.");
  assert.equal(e.fix, "mun tried 3 more times. The connection dropped. Send the message again.");
  mock.queue.fail.anthropic = null;
  mock.queue.by.Ed = [say("Back.")];
  await api("POST", `/api/agents/${r.data.id}/retry`);
  await until(() => heard(r, "Back.") && !r.running);
});

test("a bad key isn't tried again", async () => {
  const r = await make("Flo");
  mock.queue.fail.anthropic = { status: 401, message: "invalid x-api-key" };
  await tell(r, "go");
  await until(() => r.status === "error");
  mock.queue.fail.anthropic = null;
  assert.deepEqual([calls("Flo"), notes(r).length], [1, 0]);
});

const sse = (list) => list.map((e) => `${e.type ? `event: ${e.type}\n` : ""}data: ${JSON.stringify(e)}\n\n`).join("");
const input = { to: "user", text: "Whole answer." };
const whole = {
  anthropic: sse([
    { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-test", content: [], stop_reason: null, usage: { input_tokens: 100, output_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t1", name: "send_message", input: {} } },
    { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 20 } },
    { type: "message_stop" },
  ]),
  openai: sse([{ type: "response.completed", response: { id: "r", status: "completed", output: [{ type: "function_call", id: "fc", call_id: "c1", name: "send_message", arguments: JSON.stringify(input), status: "completed" }], usage: { input_tokens: 100, output_tokens: 20 } } }]),
  gemini: sse([{ candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "send_message", args: input } }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 } }]),
  ollama: JSON.stringify({ message: { role: "assistant", content: "", tool_calls: [{ function: { name: "send_message", arguments: input } }] }, done: false }) + "\n" + JSON.stringify({ message: { role: "assistant", content: "" }, done: true, done_reason: "stop", prompt_eval_count: 100, eval_count: 20 }) + "\n",
};

for (const [provider, cut] of Object.entries(whole)) test(`${provider}: an answer that was whole before the drop isn't asked for or paid for twice`, async () => {
  const r = await make(`Whole${provider}`, provider);
  mock.queue.fail[provider] = { cut };
  await tell(r, "go");
  await until(() => !r.running && r.status !== "working");
  mock.queue.fail[provider] = null;
  assert.equal(heard(r, "Whole answer."), 1);
  assert.equal(calls(`Whole${provider}`), 1);
  assert.deepEqual(notes(r), []);
  assert.deepEqual([r.spend.total.input, r.spend.total.output], [100, 20]);
});

test("chat completions: an answer that was whole before the drop is kept and a half one isn't", async () => {
  const part = (delta, finish_reason = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
  let body = "";
  const web = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" }).write(body);
    setTimeout(() => res.destroy(), 20);
  });
  await new Promise((go) => web.listen(0, "127.0.0.1", go));
  const c = chat("custom", "", `http://127.0.0.1:${web.address().port}/v1`);
  const step = (history) => c.step({ model: "m", system: "sys", history, tools: [], on: () => {} });
  const history = [];
  c.addUser(history, "go");
  body = part({ content: "Whole." }) + part({}, "stop");
  await step(history);
  assert.equal(history.at(-1).content, "Whole.");
  body = part({ content: "Hal" });
  const err = await step([...history]).catch((e) => e);
  assert.equal(explain(err, { provider: "custom", label: "Box" }, "m").lost, true);
  web.close();
});
