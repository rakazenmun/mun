import OpenAI from "openai";

const noReasoning = new Set();
const noEffort = new Set();
const levels = { off: "none", low: "low", medium: "medium", high: "high" };

export function openai(secret, baseURL) {
  const client = new OpenAI({ apiKey: secret, baseURL: baseURL || "https://api.openai.com/v1" });

  async function step(args) {
    const { model, system, history, tools, signal, on, think = "medium", cacheKey, effort = levels[think] } = args;
    const body = {
      model,
      instructions: system,
      input: history,
      tools: tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.params, strict: false })),
      stream: true,
    };
    if (cacheKey) body.prompt_cache_key = cacheKey;
    if (!noReasoning.has(model)) body.reasoning = noEffort.has(model) ? { summary: "auto" } : { summary: "auto", effort };

    let done;
    try {
      const stream = await client.responses.create(body, { signal });
      for await (const ev of stream) {
        if (ev.type === "response.output_item.added" || ev.type === "response.reasoning_summary_part.added") on("break");
        else if (ev.type === "response.reasoning_summary_text.delta") on("thinking", ev.delta);
        else if (ev.type === "response.output_text.delta") on("text", ev.delta);
        else if (ev.type === "response.completed" || ev.type === "response.incomplete") done = ev.response;
        else if (ev.type === "response.failed") throw new Error(ev.response?.error?.message || "OpenAI run failed");
        else if (ev.type === "error") throw new Error(ev.message || "OpenAI stream error");
      }
    } catch (err) {
      if (err instanceof OpenAI.BadRequestError && body.reasoning?.effort && /effort/i.test(err.message)) {
        if (effort === "none") return step({ ...args, effort: "minimal" });
        if (effort === "minimal") return step({ ...args, effort: "low" });
        noEffort.add(model);
        return step(args);
      }
      // non reasoning models reject the reasoning field
      if (err instanceof OpenAI.BadRequestError && body.reasoning && /reasoning/i.test(err.message)) {
        noReasoning.add(model);
        return step(args);
      }
      throw err;
    }
    if (!done) throw new Error("OpenAI stream ended early");

    history.push(...done.output);
    const calls = done.output
      .filter((o) => o.type === "function_call")
      .map((o) => {
        let input;
        try {
          input = JSON.parse(o.arguments || "{}");
        } catch {
          input = null;
        }
        return { id: o.call_id, name: o.name, input };
      });
    return {
      calls,
      stop: done.status,
      usage: { input: done.usage?.input_tokens || 0, cached: done.usage?.input_tokens_details?.cached_tokens || 0, output: done.usage?.output_tokens || 0 },
    };
  }

  function addUser(history, text, images = []) {
    if (!images.length) return history.push({ role: "user", content: text });
    history.push({ role: "user", content: [{ type: "input_text", text }, ...images.map((i) => ({ type: "input_image", image_url: `data:${i.type};base64,${i.data}` }))] });
  }

  function addResults(history, results) {
    for (const r of results) history.push({ type: "function_call_output", call_id: r.id, output: r.output });
  }

  async function ask({ model, system, text }) {
    const body = { model, instructions: system, input: text, max_output_tokens: 200 };
    if (!noReasoning.has(model)) body.reasoning = { effort: "minimal" };
    let res;
    try {
      res = await client.responses.create(body);
    } catch (err) {
      if (!(err instanceof OpenAI.BadRequestError) || !body.reasoning) throw err;
      delete body.reasoning;
      res = await client.responses.create(body);
    }
    return { text: res.output_text || "", usage: { input: res.usage?.input_tokens || 0, output: res.usage?.output_tokens || 0 } };
  }

  async function models() {
    const list = [];
    for await (const m of client.models.list()) list.push(m.id);
    return list.filter((id) => /^(gpt|o\d|chatgpt)/.test(id));
  }

  return { step, ask, addUser, addResults, models };
}
