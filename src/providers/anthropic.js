import Anthropic from "@anthropic-ai/sdk";

const noThinking = new Set();

export function anthropic(secret, baseURL) {
  const client = new Anthropic({ apiKey: secret, baseURL: baseURL || "https://api.anthropic.com" });

  async function step({ model, system, history, tools, signal, on }, retried = false) {
    const body = {
      model,
      max_tokens: 32000,
      system,
      messages: history,
      tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.params, eager_input_streaming: true })),
    };
    if (!noThinking.has(model)) body.thinking = { type: "adaptive", display: "summarized" };

    let stream;
    try {
      stream = client.messages.stream(body, { signal });
      for await (const ev of stream) {
        if (ev.type === "content_block_start") on("break");
        else if (ev.type === "content_block_delta" && ev.delta.type === "thinking_delta") on("thinking", ev.delta.thinking);
        else if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") on("text", ev.delta.text);
      }
    } catch (err) {
      if (err instanceof Anthropic.BadRequestError && /signature/i.test(err.message) && !retried) {
        dropThinking(history);
        return step({ model, system, history, tools, signal, on }, true);
      }
      if (err instanceof Anthropic.BadRequestError && body.thinking && /thinking/i.test(err.message)) {
        noThinking.add(model);
        return step({ model, system, history, tools, signal, on });
      }
      throw err;
    }

    const msg = await stream.finalMessage();
    history.push({ role: "assistant", content: msg.content });
    const calls = msg.content.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, name: b.name, input: b.input }));
    const u = msg.usage || {};
    return {
      calls,
      stop: msg.stop_reason,
      usage: { input: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), output: u.output_tokens || 0 },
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
    const parts = [...images.map((i) => ({ type: "image", source: { type: "base64", media_type: i.type, data: i.data } })), { type: "text", text }];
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

  async function ask({ model, system, text }) {
    const msg = await client.messages.create({ model, max_tokens: 16, system, messages: [{ role: "user", content: text }] });
    const u = msg.usage || {};
    return { text: msg.content.filter((b) => b.type === "text").map((b) => b.text).join(""), usage: { input: u.input_tokens || 0, output: u.output_tokens || 0 } };
  }

  async function models() {
    const list = [];
    for await (const m of client.models.list()) list.push(m.id);
    return list;
  }

  return { step, ask, addUser, addResults, models };
}
