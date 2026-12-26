import * as clis from "../../clis.js";
import * as left from "../../left.js";
import { app, Session } from "./session.js";

const ID = "codex";
const levels = { off: "low", low: "low", medium: "medium", high: "high" };
const fine = ["userMessage", "agentMessage", "reasoning", "plan", "dynamicToolCall", "contextCompaction"];
const threads = new Map();
let link = null;
const buckets = new Map();
let resets = 0;

// plan
const MAIN = "codex";
const spans = { 300: ["five", "5-hour limit"], 1440: ["day", "Daily limit"], 10080: ["week", "Weekly limit"] };

function rowsOf(b) {
  const other = b.limitId && b.limitId !== MAIN && b.limitName;
  const rows = [b.primary, b.secondary].filter((w) => w && w.usedPercent >= 0).map((w) => {
    const n = w.windowDurationMins;
    const [id, name] = spans[n] || (n >= 2880 ? [`${n}m`, `${Math.round(n / 1440)}-day limit`] : n ? [`${n}m`, `${Math.round(n / 60) || 1}-hour limit`] : ["plan", "Plan limit"]);
    return { id: other ? `${id}:${b.limitId}` : id, name: other ? `${name} for ${other}` : name, used: w.usedPercent, until: (w.resetsAt || 0) * 1000, ...(other && { model: b.normalModelSlug || other }) };
  });
  const own = b.individualLimit;
  if (own && own.limit !== "unlimited" && own.remainingPercent >= 0) rows.push({ id: "spend", name: "Spending limit", used: 100 - own.remainingPercent, until: (own.resetsAt || 0) * 1000 });
  return rows;
}

// the updates leave out what didn't change
function hear(b) {
  const id = b.limitId || MAIN;
  const now = { ...buckets.get(id), ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== null && v !== undefined)) };
  buckets.set(id, now);
  const full = [now.primary, now.secondary].filter((x) => x?.usedPercent >= 100);
  resets = Math.max(0, ...full.map((x) => (x.resetsAt || 0) * 1000));
  return rowsOf(now);
}

export async function look() {
  const l = await connect();
  const { rateLimits, rateLimitsByLimitId } = await l.call("account/rateLimits/read", { excludeResetCreditDetails: true });
  if (!threads.size) quiet();
  buckets.clear();
  const more = Object.values(rateLimitsByLimitId || {}).filter((b) => b && (b.limitId || MAIN) !== (rateLimits.limitId || MAIN));
  return [...more, rateLimits].flatMap(hear);
}

left.reader(ID, async () => ((await clis.ready(ID)) ? look() : null));

// app server
class Link {
  constructor() {
    this.n = 0;
    this.open = new Map();
    this.child = clis.run(ID, ["app-server"]);
    this.child.on("error", (err) => this.drop(clis.trouble(ID, err.code === "ENOENT" ? "missing" : "failed", err.message)));
    this.child.on("close", () => this.drop(clis.trouble(ID, /unrecognized subcommand|unexpected argument/.test(this.child.tail) ? "old" : "closed", this.child.tail.trim().split("\n").at(-1).slice(0, 300))));
    clis.lines(this.child.stdout, (m) => this.got(m));
    this.ready = this.hello();
  }

  async hello() {
    const got = await this.call("initialize", { clientInfo: { name: "mun", title: "mun", version: "1" }, capabilities: { experimentalApi: true } });
    this.write({ method: "initialized" });
    return got;
  }

  drop(err) {
    if (link === this) link = null;
    this.gone = err;
    for (const { fail } of this.open.values()) fail(err);
    this.open.clear();
    for (const s of threads.values()) if (s.link === this) s.fail(err);
  }

  write(m) {
    this.child.stdin.write(`${JSON.stringify(m)}\n`);
  }

  call(method, params) {
    return new Promise((done, fail) => {
      if (this.gone) return fail(this.gone);
      const id = ++this.n;
      this.open.set(id, { done, fail });
      this.write({ id, method, params });
    });
  }

  got(m) {
    if (m.method && m.id !== undefined) return this.asked(m);
    if (m.method) return this.told(m.method, m.params || {});
    const w = this.open.get(m.id);
    this.open.delete(m.id);
    if (m.error) w?.fail(clis.trouble(ID, "failed", `Codex stopped. ${m.error.message}`));
    else w?.done(m.result);
  }

  asked({ id, method, params }) {
    const s = threads.get(params?.threadId);
    if (method === "item/tool/call" && s) return s.called(params.callId, params.tool, params.arguments || {}, (text, bad) => this.write({ id, result: { contentItems: [{ type: "inputText", text }], success: !bad } }));
    if (/requestApproval$/.test(method)) return this.write({ id, result: { decision: "decline" } });
    this.write({ id, error: { code: -32601, message: "mun doesn't do this." } });
  }

  told(method, p) {
    if (method === "account/rateLimits/updated" && p.rateLimits) left.patch(ID, hear(p.rateLimits));
    threads.get(p.threadId)?.got(method, p);
  }
}

async function connect() {
  link ||= new Link();
  const l = link;
  await l.ready;
  return l;
}

function mistake(e = {}) {
  const kind = typeof e.codexErrorInfo === "string" ? e.codexErrorInfo : Object.keys(e.codexErrorInfo || {})[0];
  if (kind === "unauthorized") {
    clis.mark(ID, { status: "signedout" });
    return clis.trouble(ID, "signedout");
  }
  if (kind === "usageLimitExceeded" && resets > Date.now()) return Object.assign(clis.trouble(ID, "limit"), { until: resets });
  if (kind === "usageLimitExceeded") return clis.trouble(ID, "limit", e.message);
  return clis.trouble(ID, "failed", `Codex stopped. ${e.message || ""}`.trim());
}

// session
class Codex extends Session {
  maker = "openai";

  constructor(args) {
    super(ID, args);
    this.think = args.think;
    this.names = args.tools.map((t) => t.name).join();
    this.total = null;
  }

  fits({ model, think, tools }) {
    this.model = model;
    this.think = think;
    return tools.map((t) => t.name).join() === this.names;
  }

  async start() {
    this.link = await connect();
    const { thread, model, isolatedDynamicTools } = await begin(this.link, {
      model: this.model,
      system: this.system,
      tools: this.tools,
    });
    this.thread = thread.id;
    this.used = model;
    if (!isolatedDynamicTools) throw clis.trouble(ID, "old");
    threads.set(this.thread, this);
  }

  got(method, p) {
    if (method === "turn/started") this.turn = p.turn.id;
    else if (method === "item/started") {
      if (!fine.includes(p.item.type)) {
        this.fail(clis.trouble(ID, "tools", p.item.type));
        this.interrupt().catch(() => {});
      } else this.stop();
    } else if (method === "item/reasoning/summaryPartAdded") this.stop();
    else if (method === "item/reasoning/summaryTextDelta") this.hear("thinking", p.delta);
    else if (method === "item/agentMessage/delta") this.hear("text", p.delta);
    else if (method === "thread/tokenUsage/updated") this.tally(p.tokenUsage.total);
    else if (method === "turn/completed") this.over(p.turn);
  }

  async over({ status, error }) {
    if (status !== "failed") return this.finish();
    if (error?.codexErrorInfo === "usageLimitExceeded" && resets <= Date.now()) await Promise.race([look().catch(() => {}), new Promise((done) => setTimeout(done, 5000).unref())]);
    this.finish(mistake(error));
  }

  tally(t) {
    const old = this.total || {};
    const more = (k) => (t[k] || 0) - (old[k] || 0);
    this.spend({ input: more("inputTokens"), cached: more("cachedInputTokens"), written: more("cacheWriteInputTokens"), output: more("outputTokens") });
    this.total = t;
  }

  input(text, images) {
    return [{ type: "text", text, text_elements: [] }, ...images.filter((i) => i.type.startsWith("image/")).map((i) => ({ type: "image", url: `data:${i.type};base64,${i.data}` }))];
  }

  async say(text, images) {
    const { turn } = await this.link.call("turn/start", { threadId: this.thread, input: this.input(text, images), summary: "auto", effort: levels[this.think] || "medium", ...(this.model !== "default" && { model: this.model }) });
    this.turn = turn.id;
  }

  steer(text, images) {
    return this.link.call("turn/steer", { threadId: this.thread, expectedTurnId: this.turn, input: this.input(text, images) });
  }

  interrupt() {
    return this.link.call("turn/interrupt", { threadId: this.thread, turnId: this.turn });
  }

  end() {
    threads.delete(this.thread);
    if (!this.link?.gone) this.link?.call("thread/unsubscribe", { threadId: this.thread }).catch(() => {});
    if (!threads.size) quiet();
  }
}

// a thread with only mun's tools
function begin(l, { model, system, tools }) {
  return l.call("thread/start", {
    cwd: clis.place(),
    approvalPolicy: "never",
    sandbox: "read-only",
    environments: [],
    ephemeral: true,
    isolatedDynamicTools: true,
    baseInstructions: system,
    developerInstructions: "Your tools are the ones mun gives you.",
    dynamicTools: tools.map((t) => ({ type: "function", name: t.name, description: t.description, inputSchema: t.params })),
    ...(model !== "default" && { model }),
  });
}

function quiet() {
  const l = link;
  setTimeout(() => {
    if (l !== link || threads.size || l?.open.size) return;
    link = null;
    l?.child.stdin.end();
  }, 60000).unref();
}

export function shut() {
  link?.child.stdin.end();
  link = null;
}

async function open(args) {
  const s = new Codex(args);
  await s.start();
  return s;
}

// one answer
async function ask({ model, system, text, schema, think = "low" }) {
  const s = new Codex({ agent: { id: "", folder: clis.place() }, model, system, tools: [], think });
  s.link = await connect();
  const got = await begin(s.link, { model, system, tools: [] });
  if (!got.isolatedDynamicTools) throw clis.trouble(ID, "old");
  s.thread = got.thread.id;
  threads.set(s.thread, s);
  try {
    s.active = true;
    const { turn } = await s.link.call("turn/start", { threadId: s.thread, input: s.input(text, []), effort: think, ...(schema && { outputSchema: schema }) });
    s.turn = turn.id;
    const out = await s.next();
    return { text: out.text, usage: { ...out.usage, [clis.plan(ID) ? "like" : "as"]: { provider: "openai", model: got.model || model } } };
  } finally {
    s.end();
  }
}

async function models() {
  const l = await connect();
  const { data } = await l.call("model/list", {});
  if (!threads.size) quiet();
  return ["default", ...data.filter((m) => !m.hidden).map((m) => m.model)];
}

const NEEDS = [0, 179];

clis.checker(ID, async () => {
  const l = await connect();
  const { userAgent } = await l.ready;
  const version = /\/(\d+\.\d+\.\d+)/.exec(userAgent)?.[1] || "";
  const [a, b] = version.split(".").map(Number);
  if (a === NEEDS[0] && b < NEEDS[1]) throw clis.trouble(ID, "old");
  const { account, requiresOpenaiAuth } = await l.call("account/read", {});
  if (!threads.size) quiet();
  if (!account && requiresOpenaiAuth) throw clis.trouble(ID, "signedout");
  return { version, plan: account?.type === "chatgpt" };
});

export const codex = () => app(ID, { open, ask, models });
