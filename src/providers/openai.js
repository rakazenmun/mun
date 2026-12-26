let OpenAI;
const load = async () => (OpenAI ||= (await import("openai")).default);

const noReasoning = new Set();
const noEffort = new Set();
const quick = new Map();
const lower = new Map();
const levels = { off: "none", low: "low", medium: "medium", high: "high" };
// the real message is like Unsupported value: 'none' is not supported with the 'gpt-6.2-sol' model and never says effort
const badEffort = (err) => err instanceof OpenAI.BadRequestError && (err.param === "reasoning.effort" || /effort|unsupported value: '(none|minimal|low|medium|high|xhigh)'/i.test(err.message));

const fail = (r) => Object.assign(new Error(r?.error?.message || "OpenAI run failed"), { code: r?.error?.code, status: { subscription_sharing_usage_limit_exceeded: 429, subscription_sharing_usage_unavailable: 503, subscription_sharing_user_unavailable: 503 }[r?.error?.code] });

const tally = (u) => ({ input: u?.input_tokens || 0, cached: u?.input_tokens_details?.cached_tokens || 0, written: u?.input_tokens_details?.cache_write_tokens || 0, output: u?.output_tokens || 0 });

export function openai(secret, baseURL, plan, heard = () => {}) {
  const base = baseURL || "https://api.openai.com/v1";
  const reach = async (...a) => {
    const res = await fetch(...a);
    heard(res.headers);
    return res;
  };
  let made;
  async function connect() {
    await load();
    return plan ? new OpenAI({ apiKey: await plan.token(), baseURL: base }) : (made ||= new OpenAI({ apiKey: secret || "none", baseURL: base, fetch: reach }));
  }

  async function step(args) {
    const { model, system, history, tools, signal, on, think = "medium", cacheKey } = args;
    const effort = args.effort || lower.get(`${model}/${levels[think]}`) || levels[think];
    const body = {
      model,
      instructions: system,
      input: history,
      tools: tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.params, strict: false })),
      stream: true,
    };
    if (plan) Object.assign(body, { store: false, include: ["reasoning.encrypted_content"], tools: body.tools.length ? [{ type: "namespace", name: "mun", description: "Tools for working in the agent's folder and talking to the others.", tools: body.tools }] : [] });
    if (cacheKey) body.prompt_cache_key = cacheKey;
    if (!noReasoning.has(model)) body.reasoning = noEffort.has(model) ? { summary: "auto" } : { summary: "auto", effort };

    let done;
    try {
      const client = await connect();
      const stream = await client.responses.create(body, { signal });
      for await (const ev of stream) {
        if (ev.type === "response.output_item.added" || ev.type === "response.reasoning_summary_part.added") on("break");
        else if (ev.type === "response.reasoning_summary_text.delta") on("thinking", ev.delta);
        else if (ev.type === "response.output_text.delta") on("text", ev.delta);
        else if (ev.type === "response.completed" || ev.type === "response.incomplete") {
          done = ev.response;
          break;
        } else if (ev.type === "response.failed") throw fail(ev.response);
        else if (ev.type === "error") throw new Error(ev.message || "OpenAI stream error");
      }
    } catch (err) {
      if (body.reasoning?.effort && badEffort(err)) {
        // gpt-6.2 rejects none and gpt-6.1 sol rejects minimal too so the step down is kept for the next step
        const next = { none: "minimal", minimal: "low" }[effort];
        if (next) {
          lower.set(`${model}/${levels[think]}`, next);
          return step({ ...args, effort: next });
        }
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

    history.push(...(plan ? done.output.map(({ id, status, ...o }) => (o.type === "reasoning" ? { id, ...o } : o)) : done.output));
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
      stop: done.incomplete_details?.reason === "max_output_tokens" ? "length" : done.status,
      usage: tally(done.usage),
    };
  }

  function addUser(history, text, images = []) {
    if (!images.length) return history.push({ role: "user", content: text });
    history.push({ role: "user", content: [{ type: "input_text", text }, ...images.map((i) => (i.type === "application/pdf" ? { type: "input_file", filename: i.name, file_data: `data:${i.type};base64,${i.data}` } : { type: "input_image", image_url: `data:${i.type};base64,${i.data}` }))] });
  }

  function addResults(history, results) {
    for (const r of results) history.push({ type: "function_call_output", call_id: r.id, output: r.output });
  }

  function addReply(history, text, calls) {
    if (text) history.push({ role: "assistant", content: text });
    for (const c of calls) history.push({ type: "function_call", call_id: c.id, name: c.name, arguments: JSON.stringify(c.input), ...(plan && { namespace: "mun" }) });
  }

  function own(m) {
    if (m.type === "reasoning") return !!m.encrypted_content === !!plan;
    if (plan ? m.id : m.namespace) return false;
    if (m.type) return true;
    return Object.keys(m).every((k) => ["role", "content"].includes(k)) && m.role !== "tool" && (typeof m.content === "string" || !!m.content?.every((b) => /^(input_|output_|refusal)/.test(b.type)));
  }

  async function ask({ model, system, text, max = 16, schema, signal }) {
    if (plan) {
      const client = await connect();
      const body = { model, instructions: system, input: [{ role: "user", content: text }], store: false, stream: true };
      // the plan's default reasoning spent hundreds of tokens on each router pick
      if (quick.get(model) !== "off") body.reasoning = { effort: quick.get(model) || "none" };
      let stream;
      try {
        stream = await client.responses.create(body, { signal });
      } catch (err) {
        if (!body.reasoning || !(badEffort(err) || (err instanceof OpenAI.BadRequestError && /reasoning/i.test(err.message)))) throw err;
        quick.set(model, { none: "minimal", minimal: "low" }[body.reasoning.effort] || "off");
        return ask({ model, system, text, max, schema, signal });
      }
      let out = "";
      let usage = {};
      for await (const ev of stream) {
        if (ev.type === "response.output_text.delta") out += ev.delta;
        else if (ev.type === "response.completed") usage = ev.response.usage || {};
        else if (ev.type === "response.failed") throw fail(ev.response);
      }
      return { text: out, usage: tally(usage) };
    }
    const body = { model, instructions: system, input: text, max_output_tokens: Math.max(200, max) };
    if (schema) body.text = { format: { type: "json_schema", name: "answer", schema, strict: true } };
    if (!noReasoning.has(model) && quick.get(model) !== "off") body.reasoning = { effort: quick.get(model) || "minimal" };
    let res;
    try {
      res = await (await connect()).responses.create(body, { signal });
    } catch (err) {
      if (!(err instanceof OpenAI.BadRequestError) || !body.reasoning) throw err;
      // dropping reasoning left the model on medium and the router's answer could run out of tokens
      quick.set(model, (badEffort(err) && !/unsupported parameter/i.test(err.message) && { none: "minimal", minimal: "low" }[body.reasoning.effort]) || "off");
      return ask({ model, system, text, max, schema, signal });
    }
    return { text: res.output_text || "", usage: tally(res.usage) };
  }

  async function models() {
    if (plan) {
      const res = await fetch(`${base}/models`, { headers: { authorization: `Bearer ${await plan.token()}` } });
      if (!res.ok) throw Object.assign(new Error(`ChatGPT models: ${res.status} ${await res.text()}`), { status: res.status });
      const body = await res.json();
      return (body.models || []).filter((m) => m.visibility === "list").map((m) => m.slug);
    }
    const client = await connect();
    const list = [];
    for await (const m of client.models.list()) list.push(m.id);
    return list.filter((id) => /^(gpt|o\d|chatgpt)/.test(id));
  }

  return { step, ask, addUser, addResults, addReply, own, models };
}
