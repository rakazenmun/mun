import crypto from "node:crypto";
import * as box from "../box.js";
import { circles, once, lines, meter, whole } from "./most.js";
import { mend } from "./mend.js";
import { untold } from "../output.js";
import { refused, unseen } from "./blind.js";

const caps = new Map();
const ctxs = new Map();
const tight = new Map();
const sizes = new Map();
const gates = new Map();
const counts = new WeakMap();
const pinned = new Map();
const gb = (n) => (n / 1e9).toFixed(1) + " GB";

let cap = 10e9;

export const setCap = (gbs) => (cap = gbs * 1e9);

// fetch gives up after 5 minutes with no headers or no new bytes
const late = (err) => err?.cause?.code || err?.code || "";

function slow(err, minutes = 5) {
  const code = late(err);
  if (!/UND_ERR_(HEADERS|BODY)_TIMEOUT/.test(code)) return err;
  return Object.assign(new Error(`Ollama sent nothing for ${minutes} minutes (${code})`), { code: "timeout", minutes, cause: err });
}

function line(g, model, signal) {
  return new Promise((go, fail) => {
    const me = { model };
    const quit = () => {
      const i = g.queue.indexOf(me);
      if (i < 0) return;
      g.queue.splice(i, 1);
      fail(signal.reason);
    };
    me.go = () => {
      signal?.removeEventListener("abort", quit);
      go();
    };
    if (signal?.aborted) return fail(signal.reason);
    signal?.addEventListener("abort", quit, { once: true });
    g.queue.push(me);
  });
}

// the loaded model goes again before a swap but only 3 times past someone older so nobody waits forever
function next(g) {
  if (!g.queue.length) return (g.busy = false);
  const j = g.skips < 3 ? g.queue.findIndex((w) => w.model === g.loaded) : -1;
  const i = j > 0 ? j : 0;
  g.skips = i ? g.skips + 1 : 0;
  g.queue.splice(i, 1)[0].go();
}

const dropped = (err) => /max retries|reset|eof|timeout|timed out|no such host|unreachable|refused|deadline|broken pipe|terminated|fetch failed|network|temporar|stalled/i.test(String(err?.message || err) + String(err?.cause?.message || ""));

// some models write their tool call as text so ollama never parses it
export const marks = ["{", "[", "```", "<tool_call>"];

function blocks(s) {
  const out = [];
  let work = 0;
  for (let i = 0; i < s.length && work < 1e8; i++) {
    if (s[i] !== "{" && s[i] !== "[") continue;
    let depth = 0;
    let str = false;
    for (let j = i; j < s.length; j++) {
      work++;
      const c = s[j];
      if (str) {
        if (c === "\\") j++;
        else if (c === '"') str = false;
      } else if (c === '"') str = true;
      else if (c === "{" || c === "[") depth++;
      else if (c === "}" || c === "]") {
        if (--depth) continue;
        try {
          out.push({ at: i, end: j + 1, value: JSON.parse(s.slice(i, j + 1)) });
          i = j;
        } catch {}
        break;
      }
    }
  }
  return out;
}

// llama 3.2 1b once wrote " Parameters" so its message went out empty
function args(v) {
  const k = Object.keys(v).find((k) => /^(arguments|parameters|args|input)$/i.test(k.trim()));
  if (k) return v[k];
  const { name, type, ...rest } = v;
  return rest;
}

// small models go on to write the next chat turn themselves
const ends = ["\n[chat]", "\n[user]", "\n[agents]", "\n[result]"];

// ollama checks stop words inside the thinking too so a qwen3 that quoted a [chat] line ended with nothing. mun cuts the answer itself
export function cut(s) {
  const at = Math.min(...ends.map((e) => s.indexOf(e)).filter((i) => i >= 0));
  if (Number.isFinite(at)) return { text: s.slice(0, at), done: true, safe: at };
  let safe = s.length;
  for (const e of ends) for (let n = Math.min(e.length - 1, s.length); n > 0; n--) if (s.endsWith(e.slice(0, n))) { safe = Math.min(safe, s.length - n); break; }
  return { text: s, done: false, safe };
}

export function teller(say, { hold, whole }) {
  let tail = "";
  let head = "";
  const t = { text: "", held: hold ? "" : null, shown: 0, done: false };
  t.add = (s) => {
    if (t.done) return;
    const at = t.text.length - tail.length;
    const fresh = tail + s;
    const c = whole ? { done: false, safe: fresh.length } : cut(fresh);
    tail = fresh.slice(c.safe);
    t.done = c.done;
    t.text = c.done ? (t.text + s).slice(0, at + c.safe) : t.text + s;
    if (head.length < 20) head = (head + s).trimStart().slice(0, 20);
    if (t.held !== null && (!head || marks.some((x) => head.startsWith(x) || x.startsWith(head)))) return (t.held = t.text);
    t.held = null;
    const end = at + c.safe;
    if (end > t.shown) say(t.shown === at ? fresh.slice(0, c.safe) : t.text.slice(t.shown, end));
    t.shown = end;
  };
  return t;
}

const said = new Set(["user", "chat", "agents", "result", "assistant", "you"]);

export function untag(text, names) {
  let s = untold(text);
  for (;;) {
    const m = s.match(/^\s*\[([A-Za-z_]\w*)\b[^\]\n]*\]\s*/);
    if (!m || !(names.has(m[1]) || said.has(m[1].toLowerCase()))) return s;
    s = s.slice(m[0].length);
    if (m[1].toLowerCase() === "chat") s = s.replace(/^[\w .-]+ to [\w .-]+:\s*/, "");
  }
}

const plain = { True: true, False: false, None: null, true: true, false: false, null: null };
const bare = (s) => s.replace(/\\(n|t|r|"|'|\\)/g, (m, c) => ({ n: "\n", t: "\t", r: "\r" })[c] || c);

function pythons(s, names) {
  const out = [];
  let n = 0;
  for (const m of s.matchAll(/^[ \t]*([A-Za-z_]\w*)\(/gm)) {
    if (names.has(m[1]) && ++n > 50) break;
    if (!names.has(m[1]) || (out.length && m.index < out.at(-1).end)) continue;
    const arg = /\s*([A-Za-z_]\w*)\s*=\s*(?:("""|'''|"|')([\s\S]*?)\2(?=\s*(?:,\s*[A-Za-z_]\w*\s*=|,?\s*\)\s*(?:$|\n|`)))|(-?\d+(?:\.\d+)?|True|False|None|true|false|null)(?=\s*[,)]))\s*,?/y;
    const input = {};
    let at = (arg.lastIndex = m.index + m[0].length);
    for (let a; (a = arg.exec(s)); at = arg.lastIndex) input[a[1]] = a[4] === undefined ? bare(a[3]) : a[4] in plain ? plain[a[4]] : Number(a[4]);
    const end = /\s*\)/y;
    end.lastIndex = at;
    if (end.test(s) && Object.keys(input).length) out.push({ at: m.index, end: end.lastIndex, name: m[1], input });
  }
  return out;
}

export function textCalls(text, names) {
  const found = [];
  let rest = String(text);
  const py = pythons(rest, names);
  for (const b of [...blocks(rest).filter((b) => !py.some((p) => b.at < p.end && b.end > p.at)), ...py].sort((a, b) => b.at - a.at)) {
    if (b.name) {
      found.unshift({ id: "call_" + crypto.randomBytes(4).toString("hex"), name: b.name, input: b.input });
      rest = rest.slice(0, b.at) + rest.slice(b.end);
      continue;
    }
    // some write the tool name first, like write_file: {"path": ...}
    const before = rest.slice(0, b.at).match(/([A-Za-z_]\w*)\s*[:(]?\s*$/);
    const quoted = (at) => /[^\s`]/.test(rest.slice(rest.lastIndexOf("\n", at - 1) + 1, at).replace(/<tool_call>|\[TOOL_REQUEST\]|```\w*/g, "")) && { quoted: true };
    if (before && names.has(before[1]) && b.value && typeof b.value === "object" && !Array.isArray(b.value) && !names.has(b.value.name)) {
      const end = rest.slice(b.end).match(/^\s*\)/)?.[0].length || 0;
      found.unshift({ id: "call_" + crypto.randomBytes(4).toString("hex"), name: before[1], input: b.value, ...quoted(b.at - before[0].length) });
      rest = rest.slice(0, b.at - before[0].length) + rest.slice(b.end + end);
      continue;
    }
    const list = (Array.isArray(b.value) ? b.value : [b.value]).map((v) => v?.function || v);
    if (!list.length || !list.every((v) => names.has(v?.name))) continue;
    const got = list.map((v) => {
      let input = args(v) ?? {};
      if (typeof input === "string") {
        try {
          input = JSON.parse(input);
        } catch {
          input = {};
        }
      }
      return { id: "call_" + crypto.randomBytes(4).toString("hex"), name: v.name, input, ...quoted(b.at) };
    });
    found.unshift(...got);
    rest = rest.slice(0, b.at) + rest.slice(b.end);
  }
  if (!found.length) return null;
  rest = rest.replace(/<\/?tool_call>|\[(END_)?TOOL_REQUEST\]/g, "").replace(/```\w*\s*```/g, "").replace(/```\w*\s*$/, "").trim();
  return { calls: found, rest };
}

// a model with no tool support gets the tools in words and answers with json that textCalls reads
export function spell(tools) {
  const list = tools.map((t) => {
    const need = new Set(t.params?.required || []);
    const args = Object.keys(t.params?.properties || {}).map((k) => (need.has(k) ? k : `${k}?`));
    return `- ${t.name}(${args.join(", ")}): ${t.description}`;
  });
  return `You can use these tools. To use one, reply with only a JSON object like {"name": "read_file", "arguments": {"path": "notes.txt"}} and nothing else. mun runs it and sends back what happened as a [result] message. Use one tool per reply. Arguments with ? can be left out.\n${list.join("\n")}`;
}

const shape = (tools) => ({ anyOf: tools.map((t) => ({ type: "object", properties: { name: { type: "string", enum: [t.name] }, arguments: { type: "object", properties: {}, ...t.params } }, required: ["name", "arguments"] })) });

const tame = (text) => String(text).replace(/^(?=\[(?:chat|test|agents|attached|debate|summary|screen|result|mun)\])/gim, "  ");

// its chat template has no place for tool calls or results, so they go in as plain turns
export function flat(history) {
  const out = [];
  for (const m of history) {
    if (m.role === "assistant" && m.tool_calls?.length) {
      const calls = m.tool_calls.map((c) => JSON.stringify({ name: c.function.name, arguments: c.function.arguments }));
      out.push({ role: "assistant", content: [m.content, ...calls].filter(Boolean).join("\n") });
    } else if (m.role === "tool") {
      const text = `[result] ${m.tool_name}:\n${tame(m.content)}`;
      if (out.at(-1)?.role === "user" && out.at(-1).tool) out.at(-1).content += `\n\n${text}`;
      else out.push({ role: "user", content: text, tool: true });
    } else out.push(m);
  }
  return out.map(({ tool, ...m }) => m);
}

// working memory grows with the context window
export const need = (size, ctx, kv) => (kv ? size + kv * ctx + 3e8 : size * (1 + ctx / 16384));

// context sizes come in a few steps because ollama reloads the model when num_ctx changes
const steps = [8192, 16384, 32768];
const BRIEF = 1500;
// without an end it stayed in the memory of someone's own ollama long after mun was closed
const KEEP = "30m";
// ollama falls back to 0.8, which makes a small model slip in code and file names
const COOL = 0.2;
const PUSHED = 4000;
// broken calls from ministral come back as a bare json error, and from lfm as an xml one
const garbled = /error parsing tool call|invalid character .+ (?:after|looking for|in) |unexpected end of JSON|XML syntax error|expected element type|failed to parse/i;
// granite 4.2 takes tools or a fixed shape and never both
const fixed = /response_format|json_schema/i;
// a small model argued with itself for 15 minutes in a fix and never changed a line
const TALK = 3000;
const chats = new Set(["send_message", "remember", "forget", "offer_rule", "make_agent", "add_task", "update_task", "list_tasks"]);
const LONG = 24576;
const THINK = { low: 4000, medium: 20000 };
const PIC = " ".repeat(3000);

export function room(chars, most = 32768) {
  const want = Math.ceil(chars / 3) + 4096;
  return Math.min(steps.find((n) => n >= want) || steps.at(-1), most);
}

const fields = ["role", "content", "images", "thinking", "tool_calls", "tool_name"];
const own = (m) => typeof m.content === "string" && Object.keys(m).every((k) => fields.includes(k));

export function ollama(secret, baseURL) {
  const base = typeof baseURL === "function" ? "local:" : (baseURL || "http://localhost:11434").replace(/\/+$/, "");
  const root = typeof baseURL === "function" ? baseURL : async () => base;

  // a slow computer can need longer than 5 minutes to read a long chat and ollama goes on from where it got to
  async function call(path, body, signal, tries = 3) {
    let res;
    try {
      res = await fetch((await root()) + path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json" }, body: body && JSON.stringify(body), signal });
    } catch (err) {
      if (tries > 1 && late(err) === "UND_ERR_HEADERS_TIMEOUT") return call(path, body, signal, tries - 1);
      throw slow(err, 15);
    }
    if (!res.ok) throw Object.assign(new Error(`${res.status} ${await whole(res)}`), { status: res.status });
    return res;
  }

  async function up() {
    try {
      return (await fetch((await root()) + "/api/version", { signal: AbortSignal.timeout(2000) })).ok;
    } catch {
      return false;
    }
  }

  async function loaded() {
    const d = JSON.parse(await whole(await call("/api/ps")));
    return (d.models || []).map((m) => ({ name: m.name, size: Number(m.size) || 0 }));
  }

  async function unload(name) {
    await call("/api/generate", { model: name, keep_alive: 0 });
    if (gates.get(base)?.loaded === name) gates.get(base).loaded = null;
  }

  async function fits(model, ctx, keep = []) {
    if (!sizes.has(base + model)) await models();
    const size = sizes.get(base + model);
    if (!size) return ctx;
    const kv = (await info(model)).kv;
    await box.remeasure();
    let now = (await loaded()).filter((m) => m.name !== model);
    const total = () => now.reduce((t, m) => t + m.size, 0) + process.memoryUsage().rss + box.used();
    const pin = (m) => (pinned.get(base)?.has(m.name) ? 1 : 0);
    const idle = now.filter((m) => !keep.includes(m.name)).sort((a, b) => pin(a) - pin(b) || b.size - a.size);
    while (idle.length && total() + need(size, ctx, kv) > cap) {
      const m = idle.shift();
      await unload(m.name);
      now = now.filter((x) => x !== m);
    }
    const used = total();
    const least = Math.min(ctx, 4096);
    for (let c = ctx; c >= least; c /= 2) if (used + need(size, c, kv) <= cap) return c;
    const want = need(size, least, kv);
    const left = cap - used;
    const fit = [...sizes].filter(([id, n]) => id.startsWith(base) && need(n, 4096) <= left).map(([id, n]) => [id.slice(base.length), n]);
    const same = fit.filter(([id]) => id.split(":")[0] === model.split(":")[0]);
    const best = (same.length ? same : fit).sort((a, b) => b[1] - a[1])[0];
    const with_ = now.length ? ` with ${now.map((m) => m.name).join(" and ")} loaded` : "";
    throw Object.assign(new Error(`${model} needs about ${gb(want)}, ${gb(used + want - cap)} more than fits under your ${gb(cap)} memory cap${with_}. ${best ? `Try ${best[0]}, or raise the cap in Settings.` : "Pick a smaller size of it, or raise the cap in Settings."}`), { heavy: true });
  }

  // ollama runs one chat at a time and sends no headers to the ones it holds back so a long wait there hit the 5 minute fetch limit and read as ollama being down
  async function enter(model, ctx, signal, on) {
    if (!gates.has(base)) gates.set(base, { busy: false, loaded: null, queue: [], skips: 0 });
    const g = gates.get(base);
    if (g.busy) {
      on("line", true);
      await line(g, model, signal).finally(() => on("line", false));
    } else g.busy = true;
    const leave = () => next(g);
    try {
      if (g.loaded && g.loaded !== model) await unload(g.loaded);
      ctx = await fits(model, ctx);
      g.loaded = model;
      if (!(await loaded().catch(() => [{ name: model }])).some((m) => m.name === model || m.name === `${model}:latest`)) on?.("cold", true);
    } catch (err) {
      leave();
      throw err;
    }
    return { leave, ctx };
  }

  // never shrink a model's window so it isn't reloaded back and forth
  async function size(model, chars, can, long) {
    const id = `${base} ${model}`;
    const n = Math.max(await wide(model, room(chars, can.most), can, long), ctxs.get(id) || 0);
    ctxs.set(id, n);
    return n;
  }

  // every bigger window makes ollama read the whole chat again, which took 4 minutes in the middle of a fix
  async function wide(model, want, can, long) {
    const id = `${base} ${model}`;
    const had = ctxs.get(id);
    const most = Math.min(steps.at(-1), can.most);
    if (want >= most || !can.kv || !(long || (had && want > had))) return want;
    if (!sizes.has(base + model)) await models();
    const file = sizes.get(base + model);
    if (!file) return want;
    const others = (await loaded().catch(() => [])).filter((m) => m.name !== model && m.name !== gates.get(base)?.loaded).reduce((t, m) => t + m.size, 0);
    return others + process.memoryUsage().rss + box.used() + need(file, most, can.kv) <= cap ? most : want;
  }

  async function info(model) {
    const id = `${base} ${model}`;
    if (!caps.has(id)) {
      const data = JSON.parse(await whole(await call("/api/show", { model })));
      const can = new Set(data.capabilities || ["completion", "tools"]);
      const mi = data.model_info || {};
      const arch = mi["general.architecture"];
      const kvHeads = [mi[`${arch}.attention.head_count_kv`]].flat();
      const keyLen = mi[`${arch}.attention.key_length`] || mi[`${arch}.embedding_length`] / [mi[`${arch}.attention.head_count`]].flat()[0];
      // qwen 3.5 keeps a memory of the chat in one layer out of four
      const some = mi[`${arch}.full_attention_interval`] || 1;
      const kv = (kvHeads.reduce((t, n) => t + (n || 0), 0) * (kvHeads.length > 1 ? 1 : mi[`${arch}.block_count`] || 0) * keyLen * 4) / some;
      can.stop = [...String(data.parameters || "").matchAll(/^stop\s+"(.*)"\s*$/gm)].map((m) => m[1]);
      can.heat = /^temperature\s/m.test(String(data.parameters || ""));
      can.most = mi[`${arch}.context_length`] || 32768;
      can.kv = Number.isFinite(kv) && kv > 0 ? kv : 0;
      caps.set(id, can);
    }
    return caps.get(id);
  }

  async function step(args) {
    const can = await info(args.model);
    const chars = args.system.length + JSON.stringify(args.history, (k, v) => (k === "images" ? v.map(() => PIC) : v)).length + JSON.stringify(args.tools).length;
    const was = counts.get(args.history);
    const tokens = was && chars >= was.chars ? was.tokens + (chars - was.chars) / 3 : chars / 3;
    let want = await size(args.model, tokens * 3, can, args.long);
    let last = 0;
    for (;;) {
      const { leave, ctx } = await enter(args.model, want, args.signal, args.on);
      tight.set(`${base} ${args.model}`, ctx < want ? ctx : 0);
      let res;
      try {
        if (last && ctx <= last) args = { ...args, think: "off" };
        res = await run({ ...args, ctx });
        if (res.usage.input) counts.set(args.history, { chars, tokens: Math.max(res.usage.input, chars / 6) });
      } catch (err) {
        if (err.code || args.signal?.aborted || !dropped(err)) throw err;
        if (!(await up())) throw err;
        throw Object.assign(new Error(`Ollama stopped answering ${args.model}: ${err.cause?.message || err.message}`), { code: "dropped", cause: err });
      } finally {
        leave();
      }
      if (res.circled) {
        args.on("break");
        args = { ...args, think: "off" };
        continue;
      }
      if (!res.full || last) return res;
      // the thinking filled the window before any answer so it gets a bigger one, or no thinking when that won't fit
      args.history.pop();
      args.on("break");
      last = ctx;
      want = Math.min(ctx * 2, can.most);
      if (want <= ctx) args = { ...args, think: "off" };
      else ctxs.set(`${base} ${args.model}`, want);
    }
  }

  async function run(args) {
    const { model, system, history, tools, signal, on, think = "medium", ctx = 8192, warm, force, firm } = args;
    const can = await info(model);
    const words = !can.has("tools") && tools.length > 0;
    const pics = can.has("vision") ? history : history.map(({ images, ...m }) => (images ? { ...m, content: unseen(m.content, images.length) } : m));
    const seen = words ? flat(pics) : pics;
    const body = { model, messages: [{ role: "system", content: words ? `${system}\n\n${spell(tools)}` : system }, ...seen], stream: true, shift: false, options: { num_ctx: ctx, stop: can.stop || [], ...(warm ? { temperature: 1 } : !can.heat && { temperature: COOL }), ...(args.max && { num_predict: args.max, repeat_penalty: 1.2 }) } };
    if (can.has("tools")) body.tools = tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.params } }));
    const using = !!body.tools || words;
    if (body.tools && !can.mute) body.logprobs = true;
    // qwen coder says what it will do and stops, so after a nudge its next words have to be a call
    const thinks = can.has("thinking") && think !== "off" && !(force && firm);
    const pushed = force && using && !thinks && !can.loose;
    if (pushed) Object.assign(body, { format: shape(force === "act" ? tools.filter((t) => !chats.has(t.name)) : tools), options: { ...body.options, num_predict: PUSHED } });
    if (can.has("thinking")) body.think = !thinks ? false : /gpt-oss/.test(model) ? think : true;

    let res;
    try {
      res = await call("/api/chat", body, signal);
    } catch (err) {
      // older ollama has no capabilities list
      const miss = /does not support (tools|thinking)/i.exec(err.message);
      // granite 4.2 calls tools fine and only can't show its tokens with them
      if (body.logprobs && /logprobs/i.test(err.message)) {
        can.mute = true;
        return run(args);
      }
      if (body.format && fixed.test(err.message)) {
        can.loose = true;
        return run(args);
      }
      if (garbled.test(err.message)) return { calls: [], stop: "end_turn", reply: "", notools: false, lost: /xml|element/i.test(err.message) ? "tags" : true, full: false, usage: { input: 0, output: 0 } };
      if (pics.some((m) => m.images) && refused(err, history)) return run(args);
      if (err.status !== 400 || !miss) throw err;
      can.delete(miss[1].toLowerCase());
      return run(args);
    }

    const msg = { role: "assistant", content: "" };
    const calls = [];
    let usage = {};
    let last = null;
    const raw = [];
    let broke = "";
    let talk = false;
    const grow = meter();
    const [round, again, spun] = [circles("thinking"), circles("text"), circles("call")];
    const most = !words && can.has("thinking") && think !== "off" ? THINK[think] || Infinity : Infinity;
    const read = async function* () {
      try {
        yield* lines(res, false);
      } catch (err) {
        throw slow(err);
      }
    };
    const told = teller((text) => {
      if (using && last !== "text") on("break");
      if (using) on("text", text);
      last = "text";
    }, { hold: using });
    for await (const line of read()) {
      if (!line) continue;
      const d = JSON.parse(line);
      if (body.logprobs && /logprobs/i.test(d.error)) {
        can.mute = true;
        return run(args);
      }
      if (body.format && fixed.test(d.error)) {
        can.loose = true;
        return run(args);
      }
      if (d.error && (garbled.test(d.error) || (using && /<tool_call>|<function=/.test(Buffer.concat(raw).toString("latin1"))))) {
        broke = d.error;
        break;
      }
      if (d.error) throw new Error(d.error);
      const fresh = (d.logprobs || []).map((l) => Buffer.from(l.bytes || l.token || ""));
      raw.push(...fresh);
      const m = d.message || {};
      if (!m.content && !m.thinking && spun(Buffer.concat(fresh).toString("latin1"))) {
        broke = "stuck";
        break;
      }
      grow((m.thinking || "").length + (m.content || "").length + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0));
      if (m.thinking && !msg.thinking) m.thinking = m.thinking.replace(/^\s*<think>\s*/, "");
      if (m.thinking) {
        if (last !== "thinking") on("break");
        on("thinking", m.thinking);
        msg.thinking = (msg.thinking || "") + m.thinking;
        last = "thinking";
        const circling = round(m.thinking);
        if ((msg.thinking.length > most || circling) && !calls.length && !told.text.trim()) {
          if (body.think !== false) return { usage: {}, circled: true };
          if (circling) {
            broke = "stuck";
            break;
          }
        }
      }
      if (m.content) told.add(m.content);
      if (m.content && again(m.content)) told.loop = told.done = true;
      if (args.long && using && !calls.length && told.text.length > TALK && !/<tool_call>|<function=|"name"\s*:/.test(told.text)) {
        talk = true;
        break;
      }
      for (const c of m.tool_calls || []) {
        on("break");
        last = null;
        calls.push({ id: c.id || "call_" + crypto.randomBytes(4).toString("hex"), name: c.function.name, input: c.function.arguments || {} });
      }
      if (d.done) usage = d;
      if (told.done || d.done) break;
    }
    if ((last || calls.length) && !usage.done && !told.done && !broke && !talk) throw Object.assign(new Error("Ollama's reply ended early"), { code: "dropped" });
    msg.content = told.loop ? once(told.text) : told.text;
    const { held, shown } = told;
    if (held === null && using && shown < msg.content.length) {
      if (last !== "text") on("break");
      on("text", msg.content.slice(shown));
    }

    const tags = new Set(tools.map((t) => t.name));
    // ollama drops a tool call whose json is broken without a word, and the file in it was often right
    const all = Buffer.concat(raw).toString("utf8");
    const from = all.search(/<tool_call>|<function=/);
    const lost = body.tools && !calls.length && (!!broke || (from >= 0 && !/<tool_call>|<function=/.test(msg.content)));
    // a file cut off at the end of the window was saved as if it was whole
    const short = usage.done_reason === "length" && !/<\/(?:function|tool_call)>\s*$/.test(all);
    if (lost && broke !== "stuck" && !short) {
      calls.push(...mend(all.slice(from), tools).map((c) => ({ ...c, text: true })));
      if (calls.length) on("break");
    }
    if (using && !calls.length) {
      const got = textCalls(msg.content, tags);
      if (got) {
        calls.push(...got.calls.map((c) => ({ ...c, text: true })));
        msg.content = untag(got.rest, tags);
        if (held && msg.content) {
          on("break");
          on("text", msg.content);
        }
      } else if (held) {
        msg.content = untag(msg.content, tags);
        on("break");
        on("text", msg.content);
      }
    } else msg.content = untag(msg.content, tags);
    if (calls.length) msg.tool_calls = calls.map((c) => ({ function: { name: c.name, arguments: c.input } }));
    history.push(msg);
    return {
      calls,
      stop: calls.length ? "tool_use" : usage.done_reason === "length" ? "length" : "end_turn",
      reply: using ? "" : msg.content.trim(),
      notools: !using,
      loop: !!told.loop,
      lost: lost && !calls.length && (all.includes("<function=") ? "tags" : true),
      stuck: broke === "stuck",
      talk,
      full: usage.done_reason === "length" && !calls.length && !msg.content.trim(),
      usage: { input: usage.prompt_eval_count || 0, output: usage.eval_count || 0 },
      took: ((usage.prompt_eval_duration || 0) + (usage.eval_duration || 0)) / 1e6,
    };
  }

  function addUser(history, text, images = []) {
    const msg = { role: "user", content: text };
    const pics = images.filter((i) => i.type !== "application/pdf");
    if (pics.length) msg.images = pics.map((i) => i.data);
    history.push(msg);
  }

  function addResults(history, results) {
    for (const r of results) history.push({ role: "tool", content: r.output, tool_name: r.name });
  }

  function addReply(history, text, calls) {
    const msg = { role: "assistant", content: text };
    if (calls.length) msg.tool_calls = calls.map((c) => ({ function: { name: c.name, arguments: c.input } }));
    history.push(msg);
  }

  async function window(model) {
    return tight.get(`${base} ${model}`) || Math.min((await info(model)).most, LONG);
  }

  const sees = async (model) => (await info(model)).has("vision");

  async function brief({ model, system, text, signal }) {
    const history = [{ role: "user", content: text }];
    const { usage } = await step({ model, system, history, tools: [], signal, on: () => {}, think: "off", max: BRIEF });
    return { text: history.at(-1).content, usage };
  }

  async function ask({ model, system, text, max = 16, schema, signal }) {
    const can = await info(model);
    let ctx = await size(model, system.length + text.length + JSON.stringify(schema || "").length + max * 3, can);
    const g = gates.get(base);
    if (!(await loaded()).some((m) => m.name === model)) ctx = await fits(model, ctx, g?.busy && g.loaded ? [g.loaded] : []);
    const body = { model, messages: [{ role: "system", content: system }, { role: "user", content: text }], stream: false, keep_alive: KEEP, options: { num_ctx: ctx, num_predict: max } };
    if (can.has("thinking")) body.think = false;
    if (schema) body.format = schema;
    const d = JSON.parse(await whole(await call("/api/chat", body, signal)));
    if (!pinned.has(base)) pinned.set(base, new Set());
    pinned.get(base).add(model);
    return { text: d.message?.content || "", usage: { input: d.prompt_eval_count || 0, output: d.eval_count || 0 } };
  }

  async function pullOnce(model, on) {
    const res = await call("/api/pull", { model, stream: true });
    for await (const line of lines(res, false)) {
      if (!line) continue;
      const d = JSON.parse(line);
      if (d.error) throw new Error(d.error);
      on(d);
    }
  }

  // ollama keeps the partial blobs so pulling again carries on from where it stopped
  async function pull(model, on) {
    const seen = new Map();
    const sum = () => [...seen.values()].reduce((t, n) => t + n, 0);
    let misses = 0;
    for (;;) {
      const had = sum();
      try {
        return await pullOnce(model, (d) => {
          if (d.digest) seen.set(d.digest, Math.max(seen.get(d.digest) || 0, d.completed || 0));
          on(d);
        });
      } catch (err) {
        if (!dropped(err)) throw Object.assign(err, { pulling: true });
        misses = sum() > had ? 0 : misses + 1;
        if (misses >= 8) throw Object.assign(err, { pulling: true, away: true });
        on({ status: "lost" });
        await new Promise((r) => setTimeout(r, Math.min(30000, 1000 * 2 ** misses)));
      }
    }
  }

  async function models() {
    const d = JSON.parse(await whole(await call("/api/tags")));
    for (const m of d.models || []) sizes.set(base + m.name, m.size);
    return (d.models || []).map((m) => m.name);
  }

  async function stock() {
    const d = JSON.parse(await whole(await call("/api/tags")));
    return (d.models || []).map((m) => ({ tag: m.name, size: m.size || 0 }));
  }

  async function facts(model) {
    const can = await info(model);
    return { tools: can.has("tools"), sees: can.has("vision"), kv: can.kv };
  }

  async function memory() {
    const list = await loaded();
    return { models: list, ollama: list.reduce((t, m) => t + m.size, 0) };
  }

  async function trim() {
    await box.remeasure();
    const list = (await loaded()).sort((a, b) => b.size - a.size);
    let used = list.reduce((t, m) => t + m.size, 0) + process.memoryUsage().rss + box.used();
    for (const m of list) {
      if (used <= cap) break;
      await unload(m.name);
      used -= m.size;
    }
  }

  return { step, ask, brief, sees, room: window, addUser, addResults, addReply, own, models, stock, facts, pull, memory, trim };
}
