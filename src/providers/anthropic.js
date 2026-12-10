import Anthropic from "@anthropic-ai/sdk";

const noThinking = new Set();

export function anthropic(secret, baseURL) {
  const client = new Anthropic({ apiKey: secret, baseURL: baseURL || "https://api.anthropic.com" });

  async function step({ model, system, history, tools, signal, on }) {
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
      // older models reject adaptive thinking so retry once without it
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

  function addUser(history, text) {
    const last = history.at(-1);
    if (last?.role === "user") {
      if (typeof last.content === "string") last.content = [{ type: "text", text: last.content }];
      last.content.push({ type: "text", text });
    } else history.push({ role: "user", content: [{ type: "text", text }] });
  }

  function addResults(history, results) {
    history.push({
      role: "user",
      content: results.map((r) => ({ type: "tool_result", tool_use_id: r.id, content: r.output, is_error: r.isError || undefined })),
    });
  }

  async function models() {
    const list = [];
    for await (const m of client.models.list()) list.push(m.id);
    return list;
  }

  return { step, addUser, addResults, models };
}
