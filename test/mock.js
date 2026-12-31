import http from "node:http";
import crypto from "node:crypto";
import { told } from "./fakes.js";
import { tried } from "../src/tried.js";

// these only borrow a model's name, so what the real one got wrong must not hold them back
export const real = { ...tried };
for (const k of Object.keys(tried)) delete tried[k];

const pair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...pair.publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };

function idToken(claims) {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = `${part({ alg: "RS256", kid: "k1", typ: "JWT" })}.${part(claims)}`;
  return `${head}.${crypto.sign("sha256", Buffer.from(head), pair.privateKey).toString("base64url")}`;
}

process.env.MUN_RETRY_SECONDS ||= "0.05,0.05,0.05";
process.env.MUN_OFFLINE_HOURS ||= "0";

export function mockServer() {
  const seen = [];
  const queue = { fail: {}, chatgpt: [], cgBy: {}, siwc: {}, anthropic: [], openai: [], gemini: [], ollama: [], by: {}, check: () => "NO", tags: ["qwen3:8b", "tiny:1b"], caps: { "tiny:1b": ["completion"] } };

  const sse = (res, events) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const e of events) res.write((e.type && !e.candidates ? `event: ${e.type}\n` : "") + `data: ${JSON.stringify(e)}\n\n`);
    res.end();
  };

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const form = (req.headers["content-type"] || "").includes("form");
      const body = raw ? (form ? Object.fromEntries(new URLSearchParams(raw)) : JSON.parse(raw)) : null;
      seen.push({ url: req.url, headers: req.headers, body });
      const url = `http://127.0.0.1:${server.address().port}`;
      const json = (code, o) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(o));
      const who = req.url.startsWith("/v1/messages") ? "anthropic" : req.url.startsWith("/oa/responses") ? "openai" : req.url === "/cg/responses" ? "chatgpt" : /:(stream)?generateContent/i.test(req.url) ? "gemini" : req.url === "/api/chat" ? "ollama" : "";
      const bad = who && queue.fail[who];
      const f = typeof bad === "function" ? bad(body) : bad;
      if (f) {
        queue.failed = (queue.failed || 0) + 1;
        return fault(res, f, who);
      }
      if (req.url === "/.well-known/openid-configuration") return json(200, { issuer: url, token_endpoint: url + "/api/accounts/oauth/token", jwks_uri: url + "/jwks", revocation_endpoint: url + "/api/accounts/oauth/revoke" });
      if (req.url === "/jwks") return json(200, { keys: [jwk] });
      if (req.url === "/api/accounts/oauth/revoke") return res.writeHead(200).end();
      if (req.url === "/api/accounts/oauth/token") {
        const s = queue.siwc;
        if (body.grant_type === "refresh_token") {
          if (s.refreshError) return json(400, { error: s.refreshError });
          s.n = (s.n || 0) + 1;
          return json(200, { access_token: `at-${s.n}`, refresh_token: `rt-${s.n}`, expires_in: 3600, scope: s.scope, token_type: "Bearer" });
        }
        return json(200, { access_token: "at-0", refresh_token: "rt-0", expires_in: 3600, scope: s.scope, token_type: "Bearer", id_token: idToken({ iss: url, aud: body.client_id, sub: "user-1", email: "ben@example.com", nonce: s.nonce, exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000) }) });
      }
      if (req.url === "/cg/models") return json(200, { models: [{ slug: "gpt-6.2-sol", display_name: "GPT-6.2 Sol", visibility: "list" }, { slug: "hidden", visibility: "hide" }] });
      if (req.url === "/cg/responses") {
        if (body.reasoning && (queue.cgNoEffort || []).includes(body.reasoning.effort)) return json(400, { error: { message: `Unsupported value: 'reasoning.effort' does not support '${body.reasoning.effort}' with this model.`, type: "invalid_request_error" } });
        const mine = Object.keys(queue.cgBy).find((k) => told(body).includes(`You are ${k},`) && queue.cgBy[k].length);
        const next = mine ? queue.cgBy[mine].shift() : queue.chatgpt.shift();
        if (!next) return json(500, { error: { message: "no reply queued" } });
        return sse(res, next);
      }
      if (req.url.includes(":streamGenerateContent")) return sse(res, queue.gemini.shift());
      if (req.url.includes(":generateContent")) {
        if (body.generationConfig?.thinkingConfig?.thinkingBudget === 0 && queue.mustThink) {
          res.writeHead(400, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: { code: 400, message: "Budget 0 is invalid. This model only works in thinking mode.", status: "INVALID_ARGUMENT" } }));
        }
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: queue.check(body) }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 1 } }));
      }
      if (req.url === "/api/version") {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ version: "0.0.0" }));
      }
      if (req.url === "/api/tags") {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ models: queue.tags.map((name) => ({ name, size: queue.sizes?.[name] || 1e9 })) }));
      }
      if (req.url === "/api/ps") {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ models: queue.ps || [] }));
      }
      if (req.url === "/api/generate") {
        if (body.keep_alive === 0 && queue.ps) queue.ps = queue.ps.filter((m) => m.name !== body.model);
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ done: true }));
      }
      if (req.url === "/api/show") {
        if (!queue.tags.includes(body.model)) {
          res.writeHead(404, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: `model '${body.model}' not found` }));
        }
        res.writeHead(200, { "content-type": "application/json" });
        const window = queue.window?.[body.model];
        return res.end(JSON.stringify({ capabilities: queue.caps[body.model] || ["completion", "tools", "thinking"], ...(window && { model_info: { "general.architecture": "t", "t.context_length": window } }) }));
      }
      if (req.url === "/api/pull") {
        if (queue.pullFail) {
          res.writeHead(500, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: queue.pullFail }));
        }
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        if (queue.pullDrops > 0) {
          queue.pullDrops--;
          queue.pulls = (queue.pulls || 0) + 1;
          res.write(JSON.stringify({ status: "pulling", digest: "sha256:aa", total: 1000, completed: 200 * queue.pulls }) + "\n");
          return res.end(JSON.stringify({ error: "max retries exceeded: unexpected EOF" }) + "\n");
        }
        const finish = () => {
          for (const n of [500, 1000]) res.write(JSON.stringify({ status: "pulling", total: 1000, completed: n }) + "\n");
          queue.tags.push(body.model);
          res.write(JSON.stringify({ status: "success" }) + "\n");
          res.end();
        };
        res.write(JSON.stringify({ status: "pulling", total: 1000, completed: 0 }) + "\n");
        return queue.pullWait ? new Promise((r) => (queue.release = r)).then(finish) : finish();
      }
      if (req.url === "/api/chat" && !body.stream) {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ message: { role: "assistant", content: queue.check(body) }, done: true, prompt_eval_count: 40, eval_count: 3 }));
      }
      if (req.url === "/api/chat") {
        const next = queue.ollama.shift();
        if (!next) {
          console.log(`No reply was queued for: ${JSON.stringify(body.messages.at(-1)).slice(0, 300)}`);
          return json(400, { error: "No reply was queued in this test." });
        }
        queue.live = (queue.live || 0) + 1;
        queue.most = Math.max(queue.most || 0, queue.live);
        res.on("close", () => queue.live--);
        if (next[0]?.hold) return;
        const send = () => {
          res.writeHead(200, { "content-type": "application/x-ndjson" });
          for (const b of next) {
            if (b.slow) continue;
            if (b.wait) return;
            const message = { role: "assistant", content: b.text || "" };
            if (b.thinking) message.thinking = b.thinking;
            if (b.tool) message.tool_calls = [{ function: { name: b.tool, arguments: b.input } }];
            res.write(JSON.stringify({ message, done: false, ...(b.raw && { logprobs: [...Buffer.from(b.raw)].map((x) => ({ token: "?", bytes: [x] })) }) }) + "\n");
          }
          res.write(JSON.stringify({ message: { role: "assistant", content: "" }, done: true, done_reason: next.some((b) => b.full) ? "length" : "stop", prompt_eval_count: 80, eval_count: 12 }) + "\n");
          res.end();
        };
        return next[0]?.slow ? setTimeout(send, next[0].slow) : send();
      }
      if (req.url.startsWith("/v1/models")) {
        res.writeHead(200, { "content-type": "application/json" });
        return setTimeout(() => res.end(JSON.stringify({ data: [{ id: "claude-test", type: "model", display_name: "t", created_at: "2026-01-01T00:00:00Z" }], has_more: false, first_id: "claude-test", last_id: "claude-test" })), queue.wait || 0);
      }
      if (req.url.startsWith("/v1/messages") && !body.stream) {
        return void Promise.resolve(queue.check(body)).then((text) => json(200, { id: "msg_c", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 50, output_tokens: 1 } }));
      }
      if (req.url.startsWith("/v1/messages")) {
        const mine = Object.keys(queue.by).find((k) => JSON.stringify(body.system).includes(`You are ${k},`) && queue.by[k].length);
        let next = mine ? queue.by[mine].shift() : queue.anthropic.shift();
        if (typeof next === "function") next = next(JSON.stringify(body.messages));
        if (!next) {
          console.log(`No reply was queued for: ${JSON.stringify(body.messages.at(-1)).slice(0, 300)}`);
          return json(400, { type: "error", error: { type: "invalid_request_error", message: "No reply was queued in this test." } });
        }
        if (next.limit) {
          res.writeHead(429, { "content-type": "application/json", "retry-after": String(next.limit), "x-should-retry": "false" });
          return res.end(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "This request would exceed your rate limit." } }));
        }
        if (next.fail) {
          res.writeHead(400, { "content-type": "application/json" });
          return res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: next.fail } }));
        }
        if (next.when) return void next.when.then(() => sse(res, anthropicEvents(next)));
        if (!next.pace) return sse(res, anthropicEvents(next));
        res.writeHead(200, { "content-type": "text/event-stream" });
        const list = anthropicEvents(next);
        const tick = setInterval(() => {
          const e = list.shift();
          if (e) return res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
          clearInterval(tick);
          res.end();
        }, next.pace);
        return;
      }
      if (req.url.startsWith("/oa/responses") && !body.stream) {
        if (body.reasoning && queue.noReasoning) {
          res.writeHead(400, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: { message: "Unsupported parameter: 'reasoning.effort' is not supported with this model.", type: "invalid_request_error" } }));
        }
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ id: "resp_c", object: "response", status: "completed", output: [{ type: "message", id: "m_1", role: "assistant", status: "completed", content: [{ type: "output_text", text: queue.check(body), annotations: [] }] }], usage: { input_tokens: 20, output_tokens: 1 } }));
      }
      if (req.url.startsWith("/oa/responses")) {
        const next = queue.openai.shift();
        if (next.fail) {
          res.writeHead(400, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: { message: next.fail, type: "invalid_request_error" } }));
        }
        return sse(res, next);
      }
      res.writeHead(404);
      res.end();
    });
  });

  return new Promise((done) => server.listen(0, "127.0.0.1", () => done({ server, seen, queue, url: `http://127.0.0.1:${server.address().port}` })));
}

const kinds = { 400: ["invalid_request_error", "INVALID_ARGUMENT"], 401: ["authentication_error", "UNAUTHENTICATED"], 403: ["permission_error", "PERMISSION_DENIED"], 404: ["not_found_error", "NOT_FOUND"], 413: ["request_too_large", "INVALID_ARGUMENT"], 429: ["rate_limit_error", "RESOURCE_EXHAUSTED"], 500: ["api_error", "INTERNAL"], 503: ["overloaded_error", "UNAVAILABLE"], 529: ["overloaded_error", "UNAVAILABLE"] };

function errorBody(who, status, message) {
  const [type, word] = kinds[status] || ["api_error", "UNKNOWN"];
  if (who === "anthropic") return { type: "error", error: { type, message } };
  if (who === "gemini") return { error: { code: status, message, status: word } };
  if (who === "ollama") return { error: message };
  return { error: { message, type, code: null, param: null } };
}

const partial = {
  anthropic: 'event: message_start\ndata: {"type":"message_start","message":{"id":"m","type":"message","role":"assistant","model":"claude-test","content":[],"stop_reason":null,"usage":{"input_tokens":1,"output_tokens":0}}}\n\nevent: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\nevent: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Half a rep"}}\n\n',
  openai: 'event: response.output_item.added\ndata: {"type":"response.output_item.added","item":{}}\n\nevent: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Half a rep"}\n\n',
  gemini: 'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"Half a rep"}]}}]}\n\n',
  ollama: '{"message":{"role":"assistant","content":"Half a rep"},"done":false}\n',
};
partial.chatgpt = partial.openai;

function fault(res, f, who) {
  if (f.hang) return;
  const type = who === "ollama" ? "application/x-ndjson" : "text/event-stream";
  if (f.cut) {
    res.writeHead(200, { "content-type": type });
    res.write(f.cut === true ? partial[who] : f.cut);
    return setTimeout(() => res.destroy(), 20);
  }
  if (f.empty) return res.writeHead(200, { "content-type": type }).end();
  if (f.junk !== undefined) return res.writeHead(f.status || 200, { "content-type": f.type || type }).end(f.junk);
  res.writeHead(f.status, { "content-type": "application/json", "x-should-retry": "false", ...f.headers });
  res.end(JSON.stringify(f.body ?? errorBody(who, f.status, f.message || "Something broke.")));
}

function anthropicEvents(blocks) {
  const out = [{ type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-test", content: [], stop_reason: null, stop_sequence: null, usage: blocks.usage || { input_tokens: 100, output_tokens: 0 } } }];
  blocks.forEach((b, index) => {
    if (b.thinking) {
      out.push({ type: "content_block_start", index, content_block: { type: "thinking", thinking: "", signature: "" } });
      const step = b.step || b.thinking.length;
      for (let i = 0; i < b.thinking.length; i += step) out.push({ type: "content_block_delta", index, delta: { type: "thinking_delta", thinking: b.thinking.slice(i, i + step) } });
      out.push({ type: "content_block_delta", index, delta: { type: "signature_delta", signature: "sig" } });
    } else if (b.empty) {
      out.push({ type: "content_block_start", index, content_block: { type: "text", text: "" } });
    } else if (b.text) {
      out.push({ type: "content_block_start", index, content_block: { type: "text", text: "" } });
      out.push({ type: "content_block_delta", index, delta: { type: "text_delta", text: b.text } });
    } else {
      out.push({ type: "content_block_start", index, content_block: { type: "tool_use", id: "toolu_" + index + Math.random().toString(36).slice(2, 6), name: b.tool, input: {} } });
      out.push({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } });
    }
    out.push({ type: "content_block_stop", index });
  });
  out.push({ type: "message_delta", delta: { stop_reason: blocks.some((b) => b.tool) ? "tool_use" : blocks.some((b) => b.full) ? "max_tokens" : "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
  out.push({ type: "message_stop" });
  return out;
}
