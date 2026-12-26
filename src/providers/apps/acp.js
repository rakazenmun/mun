import * as clis from "../../clis.js";
import { Child, answer, aside, begin, mistake } from "./child.js";
import { app } from "./session.js";
import { offer } from "./tools.js";

// agent client protocol, spoken by any app that has a definition like copilot.js

const levels = { off: ["none", "minimal", "low"], low: ["low", "minimal"], medium: ["medium"], high: ["high"] };
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

class Acp extends Child {
  drips = true;

  constructor(def, args) {
    super(def.id, args);
    this.def = def;
    this.maker = "custom";
    this.priced = !!def.priced;
    this.titles = new Map();
    this.more = "";
  }

  async start(resume) {
    await this.def.ready?.();
    const mun = await offer(this);
    const { args, env } = this.def.run(this, mun);
    this.launch(args, env, mun.token);
    const hi = await this.ask("initialize", { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "mun", title: "mun", version: "1" } });
    this.def.hello?.(hi.agentInfo.version);
    this.steers = !!hi._meta?.steering?.supported;
    const where = { cwd: this.cwd, mcpServers: [] };
    const again = hi.agentCapabilities?.sessionCapabilities?.resume ? "session/resume" : "session/load";
    let got = resume && (await this.ask(again, { sessionId: resume, ...where }).catch(() => null));
    if (got) this.sid = resume;
    else {
      this.last = null;
      got = await this.ask("session/new", where).catch((err) => Promise.reject(err.state ? err : mistake(this.id, err)));
      this.sid = got.sessionId;
    }
    if (this.last) await this.def.resumed?.(this);
    this.options = got.configOptions || [];
    await this.pick();
  }

  async pick() {
    const at = (kind) => this.options.find((x) => x.category === kind);
    const set = async (kind, want) => {
      const o = at(kind);
      const value = want.find((v) => o?.options?.some((x) => x.value === v));
      if (value && value !== o.currentValue) await this.ask("session/set_config_option", { sessionId: this.sid, configId: o.id, value });
      return value;
    };
    this.used = this.model === "default" ? at("model")?.currentValue || this.model : await set("model", [this.model]);
    if (!this.used) throw clis.trouble(this.id, "failed", `${clis.apps[this.id].name} doesn't have a model called ${this.model}.`);
    await set("thought_level", levels[this.think] || levels.medium);
  }

  // wire
  ask(method, params) {
    return this.call({ jsonrpc: "2.0", method, params });
  }

  got(m) {
    if (m.method === "session/update") return m.params.sessionId === this.sid && this.update(m.params.update);
    if (m.method === "session/request_permission") {
      const no = m.params.options?.find((o) => o.kind === "reject_once");
      return this.write({ jsonrpc: "2.0", id: m.id, result: { outcome: no ? { outcome: "selected", optionId: no.optionId } : { outcome: "cancelled" } } });
    }
    if (!m.method) return this.answered(m.id, m.error, m.result);
    if (m.id !== undefined) this.write({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "mun doesn't do this." } });
  }

  update(u) {
    const text = u.content?.text;
    if (u.sessionUpdate === "agent_message_chunk" && text) {
      if (!u.messageId && this.def.notice?.(this, text)) return;
      this.part(`text ${u.messageId}`);
      this.hear("text", text);
    } else if (u.sessionUpdate === "agent_thought_chunk" && text) {
      this.part(`thinking ${u.messageId}`);
      this.hear("thinking", text);
    } else if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") {
      this.part("");
      if (u.title) this.titles.set(u.toolCallId, u.title);
      const title = this.titles.get(u.toolCallId) || "";
      const known = this.def.harmless?.includes(title) || this.tools.some((t) => title === this.def.call(t.name));
      if (!known && u.status === "completed") this.ban(title);
    }
  }

  part(name) {
    if (name !== this.at) this.stop();
    this.at = name;
  }

  // talk
  prompt(text, images) {
    return { sessionId: this.sid, prompt: [{ type: "text", text }, ...images.filter((i) => i.type.startsWith("image/")).map((i) => ({ type: "image", mimeType: i.type, data: i.data }))] };
  }

  say(text, images) {
    this.spoil();
    this.titles.clear();
    this.at = "";
    this.wrong = null;
    this.ask("session/prompt", this.prompt(text, images)).then((r) => this.over(r), (err) => this.over({}, err)).catch((err) => this.finish(err));
  }

  async over(r, err) {
    if (this.halting || this.gone) return this.finish();
    this.spend(await this.def.tally(this, r.usage || {}));
    const wrong = err || this.wrong;
    this.finish(!wrong || wrong.state ? wrong : mistake(this.id, wrong));
  }

  async steer(text, images) {
    const sent = this.ask(this.steers ? "_session/steering" : "session/prompt", this.prompt(text, images)).then((r) => !r.outcome || r.outcome === "injected", () => false);
    if (!(await Promise.race([sent, pause(this.steers ? 10000 : 150).then(() => true)]))) this.more = text;
  }

  // a message the app wouldn't take mid-turn goes in with the next result
  called(id, name, input, reply) {
    super.called(id, name, input, (text, bad) => {
      reply(this.more ? `${text}\n\n${this.more}` : text, bad);
      this.more = "";
    });
  }

  interrupt() {
    this.write({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId: this.sid } });
  }
}

// the totals an app gives are for the whole session
export function since(s, t) {
  const old = s.total && s.total.input <= t.input && s.total.output <= t.output ? s.total : {};
  s.total = t;
  return Object.fromEntries(Object.keys(t).map((k) => [k, Math.max(0, t[k] - (old[k] || 0))]));
}

export function acp(def) {
  const make = (args) => new Acp(def, args);
  const offers = (s) => s.options.find((x) => x.category === "model")?.options.map((x) => x.value) || [];
  const list = def.models || (() => aside(make, {}, offers, def.wipe));
  let had = null;

  clis.checker(def.id, async () => {
    const version = await clis.version(def.id, def.needs);
    await def.ready?.(version);
    had = await list();
    if (!had.length) throw clis.trouble(def.id, "signedout");
    return { version, plan: def.plan?.() ?? false };
  });

  return () => app(def.id, def.id, {
    open: (id, args, fresh) => begin(make(args), !fresh && args.history),
    ask: (id, { model, system, text }) => aside(make, { model, system }, (s) => answer(s, text), def.wipe),
    models: async () => ["default", ...(had ||= await list())],
  });
}
