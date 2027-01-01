import crypto from "node:crypto";
import { isIP } from "node:net";
import { flat, spell, teller, textCalls, untag } from "./ollama.js";
import { circles, declined, endless, lines, meter, once, whole } from "./most.js";
import { refused, unseen } from "./blind.js";
import { rates } from "../prices.js";

const homes = { openrouter: "https://openrouter.ai/api/v1", lmstudio: "http://localhost:1234/v1" };
const levels = { off: "none", low: "low", medium: "medium", high: "high" };
const order = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
const quirks = new Map();
const lists = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const newId = () => "call_" + crypto.randomBytes(4).toString("hex");
const nine = (id) => crypto.createHash("sha256").update(String(id)).digest("hex").slice(0, 9);

function near(host) {
  const h = host.replace(/^\[|\]$/g, "");
  if (isIP(h) === 4) return /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01])|169\.254|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(h);
  if (isIP(h) === 6) return /^(::1$|f[cd]|fe80)/i.test(h);
  return !h.includes(".") || /\.(local|localhost|lan|internal|home\.arpa|ts\.net)$/i.test(h);
}

// people paste the bare host, the /v1 address or the whole chat address
export function address(text, secret) {
  let s = String(text || "").trim();
  if (s && !/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = (near(s.split(/[/:]/)[0]) ? "http://" : "https://") + s;
  let u;
  try {
    u = new URL(s);
  } catch {}
  if (!u || !/^https?:$/.test(u.protocol)) throw new Error("Give the service's address, like https://api.example.com/v1.");
  if (u.username || u.password || u.search) throw new Error("Leave keys out of the address. Put the key in its own field.");
  if (secret && u.protocol === "http:" && !near(u.hostname)) throw new Error("That address isn't private. Use one that starts with https so your key can't be read on the way.");
  const path = u.pathname.replace(/\/+$/, "").replace(/\/(chat\/completions|responses|models)$/, "");
  return u.origin + (path || "/v1");
}

// some servers leave the thinking in the answer between think tags
function split(think, say) {
  let mode = "start";
  let buf = "";
  return (s, end = false) => {
    buf += s;
    for (;;) {
      if (mode === "start") {
        const t = buf.trimStart();
        if (t.startsWith("<think>")) [mode, buf] = ["think", t.slice(7)];
        else if (!end && "<think>".startsWith(t)) return;
        else mode = "text";
      } else if (mode === "think") {
        const i = buf.indexOf("</think>");
        if (i < 0) {
          let n = end ? 0 : Math.min(7, buf.length);
          while (n && !"</think>".startsWith(buf.slice(-n))) n--;
          think(buf.slice(0, buf.length - n));
          buf = buf.slice(buf.length - n);
          return;
        }
        think(buf.slice(0, i));
        [mode, buf] = ["gap", buf.slice(i + 8)];
      } else if (mode === "gap") {
        buf = buf.trimStart();
        if (!buf) return;
        mode = "text";
      } else {
        if (buf) say(buf);
        buf = "";
        return;
      }
    }
  };
}

function parse(text) {
  if (text && typeof text === "object") return text;
  try {
    const v = JSON.parse(text || "{}");
    if (typeof v === "string") return parse(v);
    return v && typeof v === "object" ? v : {};
  } catch {
    return null;
  }
}

function join(list, more, grow) {
  for (const d of more) {
    const last = list.at(-1);
    const key = { "reasoning.text": "text", "reasoning.summary": "summary" }[d.type];
    if (key && last?.type === d.type && last.index === d.index) {
      grow((d[key] || "").length);
      last[key] = (last[key] || "") + (d[key] || "");
      for (const k of ["signature", "id", "format"]) if (d[k]) last[k] = d[k];
    } else {
      grow(JSON.stringify(d).length);
      list.push({ ...d });
    }
  }
}

function tally(u) {
  if (!u) return {};
  const think = u.completion_tokens_details?.reasoning_tokens || 0;
  // xai leaves the thinking out of completion_tokens
  const apart = think && u.total_tokens === (u.prompt_tokens || 0) + (u.completion_tokens || 0) + think;
  return {
    input: u.prompt_tokens || 0,
    cached: u.prompt_tokens_details?.cached_tokens || u.prompt_cache_hit_tokens || 0,
    written: u.prompt_tokens_details?.cache_write_tokens || 0,
    output: (u.completion_tokens || 0) + (apart ? think : 0),
  };
}

// every service rejects something else, so mun starts with everything and remembers per model what to leave out
function learn(q, err, body) {
  if (err.status && ![400, 404, 415, 422, 500, 501].includes(err.status)) return false;
  const text = `${err.message} ${JSON.stringify(err.error || "")}`;
  const set = (k) => !q[k] && (q[k] = true);
  const has = (k) => body.messages.some((m) => m[k]);
  const effort = body.reasoning_effort || body.reasoning?.effort;
  if (body.max_tokens && /max_completion_tokens/.test(text)) return set("swap");
  if (/tool.?call.?id/i.test(text) && /\b9\b/.test(text)) return set("nine");
  if (/reasoning_content/.test(text) && /passed back|missing|required/i.test(text)) return set("fill");
  if (/reasoning/i.test(text) && !/effort/i.test(text) && /messages|extra|not permitted|unexpected|unknown|unrecognized|unsupported/i.test(text) && ["reasoning", "reasoning_content", "reasoning_details"].some(has) && set("bare")) return true;
  if (effort && /reasoning|effort|think/i.test(text)) {
    q.lower = { none: "minimal", minimal: "low" }[effort];
    return !!q.lower || set("plain");
  }
  if (body.stream_options && /stream_options|include_usage/.test(text)) return set("blank");
  if (body.response_format && /response_format|json_schema|structured|grammar|schema/i.test(text)) return set("free");
  if (body.messages.some((m) => Array.isArray(m.content)) && /image|vision|multimodal|mmproj|must be a string|valid string/i.test(text)) return set("blind");
  if (/alternat|after role|message_order|raise_exception|expected last role/i.test(text)) return set("strict");
  if (body.tools && /(tool|function)[\w\s"'`.-]{0,40}(not (been )?(support|enabl|allow|available)|unsupported|requires? --)|(support|enable)\w*[\w\s"'`-]{0,20}(tool|function)/i.test(text)) return set("words");
  return false;
}

const says = (c) => (typeof c === "string" ? c : c.filter((b) => b.type === "text").map((b) => b.text).join("\n"));
const both = (a, b) => (typeof a === "string" && typeof b === "string" ? `${a}\n${b}` : [a, b].flatMap((c) => (typeof c === "string" ? [{ type: "text", text: c }] : c)));

export function chat(kind, secret, url) {
  const base = (url || homes[kind]).replace(/\/+$/, "");
  const router = kind === "openrouter";
  const headers = { "content-type": "application/json", ...(secret && { authorization: `Bearer ${secret}` }) };

  function quirk(model) {
    const id = `${base} ${model}`;
    if (!quirks.has(id)) quirks.set(id, {});
    return quirks.get(id);
  }

  async function reach(url, init, hops = 5) {
    const res = await fetch(url, { ...init, redirect: "manual" });
    const to = [301, 302, 307, 308].includes(res.status) && hops && res.headers.get("location");
    if (!to) return res;
    await res.body?.cancel();
    const [old, next] = [new URL(url), new URL(to, url)];
    const same = next.origin === old.origin || (next.hostname === old.hostname && next.protocol === "https:");
    if (!same) throw Object.assign(new Error(`${old.host} sent mun on to another address, ${next.host}. mun didn't send your chat there. If you trust that address, add a key for it.`), { status: res.status });
    return reach(next.href, init, hops - 1);
  }

  async function call(path, body, signal, tries = kind === "lmstudio" ? 0 : 2) {
    let res;
    try {
      res = await reach(base + path, { method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body), signal });
    } catch (err) {
      if (signal?.aborted || err.status || !tries || /TIMEOUT|ECONNREFUSED|ENOTFOUND/.test(err.cause?.code)) throw err;
      await sleep(700);
      return call(path, body, signal, tries - 1);
    }
    if (res.ok && !/text\/html/.test(res.headers.get("content-type"))) return res;
    const wait = Number(res.headers.get("retry-after")) || 1;
    if (tries && wait <= 10 && ([408, 429, 502, 503, 504].includes(res.status) || (res.status === 402 && res.headers.get("retry-after")))) {
      await res.body?.cancel();
      await sleep(wait * 700);
      return call(path, body, signal, tries - 1);
    }
    throw fail(await whole(res), res);
  }

  function fail(text, res) {
    let info = text;
    if (typeof text === "string") {
      try {
        info = JSON.parse(text);
      } catch {}
    }
    const e = info?.error ?? info?.detail ?? info;
    const said = [e, e?.message, info?.message].find((x) => typeof x === "string" && x) || JSON.stringify(e);
    const web = typeof e === "string" && /^\s*</.test(e);
    return Object.assign(new Error(web ? `${res.status} ${res.statusText}`.trim() : String(said)), { status: res?.status, headers: res?.headers, web, ...(e && typeof e === "object" && { error: { ...e, message: String(said) } }) });
  }

  // models
  async function fetchList() {
    let res;
    try {
      res = await call(router ? "/models/user" : "/models", null, AbortSignal.timeout(10000), 0);
    } catch (err) {
      if (!router && [404, 405, 501].includes(err.status) && !err.error?.message?.match(/model/i)) return new Map();
      throw err;
    }
    const d = JSON.parse(await whole(res));
    const all = Array.isArray(d) ? d : d.data || d.models || [];
    const list = new Map(all.map((m) => [m.id || m.name, m]).filter(([id]) => id && !/(^|[-_/])(embed\w*|rerank\w*|whisper|tts)([-_/.]|$)/i.test(id)));
    if (router) rates.set("openrouter", Object.fromEntries([...list].map(([id, m]) => [id, cents(m.pricing)]).filter(([, p]) => p)));
    return list;
  }

  function cents(p) {
    const [ins, out] = [Number(p?.prompt), Number(p?.completion)];
    if (!(ins >= 0 && out >= 0)) return null;
    const read = p.input_cache_read === undefined ? ins : Number(p.input_cache_read);
    return [ins, read, out].map((n) => n * 1e6);
  }

  async function catalog(fresh) {
    const id = `${base} ${secret}`;
    const old = lists.get(id);
    if (old && !fresh && Date.now() < old.until) return old.list;
    try {
      const list = await fetchList();
      lists.set(id, { list, until: Date.now() + (router ? 3600000 : 60000) });
      return list;
    } catch (err) {
      lists.set(id, { list: old?.list || new Map(), until: Date.now() + 60000 });
      if (fresh) throw err;
      return lists.get(id).list;
    }
  }

  const entry = async (model) => {
    const list = await catalog();
    return list.get(model) || (router && list.get(model.replace(/:(?!free)[\w-]+$/, ""))) || null;
  };

  async function models() {
    const list = [...(await catalog(true)).entries()];
    return list.filter(([, m]) => !router || !m.supported_parameters || m.supported_parameters.includes("tools")).map(([id]) => id);
  }

  async function left() {
    const { data } = JSON.parse(await whole(await call("/key", null, AbortSignal.timeout(10000), 0)));
    const usd = (n) => `$${n.toFixed(2)}`;
    const own = data.effective_budget || (data.limit > 0 && { limit_usd: data.limit, remaining_usd: data.limit_remaining });
    const free = data.free_model_daily_requests;
    const day = new Date().setUTCHours(24, 0, 0, 0);
    return [
      ...(own?.limit_usd > 0 ? [{ id: "spend", name: "Spending limit", used: 100 - (own.remaining_usd / own.limit_usd) * 100, until: Date.parse(own.resets_at) || 0, say: `${usd(Math.max(0, own.remaining_usd))} of ${usd(own.limit_usd)} left`, stops: true }] : []),
      ...(free?.limit > 0 ? [{ id: "free", name: "Daily free limit", used: 100 - (free.remaining / free.limit) * 100, until: day, say: `${free.remaining} of ${free.limit} requests left`, model: ":free" }] : []),
    ];
  }

  const loaded = { at: 0, list: [] };
  async function studio() {
    if (Date.now() - loaded.at > 15000) {
      const res = await fetch(base.replace(/\/v1$/, "") + "/api/v1/models", { headers, redirect: "error", signal: AbortSignal.timeout(3000) }).catch(() => null);
      loaded.at = Date.now();
      loaded.list = res?.ok ? (await whole(res).then(JSON.parse).catch(() => ({}))).models || [] : [];
    }
    return loaded.list;
  }

  async function room(model) {
    if (kind !== "lmstudio") {
      const m = await entry(model);
      return m?.context_length || m?.context_window || m?.max_model_len || m?.max_context_length || 0;
    }
    const all = (await studio()).flatMap((m) => (m.loaded_instances || []).map((x) => ({ ...x, key: m.key })));
    return (all.find((x) => x.id === model) || all.find((x) => x.key === model))?.config?.context_length || 0;
  }

  async function sees(model) {
    if (quirk(model).blind) return false;
    if (kind === "lmstudio") return (await studio()).find((m) => m.key === model || (m.loaded_instances || []).some((x) => x.id === model))?.capabilities?.vision;
    return (await entry(model))?.architecture?.input_modalities?.includes("image");
  }

  // body
  function pick(think, m, q) {
    if (q.plain || (m && router && !m.reasoning)) return null;
    const want = q.lower && think === "off" ? q.lower : levels[think];
    const can = m?.reasoning?.supported_efforts?.filter((e) => e !== "none" || !m.reasoning.mandatory);
    if (!can?.length) return want === "none" && m?.reasoning?.mandatory ? "low" : want;
    if (want === "none" && !m.reasoning.mandatory) return want;
    const at = order.indexOf(want);
    return can.slice().sort((a, b) => Math.abs(order.indexOf(a) - at) - Math.abs(order.indexOf(b) - at) || order.indexOf(a) - order.indexOf(b))[0];
  }

  function messages(system, history, tools, model, q) {
    const here = `${base} ${model}`;
    let list = history.map(({ via, reasoning, reasoning_content, reasoning_details, ...m }) => {
      if (m.role !== "assistant") return m;
      if (via === here && !q.bare) Object.assign(m, reasoning && { reasoning }, reasoning_content && { reasoning_content }, reasoning_details && { reasoning_details });
      if (q.fill) m.reasoning_content ||= reasoning_content || reasoning || "Next step.";
      return m;
    });
    if (q.blind) {
      list = list.map((m) => {
        if (!Array.isArray(m.content)) return m;
        const n = m.content.filter((b) => b.type === "image_url").length;
        return { ...m, content: n ? unseen(says(m.content), n) : says(m.content) };
      });
    }
    if (q.words && tools.length) {
      const names = new Map(list.flatMap((m) => m.tool_calls || []).map((c) => [c.id, c.function.name]));
      list = flat(list.map((m) => (m.role === "tool" ? { role: "tool", tool_name: names.get(m.tool_call_id) || "tool", content: m.content } : m.tool_calls ? { ...m, tool_calls: m.tool_calls.map((c) => ({ function: { name: c.function.name, arguments: parse(c.function.arguments) || {} } })) } : m)));
      system += `\n\n${spell(tools)}`;
    }
    if (q.nine) list = list.map((m) => ({ ...m, ...(m.tool_call_id && { tool_call_id: nine(m.tool_call_id) }), ...(m.tool_calls && { tool_calls: m.tool_calls.map((c) => ({ ...c, id: nine(c.id) })) }) }));
    if (q.strict) {
      const out = [];
      for (const m of list) {
        if (m.role === "user" && out.at(-1)?.role === "user") out.push({ role: "user", content: both(out.pop().content, m.content) });
        else {
          if (m.role === "user" && out.at(-1)?.role === "tool") out.push({ role: "assistant", content: "OK." });
          out.push(m);
        }
      }
      list = out;
    }
    return [{ role: "system", content: system }, ...list];
  }

  async function run({ model, system, history, tools = [], think = "medium", cacheKey, max, schema, signal, on = () => {} }) {
    const q = quirk(model);
    const m = await entry(model);
    if ((await sees(model)) === false) q.blind = true;
    if (router && m?.supported_parameters && !m.supported_parameters.includes("tools")) q.words = true;
    let limit = max;
    for (let n = 0; ; n++) {
      const effort = pick(think, m, q);
      const body = { model, messages: messages(system, history, tools, model, q), stream: true };
      if (tools.length && !q.words) body.tools = tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.params } }));
      if (!q.blank) body.stream_options = { include_usage: true };
      if (limit) body[q.swap ? "max_completion_tokens" : "max_tokens"] = limit;
      if (schema && !q.free && (!m?.supported_parameters || m.supported_parameters.includes("structured_outputs"))) body.response_format = { type: "json_schema", json_schema: { name: "answer", schema, strict: true } };
      if (effort) router ? (body.reasoning = { effort }) : (body.reasoning_effort = effort);
      if (router && cacheKey) body.session_id = cacheKey;
      if (router && /^~?anthropic\//.test(model)) body.cache_control = { type: "ephemeral" };
      const got = { any: false };
      try {
        return await read(await call("/chat/completions", body, signal), { tools, loose: !router || !!q.words, got, on });
      } catch (err) {
        if (err.code === "circled" && think !== "off") {
          on("break");
          think = "off";
          continue;
        }
        if (err.code === "circled") throw endless();
        if (got.any || signal?.aborted || n > 9) throw err;
        // with little credit left openrouter refuses unless the reply is capped to what the credit covers
        const left = err.status === 402 && Number(/can only afford (\d+)/.exec(err.message)?.[1]);
        if (left > 500 && limit !== left - 100) limit = left - 100;
        else if (!([400, 413, 422].includes(err.status) && refused(err, history)) && !learn(q, err, body)) throw err;
      }
    }
  }

  // reply
  async function read(res, { tools, loose, got, on }) {
    const names = new Set(tools.map((t) => t.name));
    const slots = [];
    const details = [];
    let thought = "";
    let field = "";
    let usage = null;
    let finish = "";
    const grow = meter();
    const [round, again, spun] = router ? [() => 0, () => 0, () => 0] : [circles("thinking"), circles("text"), circles("call")];
    let stuck = false;

    const think = (s) => {
      if (!s) return;
      got.any = true;
      thought += s;
      on("thinking", s);
      if (round(s) && !slots.length && !told.text.trim()) throw Object.assign(new Error("The model went round in circles"), { code: "circled" });
    };
    const told = teller((s) => on("text", s), { hold: loose, whole: !loose });
    const say = (s) => {
      got.any = true;
      told.add(s);
      if (again(s)) told.loop = told.done = true;
    };
    const feed = split((s) => think(s), say);

    const slot = (c) => {
      if (c.index !== undefined && c.index !== null) {
        const old = slots.findLast((s) => s.index === c.index);
        if (old && !(c.id && old.id && c.id !== old.id && c.function?.name)) return old;
      } else if (slots.length && (!c.id || slots.at(-1).id === c.id) && !(c.function?.name && !c.id)) return slots.at(-1);
      grow(100);
      const s = { index: c.index, id: "", name: "", args: "" };
      slots.push(s);
      on("break");
      return s;
    };

    const take = (d) => {
      if (d.error) throw fail(d);
      usage = d.usage || d.x_groq?.usage || usage;
      const c = d.choices?.[0];
      if (!c) return;
      if (c.error) throw fail({ error: c.error });
      finish = c.finish_reason || finish;
      const m = c.delta || c.message || {};
      const key = ["reasoning_content", "reasoning"].find((k) => typeof m[k] === "string" && m[k]);
      grow((key ? m[key].length : 0) + (typeof m.content === "string" ? m.content : JSON.stringify(m.content || "")).length);
      if (m.reasoning_details?.length) join(details, m.reasoning_details, grow);
      if (key) {
        field = key;
        think(m[key]);
      } else for (const x of m.reasoning_details || []) think(x.text || x.summary);
      if (typeof m.refusal === "string") feed(m.refusal);
      if (typeof m.content === "string") feed(m.content);
      else for (const b of m.content || []) b.type === "thinking" ? think([b.thinking].flat().map((x) => x?.text ?? x).join("")) : feed(b.text || "");
      for (const x of m.tool_calls || []) {
        got.any = true;
        const s = slot(x);
        s.id ||= x.id || "";
        s.name ||= x.function?.name || "";
        const args = x.function?.arguments;
        const more = args && typeof args === "object" ? JSON.stringify(args) : args || "";
        grow(more.length);
        s.args += more;
        if (spun(more)) {
          s.name = "";
          stuck = told.done = true;
        }
      }
    };

    if (/application\/json/.test(res.headers.get("content-type"))) take(JSON.parse(await whole(res)));
    else {
      try {
        for await (const line of lines(res)) {
          if (!line.startsWith("data:")) continue;
          const s = line.slice(5).trim();
          if (s === "[DONE]") break;
          if (s) take(JSON.parse(s));
          if (told.done) break;
        }
      } catch (err) {
        // the answer was whole and only the goodbye got lost
        if (!finish || finish === "error" || err.status) throw err;
      }
    }
    feed("", true);
    if (finish === "error" || (!finish && !told.done && (router || !(told.text || slots.length)))) throw new Error("The stream ended early");

    if (finish === "content_filter" && !told.text.trim() && !slots.length) throw declined();
    const calls = slots.filter((s) => s.name).map((s) => ({ id: s.id || newId(), name: s.name, input: parse(s.args) }));
    let { text, held, shown } = told;
    if (told.loop) text = once(text);
    if (loose) {
      const found = calls.length ? null : textCalls(text, names);
      if (found) calls.push(...found.calls.map((c) => ({ ...c, text: true })));
      const rest = untag(found ? found.rest : text, names);
      if (held !== null && rest.trim()) on("text", rest);
      else if (held === null && shown < text.length) on("text", text.slice(shown));
      text = rest;
    }

    const msg = { role: "assistant", content: text || null };
    if (calls.length) msg.tool_calls = calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.input || {}) } }));
    if (details.length) msg.reasoning_details = details;
    else if (field) msg[field] = thought;
    const u = tally(usage);
    if (router && typeof usage?.cost === "number") u.cost = usage.cost + (usage.is_byok ? usage.cost_details?.upstream_inference_cost || 0 : 0);
    return { msg, text, calls, stuck: stuck && !calls.length, loop: !!told.loop, usage: u, finish, stop: finish, full: finish === "length" && !calls.length && !text.trim() };
  }

  async function step(args) {
    const { msg, ...out } = await run(args);
    if (msg.content || msg.tool_calls) args.history.push({ ...msg, via: `${base} ${args.model}` });
    return out;
  }

  // a model that can't stop thinking would spend a small limit before it answers
  async function ask({ model, system, text, max = 16, schema, signal }) {
    const out = await run({ model, system, history: [{ role: "user", content: text }], think: "off", max: max + 4000, schema, signal });
    return { text: out.text, usage: out.usage };
  }

  // history
  function addUser(history, text, images = []) {
    const pics = images.filter((i) => i.type !== "application/pdf");
    const docs = images.filter((i) => i.type === "application/pdf").map((i) => `[${i.name || "A PDF"} left out: this service gets no PDFs. read_file gives its text.]`);
    const all = [text, ...docs].filter(Boolean).join("\n");
    history.push({ role: "user", content: pics.length ? [{ type: "text", text: all || "[image]" }, ...pics.map((i) => ({ type: "image_url", image_url: { url: `data:${i.type};base64,${i.data}` } }))] : all });
  }

  function addResults(history, results) {
    for (const r of results) history.push({ role: "tool", tool_call_id: r.id, content: String(r.output ?? "") });
  }

  function addReply(history, text, calls) {
    history.push({ role: "assistant", content: text || null, ...(calls.length && { tool_calls: calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.input || {}) } })) }) });
  }

  const fields = ["role", "content", "tool_calls", "tool_call_id", "reasoning", "reasoning_content", "reasoning_details", "via"];
  function own(m) {
    if (!Object.keys(m).every((k) => fields.includes(k)) || (m.via && !m.via.startsWith(base + " "))) return false;
    if (m.role === "tool") return !!m.tool_call_id && typeof m.content === "string";
    if (m.role === "assistant") return (m.content === null || typeof m.content === "string") && (m.tool_calls || []).every((c) => c.id && typeof c.function?.arguments === "string");
    return m.role === "user" && (typeof m.content === "string" || !!m.content?.every((b) => ["text", "image_url"].includes(b.type)));
  }

  return { step, ask, addUser, addResults, addReply, own, models, sees, room, left, warm: catalog };
}
