import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as clis from "../../clis.js";
import * as store from "../../store.js";
import { indent } from "../../output.js";

const live = new Map();
const IDLE = Number(process.env.MUN_APP_IDLE_MS) || 300000;
const PAST = 60000;

const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

export function recap(history) {
  const out = history.map((m) => {
    if (m.role === "tool") return m.results.map((x) => `Result of ${x.name}: ${indent(cut(String(x.output), 1500))}`).join("\n");
    if (m.role === "user") return m.content;
    return [m.text && `You: ${indent(m.text)}`, ...m.calls.map((c) => `You called ${c.name} with ${cut(JSON.stringify(c.input ?? {}), 1500)}`)].filter(Boolean).join("\n");
  }).join("\n\n");
  return `[mun] This is a new session of a chat you already had. What happened so far:\n\n${out.length > PAST ? `…${out.slice(-PAST)}` : out}\n\n[mun] The chat goes on from here.`;
}

export class Session {
  constructor(id, args) {
    this.id = id;
    this.agent = args.agent;
    this.model = args.model;
    this.system = args.system;
    this.tools = args.tools;
    this.waiting = new Map();
    this.active = false;
    this.last = null;
    this.reset();
  }

  none() {
    return { input: 0, cached: 0, written: 0, output: 0, ...(this.priced && { cost: 0 }) };
  }

  reset() {
    this.calls = [];
    this.text = "";
    this.usage = this.none();
    this.ended = null;
    this.early = [];
  }

  // saved turns
  past(history) {
    const tip = history.findLast((m) => m.role === "assistant");
    const saved = store.read(path.join(this.dir, "session.json"), null);
    if (!tip?.turn || tip.turn.n !== saved?.n || (saved.key || "claudecode") !== this.id) return null;
    this.last = tip;
    return saved.sid;
  }

  save() {
    if (!this.dir || this.broken || !this.sid) return null;
    const turn = { sid: this.sid, key: this.id, n: crypto.randomBytes(6).toString("hex") };
    store.write(path.join(this.dir, "session.json"), JSON.stringify(turn));
    return turn;
  }

  spoil() {
    fs.rmSync(path.join(this.dir, "session.json"), { force: true });
  }

  // events
  ring() {
    this.bell?.();
  }

  hear(kind, text) {
    if (kind === "text") this.text += text;
    this.tell(kind, text);
  }

  // a fast answer can land before mun starts listening
  tell(kind, text) {
    if (this.on) this.on(kind, text);
    else if (!this.halting) this.early.push([kind, text]);
  }

  stop() {
    this.tell("break");
    if (this.text && !this.text.endsWith("\n")) this.text += "\n";
  }

  called(id, name, input, reply) {
    if (!this.active || this.halting) return reply("Stopped by the user.", true);
    this.waiting.set(id, reply);
    this.calls.push({ id, name, input });
    this.ring();
  }

  finish(error = null) {
    this.active = false;
    this.ended = { error };
    this.ring();
  }

  fail(error) {
    this.broken ||= error;
    this.active = false;
    this.ring();
  }

  spend(u) {
    for (const k of Object.keys(this.usage)) this.usage[k] += u[k] || 0;
  }

  // talk
  async feed(entries, system) {
    const text = [];
    const images = [];
    const results = [];
    for (const m of entries) {
      if (m.role === "tool") results.push(...m.results);
      else if (m.role === "user") {
        text.push(m.content);
        images.push(...(m.images || []));
      }
    }
    if (!this.active) {
      if (!text.length) text.push("[mun] Go on from where you stopped.");
      if (system !== this.system) text.unshift(`[mun] Your instructions changed. These replace the old ones:\n\n${system}`);
      this.system = system;
      this.reset();
      this.active = true;
      await this.say(text.join("\n\n"), images);
    } else if (text.length) await this.steer(text.join("\n\n"), images);
    for (const x of results) {
      const reply = this.waiting.get(x.id);
      this.waiting.delete(x.id);
      reply?.(String(x.output), !!x.isError);
    }
  }

  async next(on, signal) {
    this.on = on;
    for (const [kind, text] of this.early.splice(0)) on?.(kind, text);
    const quit = () => this.halt();
    signal?.addEventListener("abort", quit, { once: true });
    try {
      while (!signal?.aborted && !this.calls.length && !this.ended && !this.broken) await new Promise((done) => (this.bell = done));
    } finally {
      signal?.removeEventListener("abort", quit);
      this.on = null;
    }
    if (signal?.aborted) throw new Error("Stopped.");
    if (this.broken) throw this.broken;
    const out = { text: this.text.trim(), calls: this.calls.splice(0), usage: this.usage, end: this.ended };
    this.text = "";
    this.usage = this.none();
    if (out.end?.error && !out.calls.length) throw out.end.error;
    return out;
  }

  halt() {
    if (!this.active || this.halting) return this.halting;
    this.ring();
    this.halting = (async () => {
      const late = setTimeout(() => this.close(), 5000);
      await Promise.resolve(this.interrupt()).catch(() => {});
      for (const reply of this.waiting.values()) reply("Stopped by the user.", true);
      this.waiting.clear();
      while (this.active && !this.broken) await new Promise((done) => (this.bell = done));
      clearTimeout(late);
      this.reset();
      this.halting = null;
    })();
    return this.halting;
  }

  close() {
    this.fail(clis.trouble(this.id, "closed"));
    clearTimeout(this.idle);
    if (live.get(this.agent.id) === this) live.delete(this.agent.id);
    this.end();
  }

  rest() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => (this.active ? this.rest() : this.close()), IDLE);
    this.idle.unref();
  }
}

// provider
export function paid(s, usage) {
  const by = { provider: s.maker, model: s.used || s.model };
  return { ...usage, ...(s.priced ? usage.cost && { as: by } : { [clis.plan(s.id) ? "like" : "as"]: by }) };
}

export function app(id, via, { open, models, ask }) {
  const own = (m) => m.via === via;

  async function start(args, fresh) {
    const s = await open(id, args, fresh);
    live.set(args.agent.id, s);
    return s;
  }

  async function step(args, fresh = false) {
    const { agent, system, history, signal, on } = args;
    let s = live.get(agent.id);
    await s?.halting;
    const seen = s ? history.lastIndexOf(s.last) : -1;
    if (s && (fresh || s.id !== id || s.broken || seen < 0 || history.slice(seen + 1).some((m) => m.role === "assistant") || (!s.active && !s.fits(args)))) {
      s.close();
      s = null;
    }
    s ||= await start(args, fresh);
    if (signal?.aborted) throw new Error("Stopped.");
    clearTimeout(s.idle);
    let from = s.last ? history.lastIndexOf(s.last) + 1 : 0;
    let entries = history.slice(from);
    if (!s.last) {
      const at = history.findLastIndex((m) => m.role !== "user") + 1;
      if (at) entries = [{ role: "user", content: recap(history.slice(0, at)) }, ...history.slice(at)];
    }
    let out;
    try {
      await s.feed(entries, system);
      s.last = history.at(-1);
      out = await s.next(on, signal);
    } catch (err) {
      if (err.lost && !fresh) return step(args, true);
      throw err;
    } finally {
      s.rest();
    }
    const turn = out.end && s.save();
    s.last = { role: "assistant", via, text: out.text, calls: out.calls, ...(turn && { turn }) };
    history.push(s.last);
    return { calls: out.calls, stop: out.calls.length ? "tool_use" : "end_turn", usage: paid(s, out.usage) };
  }

  return {
    step,
    ask: (x) => ask(id, x),
    models: () => models(id),
    own,
    loops: true,
    addUser: (history, content, images = []) => history.push({ role: "user", via, content, ...(images.length && { images }) }),
    addResults: (history, results) => history.push({ role: "tool", via, results: results.map(({ id: call, name, output, isError }) => ({ id: call, name, output: String(output), isError: !!isError })) }),
    addReply: (history, text, calls) => history.push({ role: "assistant", via, text, calls }),
  };
}

export const closeFor = (id) => live.get(id)?.close();

export function closeOn(id) {
  for (const s of [...live.values()]) if (s.id === id) s.close();
}

export function closeAll() {
  for (const s of [...live.values()]) s.close();
}
