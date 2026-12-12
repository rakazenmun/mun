import crypto from "node:crypto";
import * as box from "../box.js";

const caps = new Map();
const sizes = new Map();
const gates = new Map();
const gb = (n) => (n / 1e9).toFixed(1) + " GB";

let cap = 10e9;

export const setCap = (gbs) => (cap = gbs * 1e9);

export const picks = [
  { name: "Qwen Coder", tag: "qwen2.5-coder:7b", size: 4.7e9, note: "Writes code" },
  { name: "Qwen", tag: "qwen3:8b", size: 5.2e9, note: "General work" },
  { name: "Qwen Abliterated", tag: "huihui_ai/qwen3-abliterated:8b", size: 5.2e9, note: "Qwen with its refusals removed" },
  { name: "Granite", tag: "granite4:3b", size: 2.1e9, note: "Small and fast. Runs the router" },
  { name: "DeepSeek R1", tag: "deepseek-r1:8b", size: 5.2e9, note: "Thinks step by step before it answers" },
  { name: "Gemma 3", tag: "gemma3:4b", size: 3.3e9, note: "Reads images" },
];

// working memory grows with the context window
export const need = (size, ctx) => size * (1 + ctx / 16384);

export function ollama(secret, baseURL) {
  const base = typeof baseURL === "function" ? "local:" : (baseURL || "http://localhost:11434").replace(/\/+$/, "");
  const root = typeof baseURL === "function" ? baseURL : async () => base;

  async function call(path, body, signal) {
    const res = await fetch((await root()) + path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json" }, body: body && JSON.stringify(body), signal });
    if (!res.ok) throw Object.assign(new Error(`${res.status} ${await res.text()}`), { status: res.status });
    return res;
  }

  async function loaded() {
    const d = await (await call("/api/ps")).json();
    return (d.models || []).map((m) => ({ name: m.name, size: m.size }));
  }

  async function fits(model, ctx, drop) {
    if (!sizes.has(base + model)) await models();
    const size = sizes.get(base + model);
    if (!size) return;
    const now = (await loaded()).filter((m) => m.name !== model && m.name !== drop);
    const used = now.reduce((t, m) => t + m.size, 0) + process.memoryUsage().rss + box.used();
    const want = need(size, ctx);
    if (used + want <= cap) return;
    const room = cap - used;
    const fit = [...sizes].filter(([id, n]) => id.startsWith(base) && need(n, ctx) <= room).map(([id, n]) => [id.slice(base.length), n]);
    const same = fit.filter(([id]) => id.split(":")[0] === model.split(":")[0]);
    const best = (same.length ? same : fit).sort((a, b) => b[1] - a[1])[0];
    const with_ = now.length ? ` with ${now.map((m) => m.name).join(" and ")} loaded` : "";
    throw new Error(`${model} needs about ${gb(want)}, ${gb(used + want - cap)} more than fits under your ${gb(cap)} memory cap${with_}. ${best ? `Try ${best[0]}, or raise the cap in Settings.` : "Pick a smaller size of it, or raise the cap in Settings."}`);
  }

  async function enter(model) {
    if (!gates.has(base)) gates.set(base, { model: null, loaded: null, count: 0, queue: [] });
    const g = gates.get(base);
    while (g.model && g.model !== model) await new Promise((go) => g.queue.push(go));
    g.model = model;
    g.count++;
    const leave = () => {
      if (--g.count) return;
      g.model = null;
      for (const go of g.queue.splice(0)) go();
    };
    try {
      await fits(model, 4096, g.loaded);
      if (g.loaded && g.loaded !== model) await call("/api/generate", { model: g.loaded, keep_alive: 0 });
      g.loaded = model;
    } catch (err) {
      leave();
      throw err;
    }
    return leave;
  }

  async function info(model) {
    const id = `${base} ${model}`;
    if (!caps.has(id)) {
      const data = await (await call("/api/show", { model })).json();
      caps.set(id, new Set(data.capabilities || ["completion", "tools"]));
    }
    return caps.get(id);
  }

  async function step(args) {
    const leave = await enter(args.model);
    try {
      return await run(args);
    } finally {
      leave();
    }
  }

  async function run(args) {
    const { model, system, history, tools, signal, on, think = "medium" } = args;
    const can = await info(model);
    const seen = can.has("vision") ? history : history.map(({ images, ...m }) => (images ? { ...m, content: `${m.content}\n[${images.length} image${images.length === 1 ? "" : "s"} left out: ${model} can't read images]` } : m));
    const body = { model, messages: [{ role: "system", content: system }, ...seen], stream: true, options: { num_ctx: 4096 } };
    if (can.has("tools")) body.tools = tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.params } }));
    if (can.has("thinking")) body.think = think === "off" ? false : /gpt-oss/.test(model) ? think : true;

    let res;
    try {
      res = await call("/api/chat", body, signal);
    } catch (err) {
      // older ollama has no capabilities list
      const miss = /does not support (tools|thinking)/i.exec(err.message);
      if (err.status !== 400 || !miss) throw err;
      can.delete(miss[1].toLowerCase());
      return run(args);
    }

    const msg = { role: "assistant", content: "" };
    const calls = [];
    let usage = {};
    let last = null;
    let buf = "";
    for await (const part of res.body.pipeThrough(new TextDecoderStream())) {
      buf += part;
      const lines = buf.split("\n");
      buf = lines.pop();
      for (const line of lines.filter(Boolean)) {
        const d = JSON.parse(line);
        if (d.error) throw new Error(d.error);
        const m = d.message || {};
        if (m.thinking) {
          if (last !== "thinking") on("break");
          on("thinking", m.thinking);
          msg.thinking = (msg.thinking || "") + m.thinking;
          last = "thinking";
        }
        if (m.content) {
          if (body.tools && last !== "text") on("break");
          if (body.tools) on("text", m.content);
          msg.content += m.content;
          last = "text";
        }
        for (const c of m.tool_calls || []) {
          on("break");
          last = null;
          calls.push({ id: c.id || "call_" + crypto.randomBytes(4).toString("hex"), name: c.function.name, input: c.function.arguments || {} });
        }
        if (d.done) usage = d;
      }
    }

    if (calls.length) msg.tool_calls = calls.map((c) => ({ function: { name: c.name, arguments: c.input } }));
    history.push(msg);
    return {
      calls,
      stop: calls.length ? "tool_use" : "end_turn",
      reply: body.tools ? "" : msg.content.trim(),
      notools: !body.tools,
      usage: { input: usage.prompt_eval_count || 0, output: usage.eval_count || 0 },
    };
  }

  function addUser(history, text, images = []) {
    const msg = { role: "user", content: text };
    if (images.length) msg.images = images.map((i) => i.data);
    history.push(msg);
  }

  function addResults(history, results) {
    for (const r of results) history.push({ role: "tool", content: r.output, tool_name: r.name });
  }

  async function ask({ model, system, text, max = 16, schema }) {
    const can = await info(model);
    const body = { model, messages: [{ role: "system", content: system }, { role: "user", content: text }], stream: false, keep_alive: -1, options: { num_ctx: 4096, num_predict: max } };
    if (can.has("thinking")) body.think = false;
    if (schema) body.format = schema;
    if (!(await loaded()).some((m) => m.name === model)) await fits(model, 4096);
    const d = await (await call("/api/chat", body)).json();
    return { text: d.message?.content || "", usage: { input: d.prompt_eval_count || 0, output: d.eval_count || 0 } };
  }

  async function pull(model, on) {
    const res = await call("/api/pull", { model, stream: true });
    let buf = "";
    for await (const part of res.body.pipeThrough(new TextDecoderStream())) {
      buf += part;
      const lines = buf.split("\n");
      buf = lines.pop();
      for (const line of lines.filter(Boolean)) {
        const d = JSON.parse(line);
        if (d.error) throw new Error(d.error);
        on(d);
      }
    }
  }

  async function models() {
    const d = await (await call("/api/tags")).json();
    for (const m of d.models || []) sizes.set(base + m.name, m.size);
    return (d.models || []).map((m) => m.name);
  }

  async function memory() {
    const list = await loaded();
    return { models: list, ollama: list.reduce((t, m) => t + m.size, 0) };
  }

  async function trim() {
    const list = (await loaded()).sort((a, b) => b.size - a.size);
    let used = list.reduce((t, m) => t + m.size, 0) + process.memoryUsage().rss + box.used();
    for (const m of list) {
      if (used <= cap) break;
      await call("/api/generate", { model: m.name, keep_alive: 0 });
      if (gates.get(base)?.loaded === m.name) gates.get(base).loaded = null;
      used -= m.size;
    }
  }

  return { step, ask, addUser, addResults, models, pull, memory, trim };
}
