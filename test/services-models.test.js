import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { anthropic } from "../src/providers/anthropic.js";
import { openai } from "../src/providers/openai.js";
import { gemini } from "../src/providers/gemini.js";
import { explain } from "../src/errors.js";

const seen = [];
let next = [];
const server = http.createServer(async (req, res) => {
  let text = "";
  for await (const d of req) text += d;
  seen.push({ method: req.method, url: req.url, headers: req.headers, body: text && JSON.parse(text) });
  const a = next.shift();
  if (typeof a === "string") return res.writeHead(200, { "content-type": "text/event-stream" }).end(a);
  res.writeHead(a.status || 200, { "content-type": "application/json", "x-should-retry": "false", ...a.headers }).end(JSON.stringify(a.body));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}`;
test.after(() => server.close());

const on = () => {};
const sse = (list) => list.map((d) => `event: ${d.type}\ndata: ${JSON.stringify(d)}\n\n`).join("");
const reply = (...a) => {
  seen.length = 0;
  next = a;
};
const user = (api, text = "hi") => {
  const h = [];
  api.addUser(h, text);
  return h;
};
const err = (p) => p.then(() => assert.fail("it should have failed"), (e) => e);

// anthropic
const claude = anthropic("made-up", url);
const start = { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-6", content: [], stop_reason: null, usage: { input_tokens: 9, output_tokens: 0 } } };

test("a refusal in the middle of claude's answer is said and not kept", async () => {
  reply(sse([
    start,
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "First you" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "refusal", stop_sequence: null, stop_details: { type: "refusal", category: "cyber", explanation: "This request was declined because it could enable cyber harm." } }, usage: { output_tokens: 18 } },
    { type: "message_stop" },
  ]));
  const history = user(claude);
  const e = await err(claude.step({ model: "claude-opus-5-6", system: "s", history, tools: [], on }));
  assert.equal(history.length, 1);
  const { line, fix, until } = explain(e, { provider: "anthropic" }, "claude-opus-5-6");
  assert.equal(line, "claude-opus-5-6 declined this message. This request was declined because it could enable cyber harm.");
  assert.match(fix, /Clear the chat/);
  assert.equal(until, 0);
});

test("claude's full window counts as a cut off answer", async () => {
  reply(sse([start, { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Half" } }, { type: "content_block_stop", index: 0 }, { type: "message_delta", delta: { stop_reason: "model_context_window_exceeded", stop_sequence: null }, usage: { output_tokens: 5 } }, { type: "message_stop" }]));
  assert.equal((await claude.step({ model: "claude-opus-5-6", system: "s", history: user(claude), tools: [], on })).stop, "length");
});

test("a claude key at its spend limit doesn't wait for a reset that won't come", async () => {
  const api = (status, error) => ({ status, body: { type: "error", error, request_id: "req_1" } });
  reply(api(429, { type: "rate_limit_error", message: "You have reached your API usage limits: your organization has crossed its monthly API usage threshold, set based on your organization's API tier. You will regain access on 2026-09-01 at 00:00 UTC.", details: { error_code: "enforced_spend_limit_reached" } }));
  const tier = explain(await err(claude.step({ model: "m", system: "s", history: user(claude), tools: [], on })), { provider: "anthropic" }, "m");
  assert.deepEqual([tier.line, tier.until, tier.way], ["Anthropic says this key reached its spend limit.", 0, "credit"]);
  assert.match(tier.fix, /opens again on 2026-09-01/);
  reply(api(400, { type: "invalid_request_error", message: "You have reached your specified workspace API usage limits. You will regain access on 2026-09-01 at 00:00 UTC." }));
  assert.equal(explain(await err(claude.step({ model: "m", system: "s", history: user(claude), tools: [], on })), { provider: "anthropic" }, "m").line, tier.line);
  reply(api(429, { type: "rate_limit_error", message: "This request would exceed your organization's rate limit." }));
  assert.ok(explain(await err(claude.step({ model: "m", system: "s", history: user(claude), tools: [], on })), { provider: "anthropic" }, "m").until > Date.now());
});

test("short questions to a claude that always thinks have room for it and ask for the shape", async () => {
  const schema = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false };
  const no = (message) => ({ status: 400, body: { type: "error", error: { type: "invalid_request_error", message } } });
  reply(no("thinking.type: \"disabled\" is not supported for this model."), { body: { id: "m", type: "message", role: "assistant", content: [{ type: "thinking", thinking: "", signature: "x" }, { type: "text", text: '{"ok":true}' }], stop_reason: "end_turn", usage: { input_tokens: 5, output_tokens: 300 } } });
  assert.equal((await claude.ask({ model: "claude-sonnet-5-6", system: "s", text: "ok?", max: 600, schema })).text, '{"ok":true}');
  assert.deepEqual(seen[0].body.thinking, { type: "disabled" });
  assert.equal(seen[1].body.thinking, undefined);
  assert.ok(seen[1].body.max_tokens > 4000);
  assert.deepEqual(seen[1].body.output_config, { effort: "low", format: { type: "json_schema", schema } });
});

test("a claude from before adaptive thinking gets a thinking budget", async () => {
  const no = (message) => ({ status: 400, body: { type: "error", error: { type: "invalid_request_error", message } } });
  const done = sse([start, { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } }, { type: "message_stop" }]);
  reply(no("This model does not support the effort parameter."), no("adaptive thinking is not supported on this model"), done);
  await claude.step({ model: "claude-haiku-4-5", system: "s", history: user(claude), tools: [], on, think: "high" });
  assert.deepEqual(seen.at(-1).body.thinking, { type: "enabled", budget_tokens: 16000 });
  assert.ok(seen.at(-1).body.max_tokens > 16000);
  assert.equal(seen.at(-1).body.output_config, undefined);
});

// openai
const gpt = openai("made-up", url);
const full = (output, more) => sse([{ type: "response.completed", response: { id: "resp_1", status: "completed", output, usage: { input_tokens: 12000, input_tokens_details: { cached_tokens: 4000, cache_write_tokens: 7000 }, output_tokens: 3 }, ...more } }]);
const thought = { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "gAAAAtest" };
const said = { type: "message", id: "msg_1", role: "assistant", status: "completed", phase: "final_answer", content: [{ type: "output_text", text: "Hi.", annotations: [] }] };

test("openai's own thinking stays in the chat, and nothing points at what openai deletes", async () => {
  const history = user(gpt);
  reply(full([thought, said]), full([said]));
  const { usage } = await gpt.step({ model: "gpt-6.2-sol", system: "Be kind.", history, tools: [], on });
  assert.deepEqual(usage, { input: 12000, cached: 4000, written: 7000, output: 3 });
  assert.ok(history.every(gpt.own), JSON.stringify(history));
  gpt.addUser(history, "and now?");
  await gpt.step({ model: "gpt-6.2-sol", system: "Be kind.", history, tools: [], on });
  const { body } = seen[1];
  assert.equal(body.store, false);
  assert.equal(body.instructions, undefined);
  assert.deepEqual(body.input[0], { role: "developer", content: "Be kind." });
  assert.deepEqual(body.input[2], thought);
  assert.deepEqual([body.input[3].id, body.input[3].phase], [undefined, "final_answer"]);
});

test("thinking openai can't read anymore is left out and the chat goes on", async () => {
  const history = [...user(gpt), thought, { role: "assistant", content: "Hi." }, { role: "user", content: "again" }];
  reply({ status: 400, body: { error: { message: "The encrypted content gAAA...test could not be verified.", type: "invalid_request_error", param: null, code: "invalid_encrypted_content" } } }, full([said]));
  await gpt.step({ model: "gpt-6.2-sol", system: "s", history, tools: [], on });
  assert.ok(!seen[1].body.input.some((m) => m.type === "reasoning"));
  assert.equal(history.length, 5);
});

test("openai's refusal is shown", async () => {
  const got = [];
  reply(sse([{ type: "response.refusal.delta", item_id: "msg_1", output_index: 0, content_index: 0, delta: "I can't help with that." }]) + full([{ ...said, content: [{ type: "refusal", refusal: "I can't help with that." }] }]));
  await gpt.step({ model: "gpt-6.2-sol", system: "s", history: user(gpt), tools: [], on: (k, t) => t && got.push([k, t]) });
  assert.deepEqual(got, [["text", "I can't help with that."]]);
});

test("openai's errors say what to do", async () => {
  const say = async (status, error) => {
    reply({ status, body: { error: { param: null, ...error } } });
    return explain(await err(gpt.step({ model: "gpt-6.2-sol", system: "s", history: user(gpt), tools: [], on })), { provider: "openai" }, "gpt-6.2-sol");
  };
  for (const code of ["organization_spend_limit_exceeded", "project_spend_limit_exceeded", "api_key_spend_limit_exceeded", "organization_usage_limit_exceeded"]) {
    const x = await say(429, { message: "Limit reached.", type: "insufficient_quota", code });
    assert.deepEqual([x.line, x.until], ["OpenAI says this key reached its spend limit.", 0], code);
  }
  assert.equal((await say(429, { message: "Your balance is used up.", type: "billing", code: "credit_balance_exhausted" })).line, "OpenAI says this key is out of credit.");
  assert.ok((await say(429, { message: "Slow down.", type: "rate_limit_error", code: "slow_down" })).until > Date.now());
  assert.match((await say(403, { message: "Country, region, or territory not supported", type: "request_forbidden", code: "unsupported_country_region_territory" })).line, /won't let this key do that\. Country, region, or territory not supported/);
  assert.match((await say(403, { message: "This conversation was stopped.", type: "invalid_request_error", code: "misalignment_policy_violation" })).line, /declined this message/);
  assert.match((await say(401, { message: "You have insufficient permissions for this operation. Missing scopes: api.responses.write.", type: "invalid_request_error", code: null })).line, /Missing scopes/);
  assert.equal((await say(401, { message: "Incorrect API key provided: sk-1***.", type: "invalid_request_error", code: "invalid_api_key" })).line, "OpenAI didn't accept this API key.");
});

test("a limit openai hits in the middle of an answer waits like any other", async () => {
  reply(sse([{ type: "response.failed", response: { status: "failed", error: { code: "rate_limit_exceeded", message: "Rate limit reached for gpt-6.2-sol. Please try again in 20s." } } }]));
  const x = explain(await err(gpt.step({ model: "gpt-6.2-sol", system: "s", history: user(gpt), tools: [], on })), { provider: "openai" }, "gpt-6.2-sol");
  assert.equal(x.line, "OpenAI rate limit reached for gpt-6.2-sol.");
  assert.ok(x.until > Date.now() + 10000 && x.until < Date.now() + 25000);
});

test("only models that chat are offered", async () => {
  reply({ body: { object: "list", data: ["gpt-6.2-sol", "gpt-image-2.6-flare", "gpt-realtime-2.1", "gpt-4o-mini-tts", "gpt-transcribe", "gpt-live-1.1", "gpt-audio-1.5", "o3", "text-embedding-3-small"].map((id) => ({ id, object: "model", created: 1, owned_by: "openai" })) } });
  assert.deepEqual(await gpt.models(), ["gpt-6.2-sol", "o3"]);
});

// gemini
const gem = gemini("made-up", url);
const data = (...list) => list.map((d) => `data: ${JSON.stringify(d)}\n\n`).join("");
const part = (parts, more) => ({ candidates: [{ content: { role: "model", parts }, ...more }] });

test("gemini's blocked prompt and filtered answer are said", async () => {
  const say = async (...a) => {
    reply(data(...a));
    const history = user(gem);
    const x = explain(await err(gem.step({ model: "gemini-4-argon", system: "s", history, tools: [], on })), { provider: "gemini" }, "gemini-4-argon");
    assert.equal(history.length, 1);
    return x.line;
  };
  assert.match(await say({ promptFeedback: { blockReason: "PROHIBITED_CONTENT" } }), /declined this message\. Google's filter/);
  assert.match(await say({ candidates: [{ finishReason: "SAFETY" }] }), /declined this message\. Google's safety filter/);
});

test("a broken gemini tool call is asked for again", async () => {
  reply(data({ candidates: [{ finishReason: "MALFORMED_FUNCTION_CALL" }] }));
  assert.equal((await gem.step({ model: "gemini-4-argon", system: "s", history: user(gem), tools: [], on })).lost, true);
});

test("a gemini signature stays on its own part", async () => {
  const history = user(gem);
  reply(data(part([{ text: "One " }]), part([{ text: "two" }]), part([{ text: " three", thoughtSignature: "c2ln" }]), part([{ text: " four" }], { finishReason: "STOP" })));
  await gem.step({ model: "gemini-4-argon", system: "s", history, tools: [], on });
  assert.deepEqual(history[1].parts, [{ text: "One two" }, { text: " three", thoughtSignature: "c2ln" }, { text: " four" }]);
});

test("short questions to a gemini that always thinks have room for it", async () => {
  reply({ body: part([{ text: "yes" }], { finishReason: "STOP" }) });
  assert.equal((await gem.ask({ model: "gemini-4-argon", system: "s", text: "ok?", max: 600 })).text, "yes");
  const { generationConfig: c } = seen[0].body;
  assert.equal(String(c.thinkingConfig.thinkingLevel).toLowerCase(), "low");
  assert.equal(c.thinkingConfig.thinkingBudget, undefined);
  assert.ok(c.maxOutputTokens > 4000);
});

test("gemini's money errors say what to do", async () => {
  const say = async (code, status, message) => {
    reply({ status: code, body: { error: { code, message, status } } });
    return explain(await err(gem.step({ model: "gemini-4-argon", system: "s", history: user(gem), tools: [], on })), { provider: "gemini" }, "gemini-4-argon");
  };
  assert.deepEqual([(await say(402, "RESOURCE_EXHAUSTED", "Your prepayment credits are depleted.")).line, (await say(429, "RESOURCE_EXHAUSTED", "Your prepayment credits are depleted.")).until], ["Gemini says this key is out of credit.", 0]);
  assert.match((await say(400, "FAILED_PRECONDITION", "Gemini API free tier is not available in your country. Please enable billing on your project in Google AI Studio.")).line, /free tier is not available/);
  assert.match((await say(403, "PERMISSION_DENIED", "Your project has been denied access")).line, /denied access/);
  assert.equal((await say(403, "PERMISSION_DENIED", "Your API key was reported as leaked. Please use another API key.")).line, "Gemini didn't accept this API key.");
});
