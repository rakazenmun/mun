import http from "node:http";
import crypto from "node:crypto";

// fake openai responses and gemini generateContent servers that follow the real wire format and reject what the real ones reject

export const told = (body) => body?.instructions || (body?.input?.[0]?.role === "developer" ? body.input[0].content : "");

const id = (p) => p + crypto.randomBytes(12).toString("hex");
const tokens = (s) => Math.ceil(String(s ?? "").length / 4);
const chunks = (s, n = 12) => (s ? s.match(new RegExp(`[\\s\\S]{1,${n}}`, "g")) : []);
const shared = (a, b) => {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
};

// gpt-6.2 sol and astra reject none and gpt-6.1 sol rejects none and minimal, says openai's reasoning guide
const OPENAI = {
  "gpt-6.3-astra": { efforts: ["minimal", "low", "medium", "high", "xhigh", "max"] },
  "gpt-6.2-astra": { efforts: ["minimal", "low", "medium", "high", "xhigh"] },
  "gpt-6.2-sol": { efforts: ["minimal", "low", "medium", "high", "xhigh"] },
  "gpt-6.1-sol": { efforts: ["low", "medium", "high", "xhigh"] },
  "gpt-6.1-terra": { efforts: ["none", "low", "medium", "high"] },
  "gpt-6-luna": { efforts: ["none", "minimal", "low", "medium", "high"] },
  "gpt-4.1": { efforts: null },
};

const GEMINI = {
  "gemini-3.8-flash": { levels: ["low", "medium", "high"], ids: true, signs: true, needsText: true, noZero: true },
  "gemini-3.6-flash": { levels: ["minimal", "low", "medium", "high"], ids: true, signs: true },
  "gemini-3.5-flash": { levels: ["minimal", "low", "medium", "high"], ids: true, signs: true },
  "gemini-3.1-pro-preview": { levels: ["low", "medium", "high"], signs: true, noZero: true },
  "gemini-3.1-flash-lite": { levels: ["minimal", "low", "medium", "high"], signs: true },
  "gemini-2.5-flash-lite": { budget: true },
};

const THINK = { none: 0, minimal: 8, low: 60, medium: 160, high: 400, xhigh: 800 };

export async function fakeClouds() {
  const seen = [];
  const scripts = {};
  const caches = new Map();
  const items = new Map();
  const signs = new Set();
  const state = { seen, scripts, router: null, oaKey: "sk-fake-openai", gKey: "fake-gemini-key", OPENAI, GEMINI };

  const turn = (system, body) => {
    const name = /You are ([^,]+), (?:an AI agent|where the user)/.exec(system || "")?.[1];
    const list = name && scripts[name];
    let next = list?.length ? list.shift() : [{ text: "Done." }];
    if (typeof next === "function") next = next(body);
    return next;
  };

  const route = (text) => {
    const names = [...text.matchAll(/^- (.+?)(?: \(lead\))?: /gm)].map((m) => m[1]);
    const newest = text.split("Newest message, from ")[1]?.split("\n\nAn agent steps in")[0] || "";
    const pick = state.router ? state.router(names, newest) : names.filter((n) => newest.includes(n));
    const go = pick.length || state.router ? pick : names.slice(-1);
    return JSON.stringify(Object.fromEntries(names.map((n) => [n, { reason: go.includes(n) ? `${n} should handle it.` : "Not its part.", step_in: go.includes(n) }])));
  };

  const cache = (key, prefix, min) => {
    const old = caches.get(key) || "";
    caches.set(key, prefix);
    const hit = tokens(prefix.slice(0, shared(old, prefix)));
    return hit >= min ? Math.floor(hit / 128) * 128 : 0;
  };

  // openai
  const oaFail = (res, code, message, param = null, type = "invalid_request_error", c = null) => res.writeHead(code, { "content-type": "application/json", "x-request-id": id("req_") }).end(JSON.stringify({ error: { message, type, param, code: c } }));

  function oaCheck(body) {
    const m = OPENAI[body.model];
    if (!m) return [404, `The model \`${body.model}\` does not exist or you do not have access to it.`, "model", "model_not_found"];
    for (const t of body.tools || []) {
      if (t.type !== "function") return [400, `Invalid value: '${t.type}'. Supported values are: 'function', 'file_search', 'web_search' and 'mcp'.`, "tools[0].type"];
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(t.name)) return [400, `Invalid 'tools[0].name': string does not match pattern. Expected a string that matches the pattern '^[a-zA-Z0-9_-]+$'.`, "tools[0].name"];
      if (t.parameters?.type !== "object") return [400, `Invalid schema for function '${t.name}': schema must be a JSON Schema of 'type: "object"', got 'type: "${t.parameters?.type}"'.`, "tools[0].parameters"];
    }
    if (body.reasoning) {
      if (!m.efforts) return [400, `Unsupported parameter: 'reasoning.effort' is not supported with this model.`, "reasoning.effort", "unsupported_parameter"];
      if (body.reasoning.effort && !m.efforts.includes(body.reasoning.effort)) return [400, `Unsupported value: '${body.reasoning.effort}' is not supported with the '${body.model}' model. Supported values are: ${m.efforts.map((e) => `'${e}'`).join(", ")}.`, null, "unsupported_value"];
    }
    if (body.text?.format?.type === "json_schema" && body.text.format.strict) {
      const bad = (s) => s?.type === "object" && (s.additionalProperties !== false || Object.keys(s.properties || {}).some((k) => !(s.required || []).includes(k)) || Object.values(s.properties || {}).some(bad));
      if (bad(body.text.format.schema)) return [400, `Invalid schema for response_format 'answer': In context=(), 'additionalProperties' is required to be supplied and to be false.`, "text.format.schema"];
    }
    const input = typeof body.input === "string" ? [{ role: "user", content: body.input }] : body.input || [];
    for (const [i, it] of input.entries()) {
      if (it.type === "reasoning") {
        if (body.store === false && !it.encrypted_content) return [404, `Item with id '${it.id}' not found. Items are not persisted when \`store\` is set to false. Try again with \`store\` set to true, or remove this item from your input.`, "input"];
        if (body.store !== false && !it.encrypted_content && !items.has(it.id)) return [404, `Item with id '${it.id}' not found.`, "input"];
        const after = input[i + 1];
        if (!after || !(after.type === "function_call" || (after.type === "message" && after.role === "assistant") || after.role === "assistant")) return [400, `Item '${it.id}' of type 'reasoning' was provided without its required following item.`, "input"];
      }
      if (it.type === "function_call") {
        const need = items.get(it.id)?.reasoning;
        if (need && !input.slice(0, i).some((x) => x.id === need)) return [400, `Item '${it.id}' of type 'function_call' was provided without its required 'reasoning' item: '${need}'.`, "input"];
        if (!input.slice(i + 1).some((x) => x.type === "function_call_output" && x.call_id === it.call_id)) return [400, `No tool output found for function call ${it.call_id}.`, "input"];
      }
      if (it.type === "function_call_output") {
        if (!input.slice(0, i).some((x) => x.type === "function_call" && x.call_id === it.call_id)) return [400, `No tool call found for function call output with call_id ${it.call_id}.`, "input"];
        if (typeof it.output !== "string" && !Array.isArray(it.output)) return [400, `Invalid type for 'input[${i}].output': expected one of a string or array of input content, but got ${typeof it.output} instead.`, `input[${i}].output`];
      }
      if (it.role === "assistant" && Array.isArray(it.content) && it.content.some((c) => !["output_text", "refusal"].includes(c.type))) return [400, `Invalid value: '${it.content[0].type}'. Supported values are: 'output_text' and 'refusal'.`, `input[${i}].content[0].type`];
      const extra = !it.type && Object.keys(it).find((k) => !["role", "content"].includes(k));
      if (extra) return [400, `Unknown parameter: 'input[${i}].${extra}'.`, `input[${i}].${extra}`, "unknown_parameter"];
      if (it.role === "user" && Array.isArray(it.content) && it.content.some((c) => !["input_text", "input_image", "input_file"].includes(c.type))) return [400, `Invalid value: '${it.content[0].type}'. Supported values are: 'input_text', 'input_image', 'input_file'.`, `input[${i}].content[0].type`];
    }
    return null;
  }

  function oaUsage(body, out, think, key) {
    const prefix = JSON.stringify([body.tools || [], body.instructions || "", body.input]);
    const input = tokens(prefix);
    const cached = cache(`oa/${body.model}/${key}`, prefix, 1024);
    const reasoning = think;
    const output = out + reasoning;
    return { input_tokens: input, input_tokens_details: { cached_tokens: Math.min(cached, input) }, output_tokens: output, output_tokens_details: { reasoning_tokens: reasoning }, total_tokens: input + output };
  }

  function oaRun(body, parts) {
    const effort = body.reasoning?.effort ?? (OPENAI[body.model].efforts ? "medium" : "none");
    const thinks = OPENAI[body.model].efforts && effort !== "none";
    const output = [];
    let rs = null;
    let out = 0;
    let budget = body.max_output_tokens ?? Infinity;
    let think = thinks ? THINK[effort] : 0;
    budget -= think;
    let cut = budget < 0;
    if (thinks) {
      const text = parts.filter((p) => p.think).map((p) => p.think).join("");
      think += tokens(text);
      rs = { id: id("rs_"), type: "reasoning", summary: body.reasoning?.summary && text ? [{ type: "summary_text", text }] : [] };
      rs.encrypted_content = "gAAAA" + crypto.randomBytes(24).toString("base64");
      output.push(rs);
      items.set(rs.id, {});
    }
    const said = parts.filter((p) => p.text).map((p) => p.text).join("");
    if (said && !cut) {
      let text = said;
      if (tokens(text) > budget) {
        text = text.slice(0, Math.max(0, budget * 4));
        cut = true;
      }
      out += tokens(text);
      budget -= tokens(text);
      const msg = { id: id("msg_"), type: "message", status: "completed", content: [{ type: "output_text", annotations: [], logprobs: [], text }], role: "assistant" };
      output.push(msg);
      items.set(msg.id, {});
    }
    for (const p of parts.filter((p) => p.tool)) {
      if (cut) break;
      const fc = { id: id("fc_"), type: "function_call", status: "completed", arguments: typeof p.input === "string" ? p.input : JSON.stringify(p.input || {}), call_id: id("call_"), name: p.tool };
      out += tokens(fc.arguments) + 4;
      output.push(fc);
      items.set(fc.id, { reasoning: rs?.id });
    }
    if (rs && output.length === 1) output.length = 0;
    return { output, out, think, cut };
  }

  function oaResponse(body, run, key) {
    return {
      id: id("resp_"), object: "response", created_at: Math.floor(Date.now() / 1000), status: run.cut ? "incomplete" : "completed", error: null,
      incomplete_details: run.cut ? { reason: "max_output_tokens" } : null, instructions: body.instructions ?? null, max_output_tokens: body.max_output_tokens ?? null,
      model: body.model + "-2026-11-17", output: run.output, parallel_tool_calls: true, previous_response_id: null, prompt_cache_key: body.prompt_cache_key ?? null,
      reasoning: { effort: body.reasoning?.effort ?? null, summary: body.reasoning?.summary ?? null }, store: body.store ?? true, temperature: 1, text: body.text || { format: { type: "text" }, verbosity: "medium" },
      tool_choice: "auto", tools: body.tools || [], top_p: 1, truncation: "disabled", usage: oaUsage(body, run.out, run.think, key), user: null, metadata: {},
    };
  }

  function oaStream(res, body, run, key) {
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "x-request-id": id("req_") });
    let n = 0;
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: n++, ...data })}\n\n`);
    const full = oaResponse(body, run, key);
    const start = { ...full, status: "in_progress", output: [], usage: null, incomplete_details: null };
    send("response.created", { response: start });
    send("response.in_progress", { response: start });
    run.output.forEach((item, output_index) => {
      if (item.type === "reasoning") {
        send("response.output_item.added", { output_index, item: { ...item, summary: [] } });
        item.summary.forEach((s, summary_index) => {
          send("response.reasoning_summary_part.added", { item_id: item.id, output_index, summary_index, part: { type: "summary_text", text: "" } });
          for (const delta of chunks(s.text)) send("response.reasoning_summary_text.delta", { item_id: item.id, output_index, summary_index, delta, obfuscation: "x" });
          send("response.reasoning_summary_text.done", { item_id: item.id, output_index, summary_index, text: s.text });
          send("response.reasoning_summary_part.done", { item_id: item.id, output_index, summary_index, part: s });
        });
      } else if (item.type === "message") {
        send("response.output_item.added", { output_index, item: { ...item, status: "in_progress", content: [] } });
        send("response.content_part.added", { item_id: item.id, output_index, content_index: 0, part: { type: "output_text", annotations: [], logprobs: [], text: "" } });
        for (const delta of chunks(item.content[0].text)) send("response.output_text.delta", { item_id: item.id, output_index, content_index: 0, delta, logprobs: [], obfuscation: "x" });
        send("response.output_text.done", { item_id: item.id, output_index, content_index: 0, text: item.content[0].text, logprobs: [] });
        send("response.content_part.done", { item_id: item.id, output_index, content_index: 0, part: item.content[0] });
      } else {
        send("response.output_item.added", { output_index, item: { ...item, status: "in_progress", arguments: "" } });
        for (const delta of chunks(item.arguments, 20)) send("response.function_call_arguments.delta", { item_id: item.id, output_index, delta, obfuscation: "x" });
        send("response.function_call_arguments.done", { item_id: item.id, output_index, arguments: item.arguments });
      }
      send("response.output_item.done", { output_index, item });
    });
    send(run.cut ? "response.incomplete" : "response.completed", { response: full });
    res.end();
  }

  function openai(req, res, body) {
    const key = /^Bearer (.+)$/.exec(req.headers.authorization || "")?.[1];
    if (key !== state.oaKey) return oaFail(res, 401, `Incorrect API key provided: ${String(key).slice(0, 3)}***. You can find your API key at https://platform.openai.com/account/api-keys.`, null, "invalid_request_error", "invalid_api_key");
    const url = req.url.replace(/^\/openai\/v1/, "");
    if (req.method === "GET" && url.startsWith("/models")) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ object: "list", data: [...Object.keys(OPENAI), "text-embedding-3-small", "dall-e-3"].map((m) => ({ id: m, object: "model", created: 1763000000, owned_by: "openai" })) }));
    if (url !== "/responses") return oaFail(res, 404, `Invalid URL (${req.method} ${req.url})`);
    const bad = oaCheck(body);
    if (bad) return oaFail(res, bad[0], bad[1], bad[2], "invalid_request_error", bad[3] || null);
    const router = /^You route messages/.test(told(body));
    const parts = router ? [{ text: route(typeof body.input === "string" ? body.input : body.input.at(-1).content) }] : turn(told(body), body);
    const run = oaRun(body, parts);
    const key2 = body.prompt_cache_key || "";
    if (!body.stream) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(oaResponse(body, run, key2)));
    oaStream(res, body, run, key2);
  }

  // gemini
  const gFail = (res, code, message, status = "INVALID_ARGUMENT") => res.writeHead(code, { "content-type": "application/json; charset=UTF-8" }).end(JSON.stringify({ error: { code, message, status } }));
  const isCall = (c) => c?.role === "model" && c.parts?.some((p) => p.functionCall);
  const isAnswer = (c) => c?.role === "user" && c.parts?.some((p) => p.functionResponse);

  function gCheck(model, body) {
    const m = GEMINI[model];
    if (!m) return [404, `models/${model} is not found for API version v1beta, or is not supported for generateContent. Call ListModels to see the list of available models and their supported methods.`, "NOT_FOUND"];
    const t = body.generationConfig?.thinkingConfig || {};
    if (t.thinkingBudget !== undefined && t.thinkingLevel !== undefined) return [400, "You can only set one of thinking budget and thinking level."];
    if (t.thinkingLevel !== undefined && m.budget) return [400, "Thinking level is not supported for this model."];
    if (t.thinkingLevel !== undefined && !m.levels.includes(String(t.thinkingLevel).toLowerCase())) return [400, `Thinking level ${String(t.thinkingLevel).toUpperCase()} is not supported for this model. Supported levels are: ${m.levels.map((l) => l.toUpperCase()).join(", ")}.`];
    if (t.thinkingBudget === 0 && m.noZero) return [400, "Budget 0 is invalid. This model only works in thinking mode."];
    for (const fd of body.tools?.flatMap((x) => x.functionDeclarations || []) || []) if (!/^[a-zA-Z_][a-zA-Z0-9_.:-]{0,127}$/.test(fd.name)) return [400, `* GenerateContentRequest.tools[0].function_declarations[0].name: Invalid function name. Must start with a letter or an underscore. Must be alphameric (a-z, A-Z, 0-9), underscores (_), dots (.), colons (:), or dashes (-), with a maximum length of 128.`];
    const c = body.contents || [];
    if (!c.length) return [400, "* GenerateContentRequest.contents: contents is not specified"];
    let start = 0;
    for (const [i, x] of c.entries()) {
      if (!x.parts?.length) return [400, `* GenerateContentRequest.contents[${i}].parts: contents.parts must not be empty.`];
      for (const [j, p] of x.parts.entries()) if (!["text", "inlineData", "fileData", "functionCall", "functionResponse", "thoughtSignature"].some((k) => k in p)) return [400, `* GenerateContentRequest.contents[${i}].parts[${j}].data: required oneof field 'data' must have one initialized field`];
      if (x.role === "user" && !isAnswer(x)) start = i + 1;
      if (isCall(x) && !(i > 0 && c[i - 1].role === "user")) return [400, "Please ensure that function call turn comes immediately after a user turn or after a function response turn."];
      if (isAnswer(x)) {
        const prev = c[i - 1];
        const want = prev?.parts?.filter((p) => p.functionCall).length || 0;
        if (!isCall(prev) || x.parts.filter((p) => p.functionResponse).length !== want) return [400, "Please ensure that the number of function response parts is equal to the number of function call parts of the function call turn."];
      }
    }
    if (m.signs) for (const [i, x] of c.slice(start).entries()) {
      if (!isCall(x)) continue;
      const first = x.parts.find((p) => p.functionCall);
      if (!first.thoughtSignature || !(signs.has(first.thoughtSignature) || first.thoughtSignature === "skip_thought_signature_validator")) return [400, `Function call is missing a thought_signature in functionCall parts. This is required for tools to work correctly, and missing thought_signature may lead to degraded model performance. Additional data, function call \`default_api:${first.functionCall.name}\` , position ${start + i + 1}. Please refer to https://ai.google.dev/gemini-api/docs/thought-signatures for more details.`];
    }
    const last = c.at(-1);
    if (m.needsText && last.role === "user" && !isAnswer(last) && !last.parts.some((p) => typeof p.text === "string" && p.text.trim())) return [400, "The final user turn must contain non-empty text."];
    if (last.role === "model") return [400, "Model turn prefill is not supported for this model."];
    return null;
  }

  // gemini 3.5 and later answer with nothing when a function response doesn't match its call
  function mismatched(model, body) {
    if (!GEMINI[model].ids) return false;
    const c = body.contents;
    return c.some((x, i) => isAnswer(x) && x.parts.filter((p) => p.functionResponse).some((p, j) => {
      const call = c[i - 1].parts.filter((q) => q.functionCall)[j]?.functionCall;
      return !call || p.functionResponse.id !== call.id || p.functionResponse.name !== call.name;
    }));
  }

  function gRun(model, body, parts) {
    const m = GEMINI[model];
    const t = body.generationConfig?.thinkingConfig || {};
    const level = t.thinkingLevel !== undefined ? String(t.thinkingLevel).toLowerCase() : t.thinkingBudget !== undefined ? null : m.budget ? "low" : m.levels.includes("medium") ? "medium" : "high";
    let think = level ? THINK[level] : t.thinkingBudget === -1 ? THINK.medium : Math.min(t.thinkingBudget, THINK.high);
    const thoughts = parts.filter((p) => p.think).map((p) => p.think).join("");
    if (think) think += tokens(thoughts);
    let budget = (body.generationConfig?.maxOutputTokens ?? Infinity) - think;
    const out = [];
    let cut = budget < 0;
    const sig = () => {
      const s = crypto.randomBytes(48).toString("base64");
      signs.add(s);
      return s;
    };
    if (think && t.includeThoughts && thoughts) for (const c of chunks(thoughts, 20)) out.push({ text: c, thought: true });
    const said = parts.filter((p) => p.text).map((p) => p.text).join("");
    if (said && !cut) {
      let text = said;
      if (tokens(text) > budget) {
        text = text.slice(0, Math.max(0, budget * 4));
        cut = true;
      }
      budget -= tokens(text);
      for (const c of chunks(text, 20)) out.push({ text: c });
    }
    const calls = cut ? [] : parts.filter((p) => p.tool);
    calls.forEach((p, i) => {
      const part = { functionCall: { name: p.tool, args: p.input || {}, ...(m.ids && { id: crypto.randomBytes(4).toString("hex") }) } };
      if (i === 0 && m.signs) part.thoughtSignature = sig();
      out.push(part);
    });
    if (!calls.length && m.signs && think && out.length) out.push({ text: "", thoughtSignature: sig() });
    const said2 = out.filter((p) => !p.thought && p.text).map((p) => p.text).join("");
    return { out, think, said: tokens(said2) + calls.reduce((n, p) => n + tokens(JSON.stringify(p.input || {})) + 4, 0), cut };
  }

  function gUsage(model, body, run) {
    const prefix = JSON.stringify([body.systemInstruction || "", body.tools || [], body.contents]);
    const prompt = tokens(prefix);
    const cached = cache(`g/${model}`, prefix, model.includes("pro") ? 4096 : 1024);
    return {
      promptTokenCount: prompt, candidatesTokenCount: run.said, totalTokenCount: prompt + run.said + run.think,
      ...(cached && { cachedContentTokenCount: cached, cacheTokensDetails: [{ modality: "TEXT", tokenCount: cached }] }),
      ...(run.think && { thoughtsTokenCount: run.think }),
      promptTokensDetails: [{ modality: "TEXT", tokenCount: prompt }],
    };
  }

  function gemini(req, res, body) {
    const key = req.headers["x-goog-api-key"] || new URL(req.url, "http://x").searchParams.get("key");
    if (key !== state.gKey) return res.writeHead(400, { "content-type": "application/json; charset=UTF-8" }).end(JSON.stringify({ error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT", details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_INVALID", domain: "googleapis.com", metadata: { service: "generativelanguage.googleapis.com" } }] } }));
    const path = new URL(req.url, "http://x").pathname.replace(/^\/gemini/, "");
    if (req.method === "GET" && /^\/v1(beta)?\/models$/.test(path)) {
      return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ models: [...Object.keys(GEMINI).map((m) => ({ name: `models/${m}`, version: "001", displayName: m, inputTokenLimit: 1048576, outputTokenLimit: 65536, supportedGenerationMethods: ["generateContent", "countTokens", "createCachedContent", "batchGenerateContent"], thinking: true })), { name: "models/gemini-embedding-001", supportedGenerationMethods: ["embedContent"] }] }));
    }
    const hit = /^\/v1(?:beta)?\/models\/([^:]+):(streamGenerateContent|generateContent)$/.exec(path);
    if (!hit) return gFail(res, 404, "Not found", "NOT_FOUND");
    const [, model, how] = hit;
    const bad = gCheck(model, body);
    if (bad) return gFail(res, bad[0], bad[1], bad[2]);
    const system = (body.systemInstruction?.parts || []).map((p) => p.text).join("");
    const router = /^You route messages/.test(system);
    const lastText = body.contents.at(-1).parts.map((p) => p.text || "").join("");
    const parts = mismatched(model, body) ? [] : router ? [{ text: route(lastText) }] : turn(system, body);
    const run = gRun(model, body, parts);
    const usage = gUsage(model, body, run);
    const finishReason = run.cut ? "MAX_TOKENS" : "STOP";
    const responseId = id("").slice(0, 22);
    const modelVersion = model;
    if (how === "generateContent") {
      const merged = run.out.filter((p) => !p.thought).reduce((a, p) => (p.text !== undefined && a.at(-1)?.text !== undefined && !p.thoughtSignature ? (a.at(-1).text += p.text, a) : [...a, { ...p }]), []);
      return res.writeHead(200, { "content-type": "application/json; charset=UTF-8" }).end(JSON.stringify({ candidates: [{ content: { parts: merged.length ? merged : undefined, role: "model" }, finishReason, index: 0 }], usageMetadata: usage, modelVersion, responseId }));
    }
    res.writeHead(200, { "content-type": "text/event-stream", "x-content-type-options": "nosniff" });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\r\n\r\n`);
    const running = { promptTokenCount: usage.promptTokenCount, totalTokenCount: usage.promptTokenCount, promptTokensDetails: usage.promptTokensDetails };
    if (!run.out.length) send({ candidates: [{ content: { role: "model" }, finishReason, index: 0 }], usageMetadata: usage, modelVersion, responseId });
    run.out.forEach((p, i) => {
      const end = i === run.out.length - 1;
      send({ candidates: [{ content: { parts: [p], role: "model" }, index: 0, ...(end && { finishReason }) }], usageMetadata: end ? usage : { ...running, ...(p.thought ? {} : { thoughtsTokenCount: run.think || undefined }) }, modelVersion, responseId });
    });
    res.end();
  }

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      let body = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        return res.writeHead(400).end("bad json");
      }
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      if (req.url.startsWith("/openai/")) return openai(req, res, body);
      if (req.url.startsWith("/gemini/")) return gemini(req, res, body);
      res.writeHead(404).end();
    });
  });

  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${server.address().port}`;
  return Object.assign(state, { server, url, openaiUrl: url + "/openai/v1", geminiUrl: url + "/gemini" });
}
