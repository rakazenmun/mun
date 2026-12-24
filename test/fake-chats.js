import http from "node:http";
import crypto from "node:crypto";

// fake services that speak chat completions and reject what the real ones reject, each under its own path

const id = (p) => p + crypto.randomBytes(8).toString("hex");
const tokens = (s) => Math.ceil(String(s ?? "").length / 4);
const chunks = (s, n = 9) => (s ? s.match(new RegExp(`[\\s\\S]{1,${n}}`, "g")) : []);
const efforts = ["max", "xhigh", "high", "medium", "low", "minimal", "none"];

const OPENROUTER = [
  { id: "anthropic/claude-sonnet-5.5", context_length: 1000000, pricing: { prompt: "0.000002", completion: "0.00001", input_cache_read: "0.0000001" }, reasoning: { mandatory: false, supported_efforts: null }, architecture: { input_modalities: ["text", "image", "file"] }, supported_parameters: ["tools", "reasoning", "structured_outputs"] },
  { id: "x/always-thinks", context_length: 200000, pricing: { prompt: "0.000001", completion: "0.000004" }, reasoning: { mandatory: true, supported_efforts: ["high", "low"] }, architecture: { input_modalities: ["text"] }, supported_parameters: ["tools", "reasoning"] },
  { id: "x/no-tools:free", context_length: 32768, pricing: { prompt: "0", completion: "0" }, architecture: { input_modalities: ["text"] }, supported_parameters: ["max_tokens"] },
  { id: "openrouter/auto", context_length: 2000000, pricing: { prompt: "-1", completion: "-1" }, supported_parameters: ["tools"] },
];

process.env.MUN_RETRY_SECONDS ||= "0.05,0.05,0.05";

export async function fakeChats() {
  const seen = [];
  const scripts = {};
  const state = { seen, scripts, signs: new Set(), key: "sk-or-v1-fakefakefakefake", loaded: 32768 };

  const turn = (body) => {
    const system = body.messages[0]?.content || "";
    if (/^You route messages/.test(system)) {
      const text = body.messages.at(-1).content;
      const names = [...text.matchAll(/^- (.+?)(?: \(lead\))?: /gm)].map((m) => m[1]);
      return [{ text: JSON.stringify(Object.fromEntries(names.map((n) => [n, { reason: "It was named.", step_in: n.startsWith("Two") }]))) }];
    }
    const list = scripts[/You are ([^,]+), an AI agent/.exec(system)?.[1]];
    const next = list?.length ? list.shift() : [{ text: "Done." }];
    return typeof next === "function" ? next(body) : next;
  };

  // openai's own rules that every one of these copies
  function shape(body) {
    const m = body.messages;
    if (!m?.length) return "messages is required";
    if (body.tools && !body.tools.length) return "[] is too short - 'tools'";
    for (const t of body.tools || []) if (t.type !== "function" || !t.function?.name || t.function.parameters?.type !== "object") return "Invalid tool";
    for (const [i, x] of m.entries()) {
      if (x.via) return `Unknown parameter: 'messages[${i}].via'`;
      if (x.role === "assistant" && x.content === undefined && !x.tool_calls) return `messages.${i}: content is required`;
      for (const c of x.tool_calls || []) {
        if (typeof c.function.arguments !== "string") return `messages.${i}.tool_calls: arguments must be a string`;
        JSON.parse(c.function.arguments);
        const rest = m.slice(i + 1);
        const end = rest.findIndex((y) => y.role !== "tool");
        if (!rest.slice(0, end < 0 ? undefined : end).some((y) => y.tool_call_id === c.id)) return `An assistant message with 'tool_calls' must be followed by tool messages responding to each 'tool_call_id'. The following tool_call_ids did not have response messages: ${c.id}`;
      }
      if (x.role === "tool" && !m.slice(0, i).some((y) => y.tool_calls?.some((c) => c.id === x.tool_call_id))) return "messages with role 'tool' must be a response to a preceding message with 'tool_calls'.";
    }
    return "";
  }

  const services = {
    openrouter: {
      models: (req) => (req.url.endsWith("/models/user") ? { data: OPENROUTER, total_count: 4, links: { next: null } } : { data: OPENROUTER }),
      auth: (key) => key === state.key || [401, { error: { message: "User not found.", code: 401 } }],
      check(body) {
        const m = OPENROUTER.find((x) => x.id === body.model.replace(/:nitro$/, ""));
        if (!m) return [400, { error: { message: `${body.model} is not a valid model ID`, code: 400 } }];
        if (body.reasoning_effort || body.prompt_cache_key) return [400, { error: { message: "mun should use reasoning and session_id here", code: 400 } }];
        if (body.tools && !m.supported_parameters.includes("tools")) return [404, { error: { message: "No endpoints found that support tool use. Try disabling \"list_files\".", code: 404 } }];
        if (body.reasoning && !efforts.includes(body.reasoning.effort)) return [400, { error: { message: "Invalid effort", code: 400 } }];
        if (m.reasoning?.mandatory && body.reasoning?.effort === "none") return [400, { error: { message: "Reasoning is mandatory for this endpoint and cannot be disabled.", code: 400 } }];
        for (const x of body.messages) for (const d of x.reasoning_details || []) if (d.signature && !state.signs.has(`${body.model} ${d.signature}`)) return [400, { error: { message: "Provider returned error", code: 400, metadata: { raw: '{"type":"error","error":{"type":"invalid_request_error","message":"messages.1.content.0: Invalid `signature` in `thinking` block"}}', provider_name: "Anthropic" } } }];
      },
      usage: (u, body) => {
        const m = OPENROUTER.find((x) => x.id === body.model);
        return { ...u, prompt_tokens_details: { cached_tokens: 10, cache_write_tokens: 5 }, cost: m && Number(m.pricing.prompt) >= 0 ? 0.0123 : 0.5, is_byok: false };
      },
    },
    // no key, thinking in reasoning_content, its own list says how much context a model was loaded with
    lmstudio: {
      models: () => ({ object: "list", data: [{ id: "qwen/qwen3.8-27b", object: "model" }, { id: "text-embedding-nomic-embed-text-v1.5", object: "model" }] }),
      auth: (key) => !key || [401, { error: "unexpected key" }],
      field: "reasoning_content",
    },
    deepseek: {
      models: () => ({ object: "list", data: [{ id: "deepseek-v5" }] }),
      auth: (key) => key === "sk-deep-1234567890" || [401, { error: { message: "Authentication Fails", type: "authentication_error", code: "invalid_request_error" } }],
      check(body) {
        if (body.response_format?.type === "json_schema") return [400, { error: { message: "This response_format type is unavailable now", type: "invalid_request_error" } }];
        if (body.tools && body.messages.some((m) => m.role === "assistant" && !m.reasoning_content)) return [400, { error: { message: "The `reasoning_content` in the thinking mode must be passed back to the API.", type: "invalid_request_error" } }];
      },
      field: "reasoning_content",
    },
    // rejects unknown fields, long call ids and a user message right after a tool result
    mistral: {
      models: () => ({ data: [{ id: "mistral-large-4" }] }),
      check(body) {
        const known = ["model", "messages", "tools", "stream", "max_tokens", "response_format", "reasoning_effort"];
        const extra = Object.keys(body).find((k) => !known.includes(k));
        if (extra) return [422, { object: "error", message: { detail: [{ type: "extra_forbidden", loc: ["body", extra], msg: "Extra inputs are not permitted" }] }, type: "invalid_request_error" }];
        for (const [i, m] of body.messages.entries()) {
          const bad = Object.keys(m).find((k) => !["role", "content", "tool_calls", "tool_call_id"].includes(k));
          if (bad) return [422, { detail: [{ type: "extra_forbidden", loc: ["body", "messages", i, "assistant", bad], msg: "Extra inputs are not permitted" }] }];
          for (const c of [...(m.tool_calls || []).map((c) => c.id), ...(m.tool_call_id ? [m.tool_call_id] : [])]) if (!/^[a-zA-Z0-9]{9}$/.test(c)) return [400, { object: "error", message: `Tool call id was ${c} but must be a-z, A-Z, 0-9, with a length of 9.`, type: "invalid_function_call", code: "3280" }];
          if (m.role === "user" && body.messages[i - 1]?.role === "tool") return [400, { object: "error", message: "Unexpected role 'user' after role 'tool'", type: "invalid_request_message_order", code: "3230" }];
        }
      },
      parts: true,
      idOf: () => crypto.randomBytes(16).toString("base64").replace(/\W/g, "").slice(0, 9),
    },
    // an old server with no model list, no usage in streams and nothing beyond plain chat
    plain: {
      check(body) {
        if (body.stream_options) return [400, { error: { message: "Unrecognized request argument supplied: stream_options" } }];
        if (body.reasoning_effort) return [400, { error: { message: "reasoning_effort is not supported with this model" } }];
        if (body.tools) return [400, { error: { message: '"auto" tool choice requires --enable-auto-tool-choice and --tool-call-parser to be set', type: "BadRequestError", code: 400 } }];
        if (body.messages.some((m) => Array.isArray(m.content))) return [500, { error: { message: "image input is not supported - hint: if this is unexpected, you may need to provide the mmproj", code: 500 } }];
      },
      quiet: true,
    },
  };

  function stream(res, s, body, parts) {
    res.writeHead(200, { "content-type": "text/event-stream" });
    const head = { id: id("gen-"), object: "chat.completion.chunk", created: 1, model: body.model };
    const send = (delta, more = {}) => res.write(`data: ${JSON.stringify({ ...head, choices: [{ index: 0, delta, finish_reason: null, ...more }] })}\n\n`);
    const router = s === services.openrouter;
    if (router) res.write(": OPENROUTER PROCESSING\n\n");
    send({ role: "assistant", content: "" });
    let out = 0;
    let n = 0;
    let finish = "stop";
    for (const p of parts) {
      if (p.hang) return;
      if (p.error) {
        res.write(`data: ${JSON.stringify({ ...head, error: p.error, choices: [{ index: 0, delta: { content: "" }, finish_reason: "error" }] })}\n\n`);
        return res.end();
      }
      if (p.cut) return res.end();
      if (p.think) {
        out += tokens(p.think);
        for (const c of chunks(p.think)) send(router ? { reasoning: c, reasoning_details: [{ type: "reasoning.text", text: c, format: "anthropic-claude-v1", index: 0 }] } : s.parts ? { content: [{ type: "thinking", thinking: [{ type: "text", text: c }] }] } : { [s.field || "reasoning"]: c });
        if (router) {
          const signature = id("sig");
          state.signs.add(`${body.model} ${signature}`);
          send({ reasoning_details: [{ type: "reasoning.text", signature, format: "anthropic-claude-v1", index: 0 }] });
        }
      }
      if (p.text) {
        out += tokens(p.text);
        for (const c of chunks(p.text)) send({ content: s.parts ? [{ type: "text", text: c }] : c });
      }
      if (p.tool) {
        finish = "tool_calls";
        const args = JSON.stringify(p.input || {});
        out += tokens(args);
        const call = s.idOf ? s.idOf() : id("call_");
        const index = n++;
        if (s.parts) send({ tool_calls: [{ index, id: call, function: { name: p.tool, arguments: args } }] });
        else {
          send({ tool_calls: [{ index, id: call, type: "function", function: { name: p.tool, arguments: "" } }] });
          for (const c of chunks(args)) send({ tool_calls: [{ index, function: { arguments: c } }] });
        }
      }
    }
    if (parts.at(-1)?.length) finish = "length";
    send({}, { finish_reason: finish });
    if (!s.quiet) {
      const prompt = tokens(JSON.stringify(body.messages));
      const usage = { prompt_tokens: prompt, completion_tokens: out, total_tokens: prompt + out };
      res.write(`data: ${JSON.stringify({ ...head, choices: router ? [{ index: 0, delta: {}, finish_reason: finish }] : [], usage: s.usage ? s.usage(usage, body) : usage })}\n\n`);
    }
    res.end("data: [DONE]\n\n");
  }

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const [, name] = req.url.split("/");
      const s = services[name];
      const body = raw ? JSON.parse(raw) : null;
      seen.push({ name, method: req.method, url: req.url, headers: req.headers, body });
      const json = (code, data, more) => res.writeHead(code, { "content-type": "application/json", ...more }).end(JSON.stringify(data));
      if (!s) return res.writeHead(404, { "content-type": "text/html" }).end("<html>Not here</html>");
      if (name === "lmstudio" && req.url === "/lmstudio/api/v1/models") return json(200, { models: [{ type: "llm", key: "qwen/qwen3.8-27b", max_context_length: 262144, loaded_instances: [{ id: "qwen/qwen3.8-27b", config: { context_length: state.loaded } }] }] });
      const key = /^Bearer (.+)$/.exec(req.headers.authorization || "")?.[1];
      const ok = s.auth ? s.auth(key) : true;
      if (ok !== true) return json(ok[0], ok[1]);
      if (/\/models(\/user)?$/.test(req.url)) return s.models ? json(200, s.models(req)) : json(404, { detail: "Not Found" });
      if (!req.url.endsWith("/chat/completions")) return json(404, { error: { message: `Unexpected endpoint ${req.url}` } });
      const wrong = shape(body);
      if (wrong) return json(400, { error: { message: wrong } });
      const bad = s.check?.(body);
      if (bad) return json(...bad);
      const parts = turn(body);
      const first = parts[0];
      if (first?.status) return json(first.status, first.body, first.headers);
      stream(res, s, body, parts);
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${server.address().port}`;
  return Object.assign(state, { server, url });
}
