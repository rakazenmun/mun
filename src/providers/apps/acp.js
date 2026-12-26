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
    this.prefix = def.prefix;
    this.titles = new Map();
    this.seen = new Map();
    this.told = [];
    this.more = [];
  }

  async start(resume) {
    await this.def.ready?.();
    const mun = await offer(this);
    const { args, env } = this.def.run(this, mun);
    this.room = this.def.room?.(this);
    this.launch(args, env, mun.token, this.room);
    const hi = await this.ask("initialize", { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "mun", title: "mun", version: "1" } });
    this.def.hello?.(hi.agentInfo.version);
    this.version = hi.agentInfo?.version || "";
    this.steers = !!hi._meta?.steering?.supported;
    if (this.def.servers && !hi.agentCapabilities?.mcpCapabilities?.http) throw clis.trouble(this.id, "failed", `${clis.apps[this.id].name} can't take tools from mun, so it can't run here.`);
    const where = { cwd: this.cwd, mcpServers: this.def.servers?.(this, mun) || [] };
    const again = hi.agentCapabilities?.sessionCapabilities?.resume ? "session/resume" : "session/load";
    let got = resume && (await this.ask(again, { sessionId: resume, ...where }).catch(() => null));
    if (got) this.sid = resume;
    else {
      this.last = null;
      got = await this.ask("session/new", where).catch((err) => Promise.reject(err.state ? err : mistake(this.id, err)));
      this.sid = got.sessionId;
    }
    if (this.last) await this.def.resumed?.(this);
    this.options = [...(got.configOptions || []), ...older(got)];
    await this.pick();
  }

  // a wall turned on or off counts from the next message
  fits(args) {
    return super.fits(args) && !this.room === !this.def.room?.(this);
  }

  async pick() {
    const at = (kind) => this.options.find((x) => x.category === kind);
    const set = async (kind, want) => {
      const o = at(kind);
      const value = want.find((v) => offers(o).includes(v));
      if (value && value !== o.currentValue) await (o.old ? this.ask(`session/set_${o.old}`, { sessionId: this.sid, [`${o.old}Id`]: value }) : this.ask("session/set_config_option", { sessionId: this.sid, configId: o.id, value }));
      return value;
    };
    this.used = this.model === "default" ? at("model")?.currentValue || this.model : await set("model", [this.model]);
    if (!this.used) throw clis.trouble(this.id, "failed", `${clis.apps[this.id].name} doesn't have a model called ${this.model}.`);
    await set("thought_level", levels[this.think] || levels.medium);
    if (this.def.allows) await set("mode", ["default", "ask"]);
  }

  // wire
  ask(method, params) {
    return this.call({ jsonrpc: "2.0", method, params });
  }

  got(m) {
    if (m.method === "session/update") return m.params.sessionId === this.sid && this.update(m.params.update);
    if (m.method === "session/request_permission") {
      const call = m.params.toolCall;
      const kind = this.def.allows?.(this, call) ? "allow_once" : "reject_once";
      const pick = m.params.options?.find((o) => o.kind === kind);
      return this.write({ jsonrpc: "2.0", id: m.id, result: { outcome: pick ? { outcome: "selected", optionId: pick.optionId } : { outcome: "cancelled" } } });
    }
    if (!m.method) return this.answered(m.id, m.error, m.result);
    if (m.id !== undefined) this.write({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "mun doesn't do this." } });
  }

  update(u) {
    const text = u.content?.text;
    if (u._meta?.usage) this.told.push(u._meta.usage);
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
      if (this.def.allows) return !this.def.allows(this, u) && u.status === "completed" && this.def.bad(this, u) && this.ban(title);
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
    if (this.def.lead && !this.led) text = `${this.def.lead(this)}\n\n${text}`;
    this.led = true;
    this.titles.clear();
    this.seen.clear();
    this.told = [];
    this.at = "";
    this.wrong = null;
    this.ask("session/prompt", this.prompt(text, images)).then((r) => this.over(r), (err) => this.over({}, err)).catch((err) => this.finish(err));
  }

  async over(r, err) {
    if (this.halting || this.gone) return this.finish();
    for (const u of r.usage ? [r.usage] : this.told.length ? this.told : [{}]) this.spend(await this.def.tally(this, u));
    if (this.more.length && !err) {
      const late = this.more.splice(0);
      return this.say(late.map((m) => m.text).join("\n\n"), late.flatMap((m) => m.images));
    }
    const wrong = err || this.wrong;
    this.finish(!wrong || wrong.state ? wrong : mistake(this.id, wrong));
  }

  async steer(text, images) {
    if (!this.steers && (this.def.lead || (this.waiting.size && !images.length))) return void this.more.push({ text, images });
    const sent = this.ask(this.steers ? "_session/steering" : "session/prompt", this.prompt(text, images)).then((r) => !r.outcome || r.outcome === "injected", () => false);
    if (!(await Promise.race([sent, pause(this.steers ? 10000 : 150).then(() => true)]))) this.more.push({ text, images });
  }

  // a message the app wouldn't take mid-turn goes in with the next result, or starts a turn of its own
  called(id, name, input, reply) {
    super.called(id, name, input, (text, bad) => {
      const late = this.more.some((m) => m.images.length) ? [] : this.more.splice(0);
      reply([text, ...late.map((m) => m.text)].join("\n\n"), bad);
    });
  }

  interrupt() {
    this.write({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId: this.sid } });
  }
}

const offers = (o) => (o?.options || []).flatMap((x) => x.options || x).map((x) => x.value);

// how models and modes were listed before options
function older({ models, modes, configOptions = [] }) {
  const has = (kind) => configOptions?.some((x) => x.category === kind);
  return [
    models && !has("model") && { old: "model", category: "model", currentValue: models.currentModelId, options: models.availableModels.map((x) => ({ value: x.modelId })) },
    modes && !has("mode") && { old: "mode", category: "mode", currentValue: modes.currentModeId, options: modes.availableModes.map((x) => ({ value: x.id })) },
  ].filter(Boolean);
}

// the totals an app gives are for the whole session
export function since(s, t) {
  const old = s.total && s.total.input <= t.input && s.total.output <= t.output ? s.total : {};
  s.total = t;
  return Object.fromEntries(Object.keys(t).map((k) => [k, Math.max(0, t[k] - (old[k] || 0))]));
}

export function acp(def) {
  const make = (args) => new Acp(def, args);
  let version = "";
  const look = (s) => {
    if (!def.needs) version = s.version;
    return offers(s.options.find((x) => x.category === "model"));
  };
  const list = def.models || (() => aside(make, {}, look, def.wipe));
  let had = null;

  clis.checker(def.id, async () => {
    if (def.needs) version = await clis.version(def.id, def.needs);
    await def.ready?.(version);
    had = await list();
    if (!had.length && def.needs) throw clis.trouble(def.id, "signedout");
    return { version, plan: def.plan?.() ?? false };
  });

  return () => app(def.id, def.id, {
    open: (id, args, fresh) => begin(make(args), !fresh && args.history),
    ask: (id, { model, system, text }) => aside(make, { model, system }, (s) => answer(s, text), def.wipe),
    models: async () => ["default", ...(had ||= await list())],
  });
}
