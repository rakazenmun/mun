import { declined } from "./most.js";
import { refused } from "./blind.js";
import { patient } from "./patient.js";

let Anthropic;
const load = async () => (Anthropic ||= (await import("@anthropic-ai/sdk")).default);

const noThinking = new Set();
const noAdaptive = new Set();
const noOff = new Set();
const noEffort = new Set();
const noFormat = new Set();
const budgets = { low: 2048, medium: 8192, high: 16000 };

function learn(err, body) {
  if (!(err instanceof Anthropic.BadRequestError)) return false;
  const add = (set) => !!set.add(body.model);
  if (body.output_config?.format && /format|schema/i.test(err.message)) return add(noFormat);
  if (body.output_config?.effort && /effort|output_config/i.test(err.message)) return add(noEffort);
  if (body.thinking?.type === "disabled" && /thinking|disabled/i.test(err.message)) return add(noOff);
  if (body.thinking?.type === "adaptive" && /thinking|adaptive/i.test(err.message)) return add(noAdaptive);
  return !!body.thinking && /thinking|budget/i.test(err.message) && add(noThinking);
}

const fields = ["role", "content"];
const own = (m) => Object.keys(m).every((k) => fields.includes(k)) && m.role !== "tool" && !!m.content && (typeof m.content === "string" || m.content.every((b) => !/^(input_|output_|refusal|image_url)/.test(b.type)));

const filled = (history) => history.map((m) => (Array.isArray(m.content) ? { ...m, content: m.content.filter((b) => b.type !== "text" || b.text) } : m)).filter((m) => m.content.length);

export function anthropic(secret, baseURL, heard = () => {}) {
  const reach = async (...a) => {
    const res = await fetch(...a);
    heard(res.headers);
    return patient(res);
  };
  let made;
  const connect = async () => (made ||= new (await load())({ apiKey: secret, baseURL: baseURL || "https://api.anthropic.com", fetch: reach }));

  async function step(args, retried = false) {
    const { model, system, history, tools, signal, on, think = "medium" } = args;
    const keep = { cache_control: { type: "ephemeral" } };
    // teammates send the same tools up to here, so a company reads them once for the whole team
    const both = tools.findIndex((t) => t.name === "send_message") - 1;
    const body = {
      model,
      max_tokens: 32000,
      ...keep,
      system: [{ type: "text", text: system, ...keep }],
      messages: filled(history),
      tools: tools.map((t, i) => ({ name: t.name, description: t.description, input_schema: t.params, eager_input_streaming: true, ...(i === both && keep) })),
    };
    if (think === "off" && !noOff.has(model)) body.thinking = { type: "disabled" };
    else if (!noAdaptive.has(model)) body.thinking = { type: "adaptive", display: "summarized" };
    else if (!noThinking.has(model) && budgets[think]) body.thinking = { type: "enabled", budget_tokens: budgets[think] };
    if (!noEffort.has(model)) body.output_config = { effort: think === "off" ? "low" : think };

    const client = await connect();
    let last;
    const watched = (...a) => reach(...a).catch((err) => {
      last = err;
      throw err;
    });
    let stream;
    try {
      stream = client.withOptions({ fetch: watched }).messages.stream(body, { signal });
      for await (const ev of stream) {
        if (ev.type === "content_block_start") on("break");
        else if (ev.type === "content_block_delta" && ev.delta.type === "thinking_delta") on("thinking", ev.delta.thinking);
        else if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") on("text", ev.delta.text);
      }
    } catch (err) {
      // a connection that drops right after the last word still gave a whole answer
      if (stream?.receivedMessages.length && !signal?.aborted) return finish(history, stream.receivedMessages.at(-1));
      if (err instanceof Anthropic.BadRequestError && /signature/i.test(err.message) && !retried) {
        dropThinking(history);
        return step(args, true);
      }
      if ((err instanceof Anthropic.BadRequestError || err.status === 413) && refused(err, history, body.messages)) return step(args, retried);
      if (learn(err, body)) return step(args, retried);
      if (err instanceof Anthropic.APIConnectionTimeoutError) err.cause ??= last;
      throw err;
    }

    return finish(history, await stream.finalMessage());
  }

  function finish(history, msg) {
    if (msg.stop_reason === "refusal") throw declined(msg.stop_details?.explanation);
    history.push({ role: "assistant", content: msg.content });
    const calls = msg.content.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, name: b.name, input: b.input }));
    // the library fills in a call that was cut, and the agent was told it forgot the text and wrote it all again
    if (["max_tokens", "model_context_window_exceeded"].includes(msg.stop_reason) && msg.content.at(-1)?.type === "tool_use") calls.at(-1).input = null;
    const u = msg.usage || {};
    return {
      calls,
      stop: ["max_tokens", "model_context_window_exceeded"].includes(msg.stop_reason) ? "length" : msg.stop_reason,
      usage: { input: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), cached: u.cache_read_input_tokens || 0, written: u.cache_creation_input_tokens || 0, output: u.output_tokens || 0 },
    };
  }

  function dropThinking(history) {
    for (const m of history) {
      if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
      m.content = m.content.filter((b) => b.type !== "thinking" && b.type !== "redacted_thinking");
      if (!m.content.length) m.content = [{ type: "text", text: "..." }];
    }
  }

  function addUser(history, text, images = []) {
    const parts = [...images.map((i) => ({ type: i.type === "application/pdf" ? "document" : "image", source: { type: "base64", media_type: i.type, data: i.data } })), { type: "text", text }];
    const last = history.at(-1);
    if (last?.role === "user") {
      if (typeof last.content === "string") last.content = [{ type: "text", text: last.content }];
      last.content.push(...parts);
    } else history.push({ role: "user", content: parts });
  }

  function addResults(history, results) {
    history.push({
      role: "user",
      content: results.map((r) => ({ type: "tool_result", tool_use_id: r.id, content: r.output, is_error: r.isError || undefined })),
    });
  }

  function addReply(history, text, calls) {
    history.push({ role: "assistant", content: [...(text ? [{ type: "text", text }] : []), ...calls.map((c) => ({ type: "tool_use", ...c }))] });
  }

  async function ask(args) {
    const { model, system, text, max = 16, schema, signal } = args;
    const client = await connect();
    const body = { model, max_tokens: max + 4000, system, messages: [{ role: "user", content: text }] };
    if (!noOff.has(model)) body.thinking = { type: "disabled" };
    const how = { ...(!noEffort.has(model) && { effort: "low" }), ...(schema && !noFormat.has(model) && { format: { type: "json_schema", schema } }) };
    if (Object.keys(how).length) body.output_config = how;
    let msg;
    try {
      msg = await client.messages.create(body, { signal });
    } catch (err) {
      if (learn(err, body)) return ask(args);
      throw err;
    }
    const u = msg.usage || {};
    return { text: msg.content.filter((b) => b.type === "text").map((b) => b.text).join(""), usage: { input: u.input_tokens || 0, output: u.output_tokens || 0 } };
  }

  async function models() {
    const client = await connect();
    const list = [];
    for await (const m of client.models.list()) list.push(m.id);
    return list;
  }

  return { step, ask, addUser, addResults, addReply, own, models };
}
