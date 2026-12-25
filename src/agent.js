import fs from "node:fs";
import path from "node:path";
import * as store from "./store.js";
import * as broker from "./broker.js";
import * as asks from "./asks.js";
import { send, clean } from "./bus.js";
import { tools, fit, hasLong, runTool, pack, endLeft, host, asks as asksItself } from "./tools.js";
import * as rules from "./rules.js";
import { provider, chats } from "./providers/index.js";
import * as plugins from "./plugins.js";
import { explain, disk } from "./errors.js";
import { picks } from "./providers/ollama.js";
import { calls as talksTo } from "../web/md.js";
import { cost, price, known, free } from "./prices.js";
import * as box from "./box.js";
import * as docs from "./docs.js";
import * as mcp from "./mcp.js";
import * as git from "./git.js";
import * as pr from "./pr.js";
import * as jobs from "./jobs.js";
import { adopt } from "./switch.js";
import { apps } from "./clis.js";
import * as guide from "./guide.js";
import { refused, oopsModel } from "./log.js";
import { words } from "./hide.js";
import { indent } from "./output.js";
import { into } from "./into.js";
import { forPages } from "./page/offer.js";
import { shut as closePage } from "./page/view.js";

const MAX_HOP = 10;
const MAX_STEPS = 40;
const MAX_WAITS = 3;
const MAX_SAME = 5;
const AGAIN = (process.env.MUN_RETRY_SECONDS || "5,20,60").split(",").map(Number);
const OFFLINE = Number(process.env.MUN_OFFLINE_SECONDS || 60) * 1000;
const NIGHT = Number(process.env.MUN_OFFLINE_HOURS || 12) * 36e5;
const LOOK = Number(process.env.MUN_LOOK_MS) || 30000;
const MAX_TALK = 12;
const levels = ["off", "low", "medium", "high"];
// a running agent took every message, so over-hop chatter kept it going forever
const due = (r) => r.inbox.some((m) => m.from === "user" || m.hop <= MAX_HOP);
const runners = new Map();
const holds = new Map();
const talk = {};
const hooks = [];

// runner
function end(file, n) {
  const whole = fs.statSync(file, { throwIfNoEntry: false })?.size || 0;
  let size = 1e6;
  while (true) {
    const from = Math.max(0, whole - size);
    const list = chunk(file, from, whole - from).split("\n").slice(from ? 1 : 0).filter(Boolean);
    if (!from || list.length >= n) return list.slice(-n);
    size *= 4;
  }
}

function chunk(file, from, size) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const data = Buffer.alloc(size);
    return data.toString("utf8", 0, fs.readSync(fd, data, 0, size, from));
  } catch {
    return "";
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// the last line is half there if mun was killed while adding it
function lines(file, n) {
  return store.rows(end(file, n).join("\n"));
}

function events(file, n) {
  return [...new Map(lines(file, n).map((e) => [e.n, e])).values()].sort((a, b) => a.n - b.n);
}

const LINES = 3000;

function append(r, name, data) {
  const file = path.join(r.dir, name);
  safe(() => fs.appendFileSync(file, JSON.stringify(data) + "\n"));
  const wrote = (r.wrote[name] = (r.wrote[name] || 0) + 1);
  if (wrote % 500 === 0) safe(() => store.thin(file, LINES));
}

const past = (r) => events(path.join(r.dir, "events.jsonl"), LINES);

const keep = (r, name, data) => store.write(path.join(r.dir, name), JSON.stringify(data));

const untold = () => ({ dirs: [], files: {} });

function make(data) {
  const dir = store.agentDir(data.id);
  for (const name of ["events.jsonl", "log.jsonl"]) safe(() => store.thin(path.join(dir, name), LINES));
  const all = events(path.join(dir, "events.jsonl"), 800);
  const shown = all.slice(-400);
  for (const e of shown) if (e.type === "thinking" && !e.end) Object.assign(e, { end: e.at, cut: true });
  const r = {
    data,
    dir,
    events: shown,
    history: store.read(path.join(dir, "history.json"), []),
    marks: store.read(path.join(dir, "marks.json"), []),
    told: store.read(path.join(dir, "told.json"), untold()),
    inbox: store.read(path.join(dir, "inbox.json"), []),
    status: "idle",
    last: shown.findLast((e) => e.type === "tool" || e.type === "msg")?.label || "",
    hop: 0,
    waits: 0,
    heard: store.read(path.join(dir, "heard.json"), []),
    running: false,
    abort: null,
    seq: all.at(-1)?.n || 0,
    spend: store.read(path.join(dir, "spend.json"), null) || { total: blank(), runs: [] },
    calls: store.read(path.join(dir, "calls.json"), []),
    flying: new Set(),
    wrote: {},
  };
  runners.set(data.id, r);
  const rest = store.read(path.join(dir, "rest.json"), null);
  if (rest) Object.assign(r, { status: rest.status, paused: rest.status === "paused", again: rest.again, until: rest.status === "limit" ? rest.until : 0, rest: JSON.stringify(rest), ...rest.reply });
  recover(r);
  return r;
}

function recover(r) {
  const cut = r.events.filter((e) => e.type === "tool" && ["running", "waiting"].includes(e.status));
  for (const e of cut) {
    Object.assign(e, { status: "failed", output: "mun closed before this finished." });
    persist(r, e);
  }
  const mark = path.join(r.dir, "working");
  if (!fs.existsSync(mark) && cut.every((e) => e.try)) return;
  fs.rmSync(mark, { force: true });
  if (r.paused) return (r.again = true);
  Object.assign(r, { status: "error", last: "mun closed" });
  addEvent(r, { type: "error", text: `mun closed while ${r.data.name} was working. Press Retry to pick up where it stopped.` });
}

export function boot() {
  for (const a of store.listAgents()) {
    const r = make(a);
    const key = r.until && store.getKey(a.keyId);
    if (key) hold(key, a.model, Math.max(r.until, Date.now() + 3000));
  }
}

export function get(id) {
  return runners.get(id);
}

const pid = (r) => r.data.project || "main";

// a racer spends from the agent it stands in for
const payer = (r) => (r.data.as && runners.get(r.data.as)) || r;

function members(p) {
  return [...runners.values()].filter((x) => pid(x) === p);
}

const spenders = (p) => [...runners.values()].filter((x) => pid(payer(x)) === p);

export const crew = (r) => members(pid(r));

function lead(p) {
  const all = members(p);
  return all.find((x) => x.data.lead) || all[0];
}

export function summary(r) {
  const key = store.getKey(r.data.keyId);
  return { ...r.data, lead: lead(pid(r)) === r, paused: !!r.paused, provider: key?.provider, keyLabel: key?.label, free: !!key?.free, status: r.status, line: !!r.line, held: box.holding(r.data.id), last: r.last, queued: r.inbox.length, until: r.until || 0, spent: r.spend.total };
}

function sendAll() {
  for (const r of runners.values()) send({ op: "agent", agent: summary(r) });
}

export function all() {
  return [...runners.values()].filter((r) => !r.data.race).map(summary);
}

const gone = (r) => runners.get(r.data.id) !== r;

function setStatus(r, status) {
  r.status = status;
  if (gone(r)) return;
  saveRest(r);
  send({ op: "agent", agent: summary(r) });
}

let warned = 0;
function safe(fn) {
  try {
    fn();
  } catch (err) {
    if (!disk(err)) throw err;
    if (Date.now() - warned < 60000) return;
    warned = Date.now();
    send({ op: "toast", text: disk(err) });
  }
}

function persist(r, ev) {
  const keep = { ...ev };
  if (keep.output && keep.output.length > 4000) keep.output = keep.output.slice(0, 4000) + "…";
  append(r, "events.jsonl", keep);
}

export function addEvent(r, ev, open = false) {
  ev.n = ++r.seq;
  ev.at = Date.now();
  ev.agentId = r.data.id;
  r.events.push(ev);
  if (r.events.length > 600) r.events.splice(0, r.events.length - 600);
  // hundreds of whole files in memory made the agent's page tens of MB
  const old = r.events.at(-40);
  if (old?.output?.length > 4000 && !["running", "waiting"].includes(old.status)) old.output = old.output.slice(0, 4000) + "…";
  if (!open) persist(r, ev);
  send({ op: "event", event: ev });
  return ev;
}

export function updateEvent(r, ev, done = true) {
  if (!r.events.includes(ev)) return;
  send({ op: "event", event: ev });
  if (done) persist(r, ev);
}

export function log(r, entry) {
  const line = { at: Date.now(), ...entry };
  if (line.text?.length > 2000) line.text = line.text.slice(0, 2000) + "…";
  if (line.output?.length > 600) line.output = line.output.slice(0, 600) + "…";
  append(r, "log.jsonl", line);
  send({ op: "log", agentId: r.data.id, entry: line });
}

export function calls(id) {
  return runners.get(id).calls;
}

export function runs(id) {
  const r = runners.get(id);
  const all = withAsks(id, past(r));
  const out = [];
  let prev;
  for (const e of all) {
    if (!out.length || (e.type === "msg" && e.dir === "in" && !(prev?.type === "msg" && prev.dir === "in"))) out.push([]);
    out.at(-1).push(e);
    prev = e;
  }
  return out.slice(-30).map((events) => ({ start: events[0].at, end: events.at(-1).end || events.at(-1).at, events }));
}

export function withAsks(id, list) {
  return asks.join(list, lines(path.join(runners.get(id).dir, "log.jsonl"), 3000));
}

export function readLog(id) {
  const r = runners.get(id);
  const file = path.join(r.dir, "log.jsonl");
  return { file, log: lines(file, 1000) };
}

function saveHistory(r) {
  keep(r, "history.json", r.history);
  keep(r, "marks.json", r.marks);
  keep(r, "told.json", r.told);
}

function saveInbox(r) {
  if (r.inbox.length) safe(() => keep(r, "inbox.json", r.inbox));
  else fs.rmSync(path.join(r.dir, "inbox.json"), { force: true });
}

// a job that was paused or waiting for a limit was dropped when mun closed
const reply = ["owe", "back", "asker", "ask", "room", "hop", "worked", "debating"];

function saveRest(r) {
  const rest = ["paused", "limit", "budget"].includes(r.status) ? JSON.stringify({ status: r.status, until: r.until || 0, again: !!(r.again || r.running), reply: Object.fromEntries(reply.map((k) => [k, r[k]])) }) : "";
  if (rest === (r.rest || "")) return;
  r.rest = rest;
  const file = path.join(r.dir, "rest.json");
  safe(() => (rest ? store.write(file, rest) : fs.rmSync(file, { force: true })));
}

// limits
const blank = () => ({ input: 0, cached: 0, written: 0, output: 0, cost: 0, priced: true, saved: 0, cheap: 0 });

function add(to, u) {
  for (const k of ["input", "cached", "written", "output"]) to[k] += u[k] || 0;
  if (u.guess) to.priced = false;
  to.cost += u.cost;
  if (u.saved) to.saved = (to.saved || 0) + u.saved;
  if (u.main) to.cheap = (to.cheap || 0) + 1;
}

// calls
const shot = 3240;
const hide = ["signature", "encrypted_content", "id", "type", "role", "tool_use_id", "call_id", "images", "cache_control", "tool_call_id", "via"];

function sizes(history) {
  const s = { chat: 0, results: 0, shots: 0, past: 0 };
  const walk = (v, into) => {
    if (typeof v === "string") return (s[into] += v.length);
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, into));
    if (["image", "input_image", "document", "input_file"].includes(v.type) || v.inlineData || v.image_url || v.file_data) return (s.shots += shot);
    if (v.type === "thinking" || v.type === "redacted_thinking" || v.type === "reasoning" || v.thought) into = "past";
    if (v.type === "tool_result" || v.type === "function_call_output" || v.functionResponse || v.role === "tool") into = "results";
    for (const [k, x] of Object.entries(v)) if (!hide.includes(k)) walk(x, k.startsWith("reasoning") ? "past" : into);
  };
  for (const m of history) {
    walk(m, "chat");
    s.shots += (m.images?.length || 0) * shot;
  }
  return s;
}

function note(r, key, model, u, kind, sent, said = 0) {
  const all = Object.values(sent).reduce((a, b) => a + b, 0) || 1;
  const parts = Object.fromEntries(Object.entries(sent).map(([k, v]) => [k, Math.round((u.input * v) / all)]));
  const reply = Math.min(u.output, Math.round(said / 3.6));
  Object.assign(parts, { think: u.output - reply, reply });
  const by = u.as || { provider: bill(key), model };
  const real = u.real ? u.cost / (cost(by.provider, by.model, u) || 1) : 1;
  const p = price(by.provider, by.model, u.input).map((n) => n * real);
  const ins = cost(by.provider, by.model, { ...u, output: 0 }) * real;
  const costs = {};
  for (const k of Object.keys(parts)) costs[k] = ["think", "reply"].includes(k) ? (parts[k] * p[2]) / 1e6 : u.input ? (ins * sent[k]) / all : 0;
  r.calls.push({ at: Date.now(), kind, model, input: u.input, cached: u.cached || 0, output: u.output, cost: u.cost, guess: u.guess, parts, costs });
  if (r.calls.length > 200) r.calls.splice(0, r.calls.length - 200);
  safe(() => keep(r, "calls.json", r.calls));
  send({ op: "call", agentId: r.data.id, call: r.calls.at(-1) });
}

const bill = (key) => (key.free ? "free" : key.provider);
const tokens = (sent, said) => ({ input: Math.round(Object.values(sent).reduce((a, b) => a + b, 0) / 3), output: Math.round(said / 3) });

const amount = (n) => (Number.isFinite(+n) && n > 0 ? +n : 0);

const helper = (r, key) => (!key.app && r.data.cheap && r.data.cheap !== r.data.model && r.cheapOff !== r.data.cheap ? r.data.cheap : "");

function count(key, model, usage, r, main, kind, sent, said) {
  if (usage) {
    usage = { ...usage, input: amount(usage.input), output: amount(usage.output), ...(usage.cost !== undefined && { cost: amount(usage.cost) }) };
    usage.cached = Math.min(amount(usage.cached), usage.input);
    usage.written = Math.min(amount(usage.written), usage.input - usage.cached);
  }
  const u = usage?.input || usage?.output || free(bill(key)) ? { input: 0, output: 0, ...usage } : { ...tokens(sent, said), guess: true };
  const by = u.as || { provider: bill(key), model };
  u.real = u.cost !== undefined;
  u.cost ??= cost(by.provider, by.model, u);
  u.guess ||= !u.real && !known(by.provider, by.model);
  if (main) Object.assign(u, { main, saved: u.guess || !known(bill(key), main) ? 0 : Math.max(0, cost(bill(key), main, u) - u.cost) });
  send({ op: "usage", keyId: key.id, usage: store.addUsage(key.id, u, !["ollama", "test"].includes(key.provider)) });
  if (!r) return;
  if (kind && !(key.app && !u.input && !u.output)) note(r, key, model, u, kind, sent, said);
  add(r.spend.total, u);
  if (r.running) {
    add(r.run, u);
    r.run.steps++;
    if (kind !== "router") jobs.spend(r.data.id, key, main || model, helper(r, key), u);
  }
  safe(() => keep(r, "spend.json", r.spend));
  send({ op: "spend", agentId: r.data.id, spend: r.spend });
  const p = payer(r);
  if (p !== r) {
    add(p.spend.total, u);
    safe(() => keep(p, "spend.json", p.spend));
    send({ op: "spend", agentId: p.data.id, spend: p.spend });
  }
  near(p);
}

// budgets
const dollars = (n) => `$${n.toFixed(2)}`;
const used = (n, list) => (list.every((x) => x.spend.total.priced !== false) ? "" : "~") + dollars(n);
const flying = (list) => list.flatMap((x) => [...x.flying]);
const sum = (list) => list.reduce((n, x) => n + x.cost, 0);
const waiters = [];

function land() {
  for (const go of waiters.splice(0)) go();
}

function tight(r, next) {
  const p = store.getProject(pid(r));
  const full = (cap, spent, list) => cap && list.length && spent + sum(list) + next > cap;
  return next > 0 && (full(r.data.cap, r.spend.total.cost, flying([r])) || full(p?.cap, projectSpent(pid(r)), flying(members(pid(r)))));
}

async function turn(r, key, models, sent, wait = () => {}) {
  if (chats.includes(key.provider)) await provider(key).warm();
  const last = r.calls.findLast((c) => c.kind === "step");
  const guess = { input: Math.max(tokens(sent, 0).input, last?.input || 0), output: last?.output || 1000 };
  const call = { cost: Math.max(...models.map((m) => cost(bill(key), m, guess))) };
  const p = payer(r);
  while (true) {
    await wait();
    if (over(p) || r.abort?.signal.aborted) return null;
    if (!tight(p, call.cost)) break;
    await new Promise((done) => waiters.push(done));
  }
  p.flying.add(call);
  return () => {
    p.flying.delete(call);
    land();
  };
}

export function projectSpent(p) {
  return members(p).reduce((n, x) => n + x.spend.total.cost, store.getProject(p)?.past?.cost || 0);
}

function over(r) {
  const cap = r.data.cap;
  if (cap && r.spend.total.cost >= cap) return `${r.data.name} has spent ${used(r.spend.total.cost, [r])} of its ${dollars(cap)} budget.`;
  const p = store.getProject(pid(r));
  const spent = projectSpent(pid(r));
  if (p?.cap && spent >= p.cap) return `The ${p.name} project has spent ${used(spent, members(pid(r)))} of its ${dollars(p.cap)} budget.`;
}

function near(r) {
  const cap = r.data.cap;
  const spent = r.spend.total.cost;
  if (cap && spent >= cap * 0.8 && spent < cap && r.data.warned80 !== cap) {
    store.updateAgent(r.data.id, { warned80: cap });
    const text = `${r.data.name} has used ${used(spent, [r])} of its ${dollars(cap)} budget. It stops when it reaches the cap.`;
    addEvent(r, { type: "note", text });
    send({ op: "budget", text });
  }
  const p = store.getProject(pid(r));
  const all = projectSpent(pid(r));
  if (p?.cap && all >= p.cap * 0.8 && all < p.cap && p.warned80 !== p.cap) {
    store.setProject(p.id, { warned80: p.cap });
    send({ op: "budget", text: `The ${p.name} project has used ${used(all, members(pid(r)))} of its ${dollars(p.cap)} budget. Its agents stop when it reaches the cap.` });
  }
}

function block(r, why) {
  if (r.status !== "budget") {
    addEvent(r, { type: "note", text: `Stopped: ${why} Raise the budget to keep going.` });
    log(r, { kind: "note", text: `Stopped by the budget. ${why}` });
  }
  setStatus(r, "budget");
}

export function unblock(p) {
  for (const r of spenders(p)) if (r.status === "budget" && !over(payer(r))) {
    setStatus(r, "idle");
    if (due(r) || r.again) wake(r);
  }
  land();
}

function held(key, model) {
  const at = holds.get(`${key.id}/${model}`) || 0;
  return at > Date.now() ? at : 0;
}

function hold(key, model, until) {
  const id = `${key.id}/${model}`;
  if (holds.get(id) >= until) return;
  holds.set(id, until);
  const wait = () => setTimeout(check, Math.min(until - Date.now(), LOOK)).unref();
  const check = () => {
    if (holds.get(id) !== until) return;
    if (until > Date.now()) return wait();
    holds.delete(id);
    for (const r of runners.values()) {
      if (!r.until || r.data.keyId !== key.id || r.data.model !== model) continue;
      r.until = 0;
      addEvent(r, { type: "note", text: "The limit has reset, so it's trying again." });
      wake(r);
    }
  };
  wait();
}

const shared = new Set(["make_agent", "list_tasks", "add_task", "update_task", "remember", "forget", "offer_rule"]);

const isLocal = (r) => ["ollama", "lmstudio"].includes(store.getKey(r.data.keyId)?.provider);

// a done task still counts so the tool list stays the same while an agent works and the cache holds
const hasBoard = (r) => members(pid(r)).length > 1 || store.listTasks().some((t) => store.inProject(t, pid(r)));

function toolsFor(r) {
  const names = r.data.race ? ["user"] : ["user", "everyone", ...members(pid(r)).filter((x) => x !== r).map((x) => x.data.name)];
  return fit(tools, isLocal(r), r.long)
    .filter((t) => t.name !== "computer" || (r.data.screen && box.on()))
    .filter((t) => t.name !== "view_page" || forPages(r))
    .filter((t) => t.name !== "show_plan" || r.data.plan)
    .filter((t) => (r.data.race ? !shared.has(t.name) : t.name !== "make_agent" || lead(pid(r)) === r))
    .filter((t) => !["list_tasks", "update_task"].includes(t.name) || hasBoard(r))
    .map((t) => (t.name === "send_message" ? { ...t, params: { ...t.params, properties: { ...t.params.properties, to: { type: "string", enum: names } } } } : t))
    .map((t) => (t.name === "run_command" ? command(r, t) : t))
    .concat(mcp.toolsFor(r.data.mcp), plugins.tools(r.data));
}

function command(r, t) {
  // a failed test read as passed once its output went through tail
  const whole = isLocal(r) ? "" : " Long output is cut to its start and end for you, so don't pipe it into head or tail, which hides failures and the exit code.";
  if (!box.on()) return { ...t, description: `Run a shell command on the user's computer with your folder as the working directory. Times out after 2 minutes.${whole} Give a reason. Every command needs the user's permission, because it can reach outside your folder.${process.platform === "win32" ? ` ${host}` : ""}` };
  if (!r.data.full) return { ...t, description: `Run a shell command in your Linux box, which holds only your folder, mounted at /work, and ${box.online() ? "has internet" : "has no internet"}. Times out after 2 minutes.${whole} Give a reason.` };
  return { ...t, description: `Run a shell command with your folder as the working directory. Times out after 2 minutes.${whole} Give a reason. You have full access, so it runs on the user's computer by default. Set where to box to run it in your Linux box instead, which holds only your folder, mounted at /work, and ${box.online() ? "has internet" : "has no internet"}. Use the box for installs, network tests and anything risky.`, params: { ...t.params, properties: { ...t.params.properties, where: { type: "string", enum: ["host", "box"] } } } };
}

// chat
function who(name, p) {
  const n = String(name || "").trim().toLowerCase();
  if (["user", "you", "human"].includes(n)) return "user";
  if (["everyone", "all", "@everyone"].includes(n)) return "everyone";
  const hit = members(p).find((x) => x.data.name.toLowerCase() === n);
  return hit ? hit.data.name : null;
}

// mun's own notices show as from mun
const taken = (name, p) => who(name, p) || String(name).trim().toLowerCase() === "mun";

export function onPost(fn) {
  hooks.push(fn);
}

export function tell(id, text, extra = {}) {
  const r = runners.get(id);
  const at = r.seq + 1;
  deliver(r, { id: store.newId(), from: "user", to: r.data.name, text, hop: 0, at: Date.now(), room: false, project: pid(r), ...extra });
  return at;
}

// a failed test comes back as mun's line, so nobody mistakes what it printed for the user's words
export function nudge(id, text) {
  const r = runners.get(id);
  r.waits = 0;
  r.inbox.push({ id: store.newId(), from: "mun", to: r.data.name, text, hop: 0, at: Date.now(), room: false, project: pid(r), answer: ["user"] });
  saveInbox(r);
  wake(r);
}

export function post({ from, to, text, hop = 0, room = false, files = [], project = "main", task, all: each = false, re, trail, typed, marks, test }) {
  const target = who(to, project);
  if (!target) return null;
  if (target === from && !["user", "everyone"].includes(target)) return null;
  each = each && from === "user" && target === "everyone";
  if (from === "user") talk[project] = 0;
  for (const hook of hooks) {
    const took = hook({ from, to: target, text: String(text), files, project, all: each, typed, task, marks });
    if (took) return took;
  }
  const msg = { id: store.newId(), from, to: target, text: String(text), hop, at: Date.now(), room: room || target === "everyone", project };
  if (each) Object.assign(msg, { all: true, ask: members(project).map((r) => r.data.name) });
  if (re) msg.re = re;
  if (typed) msg.typed = true;
  if (marks) msg.marks = marks;
  if (test) msg.test = test;
  if (files.length) msg.files = files.map((f) => ({ id: f.id, name: f.name, type: f.type, size: f.size, image: f.image }));
  if (task) msg.task = task;
  if (trail) Object.assign(msg, trail);
  store.pushChat(msg);
  send({ op: "chat", msg });
  if (target === "everyone" && from === "user") {
    const all = members(project);
    const called = all.length === 1 || each ? all : named(msg.text, all);
    for (const r of called) {
      for (const m of caught(r)) deliver(r, m, true);
      deliver(r, msg);
    }
    if (called.length === 1) claim(msg, called[0]);
    const others = all.filter((r) => !called.includes(r));
    for (const r of others) hear(r, msg);
    if (!called.length) route(msg, others);
    return msg;
  }
  const r = members(project).find((x) => x.data.name === target);
  if (r) deliver(r, msg);
  // answers to an ask-all stay apart so no agent copies another
  if (msg.room && from !== "user" && !re) {
    talk[project] = (talk[project] || 0) + 1;
    const rest = members(project).filter((x) => x.data.name !== from && x !== r);
    // a message to the user waits for the user even when it names another agent
    // naming an agent skipped the talk limit so agents could keep waking each other
    const called = r || target === "user" || talk[project] > MAX_TALK ? [] : named(msg.text, rest);
    for (const x of called) {
      for (const m of caught(x)) deliver(x, m, true);
      deliver(x, msg);
    }
    if (called.length === 1) claim(msg, called[0]);
    const others = rest.filter((x) => !called.includes(x));
    for (const x of others) hear(x, msg);
    if (!r && target !== "user" && !called.length) route(msg, others);
  }
  return msg;
}

function size(n) {
  return n < 1e3 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1e3)} KB` : `${(n / 1e6).toFixed(1)} MB`;
}

function save(r, msg) {
  return (msg.files || []).map((f) => {
    if (f.path || (f.image && msg.from === "user")) return f;
    const top = fs.realpathSync(r.data.folder);
    const plain = (d) => {
      const stat = fs.lstatSync(d, { throwIfNoEntry: false });
      return !stat || (stat.isDirectory() && !stat.isSymbolicLink());
    };
    let sub = "attachments";
    for (let n = 2; !plain(path.join(top, sub)); n++) sub = `attachments-${n}`;
    const dir = path.join(top, sub);
    fs.mkdirSync(dir, { recursive: true });
    if (fs.realpathSync(dir) !== dir) throw new Error("The attachments folder moved while mun was saving into it.");
    const ext = path.extname(f.name);
    let name = f.name;
    for (let n = 2; fs.lstatSync(path.join(dir, name), { throwIfNoEntry: false }); n++) name = `${path.basename(f.name, ext)}-${n}${ext}`;
    into({ full: path.join(dir, name), show: `${sub}/${name}` }, (p) => fs.copyFileSync(store.getUpload(f.id).file, p, fs.constants.COPYFILE_EXCL));
    return { ...f, path: `${sub}/${name}` };
  });
}

function deliver(r, msg, quiet = false) {
  const files = save(r, msg);
  if (msg.from === "user") {
    r.planned = false;
    r.waits = 0;
  }
  r.inbox.push({ ...msg, files });
  saveInbox(r);
  addEvent(r, { type: "msg", dir: "in", from: msg.from, to: msg.to, text: msg.text, files, msg: msg.id, ...(msg.debate && { debate: msg.debate }), ...(msg.marks && { marks: msg.marks }), ...(msg.test && { test: msg.test.command }) });
  log(r, { kind: "msg", dir: "in", from: msg.from, to: msg.to, text: msg.text });
  for (const f of files) log(r, { kind: "file", text: `${f.name} (${size(f.size)}) from ${msg.from === "user" ? "you" : msg.from}`, output: f.path ? `Saved at ${path.join(r.data.folder, f.path)}` : "Shown to the model as an image." });
  if (files.length) send({ op: "files", agentId: r.data.id });
  if (quiet) return;
  if (msg.hop <= MAX_HOP) wake(r);
  else {
    addEvent(r, { type: "note", text: "Agents have passed messages back and forth a lot, so this one waits until you post." });
    setStatus(r, r.status);
  }
}

// router
let routing = Promise.resolve();

export function warn(project, text, extra = {}) {
  const msg = { id: store.newId(), from: "mun", to: "user", text, hop: 0, at: Date.now(), room: false, project, ...extra };
  safe(() => store.pushChat(msg));
  send({ op: "chat", msg });
}

function hear(r, msg) {
  r.heard.push(msg);
  if (r.heard.length > 30) r.heard.splice(0, r.heard.length - 30);
  safe(() => keep(r, "heard.json", r.heard));
}

function caught(r) {
  if (r.heard.length) fs.rmSync(path.join(r.dir, "heard.json"), { force: true });
  return r.heard.splice(0);
}

function route(msg, list) {
  if (!list.length) return;
  send({ op: "routing", project: msg.project, id: msg.id, on: true });
  routing = routing.then(() => decide(msg, list)).catch(() => {}).then(() => send({ op: "routing", project: msg.project, id: msg.id, on: false }));
}

async function routerFor(p) {
  const set = store.settings().router;
  const key = set?.keyId && store.getKey(set.keyId);
  if (key) return { key, model: set.model };
  const tag = (store.settings().models || picks).find((m) => m.name === "Granite")?.tag;
  for (const k of store.listKeys().filter((k) => k.provider === "ollama")) {
    const key = store.getKey(k.id);
    if ((await provider(key).models().catch(() => [])).includes(tag)) return { key, model: tag };
  }
  const head = lead(p);
  return { key: store.getKey(head.data.keyId), model: head.data.model };
}

function named(text, list) {
  return list.filter((r) => talksTo(text, r.data.name));
}

function parse(text) {
  const s = String(text).replace(/<think>[\s\S]*?<\/think>/g, "").replace(/```(json)?/g, "");
  for (const m of [s.match(/\{[\s\S]*\}/), s.match(/\[[\s\S]*\]/)]) {
    try {
      const d = JSON.parse(m[0]);
      const list = Array.isArray(d) ? d : d.agents;
      if (Array.isArray(list)) return list;
      const keyed = Object.entries(d.agents || d).filter(([, v]) => v && typeof v === "object" && "step_in" in v);
      if (keyed.length) return keyed.map(([name, v]) => ({ name, ...v }));
    } catch {}
  }
  return null;
}

function claim(msg, r) {
  if (!msg.task || !store.listTasks().some((t) => t.id === msg.task && t.to === "everyone")) return;
  send({ op: "task", task: store.updateTask(msg.task, { to: r.data.name }) });
}

function join(r, reason) {
  log(r, { kind: "join", text: `Router: steps in. ${reason}` });
  addEvent(r, { type: "note", text: `Stepped in: ${reason}` });
  for (const m of caught(r)) deliver(r, m, true);
  wake(r);
}

async function decide(msg, list) {
  const entry = { id: store.newId(), at: Date.now(), from: msg.from, to: msg.to, text: msg.text.slice(0, 1000), decisions: [] };
  const quiet = (why, fix = "") => {
    entry.error = why;
    for (const r of list) log(r, { kind: "skip", text: `Router: stays quiet. ${why}` });
    if (msg.from === "user") warn(msg.project, `No one answered. ${why}${fix ? ` ${fix}` : ""}`);
  };
  try {
    if (talk[msg.project] > MAX_TALK) return quiet("The agents have talked a lot since your last message, so everyone waits for you.");
    const { key, model } = await routerFor(msg.project);
    Object.assign(entry, { model, provider: key.provider, key: key.label });
    if (held(key, model)) return quiet(`${key.label} is waiting for its limit to reset, so no one stepped in.`);
    const head = lead(msg.project);
    if (over(head)) return quiet("The budget is used up, so no one stepped in.");
    const chat = store.chatLog().filter((m) => m.room && m.id !== msg.id && store.inProject(m, msg.project)).slice(-20).map((m) => `${m.from} to ${m.to}: ${indent(m.text.length > 400 ? m.text.slice(0, 400) + "…" : m.text)}`).join("\n");
    const system = "You route messages in mun, where several AI agents share a group chat with the user. For each agent listed, decide whether the newest message needs that agent to act right now.";
    const text = `Agents:\n${list.map((r) => `- ${r.data.name}${r === head ? " (lead)" : ""}: ${indent(r.data.role || "no role given")}`).join("\n")}\n\nThe chat so far:\n${chat || "(nothing yet)"}\n\nNewest message, from ${msg.from} to ${msg.to}:\n${indent(msg.text)}\n\nAn agent steps in only if the newest message needs something its role does, no one has done it yet, and it is its turn. If another agent's part has to come first, or someone else is already on it, it stays quiet. No one stepping in is a fine answer when nothing needs doing, like thanks, a greeting or a goodbye.${list.includes(head) ? ` If the message needs an answer but it's unclear whose part it is, ${head.data.name}, the lead, steps in. When another agent's role covers it, the lead stays quiet and doesn't step in just to pass it on.` : ""}\n\nAnswer with JSON only, with an entry for every agent: {${list.map((r) => `${JSON.stringify(r.data.name)}:{"reason":"why, in a few words","step_in":true or false}`).join(",")}}`;
    const start = Date.now();
    // a list let small models answer for one agent and stop, so each agent gets its own key
    const names = list.map((r) => r.data.name);
    // reason comes first so a small model thinks before it decides
    const one = { type: "object", properties: { reason: { type: "string" }, step_in: { type: "boolean" } }, required: ["reason", "step_in"], additionalProperties: false };
    const schema = { type: "object", properties: Object.fromEntries(names.map((n) => [n, one])), required: names, additionalProperties: false };
    const sent = { system: system.length, chat: text.length };
    const end = await turn(head, key, [model], sent);
    if (!end) return quiet("The budget is used up, so no one stepped in.");
    let res;
    try {
      res = await provider(key).ask({ model, system, text, max: 600, schema });
      entry.ms = Date.now() - start;
      count(key, model, res.usage, head, null, "router", sent, res.text.length);
    } finally {
      end();
    }
    const got = parse(res.text);
    if (!got) {
      entry.raw = clean(res.text).slice(0, 2000);
      const go = list.filter((r) => r === head && msg.to === "everyone");
      if (!go.length) return quiet("The router's answer wasn't readable, so no one stepped in.");
      const why = "The router's answer wasn't readable, so the lead steps in.";
      entry.error = why;
      for (const r of list) {
        entry.decisions.push({ name: r.data.name, yes: go.includes(r), reason: go.includes(r) ? why : "The router's answer wasn't readable." });
        if (go.includes(r)) join(r, why);
      }
      if (go.length === 1) claim(msg, go[0]);
      return;
    }
    for (const r of list) {
      const d = got.find((x) => String(x.name).toLowerCase() === r.data.name.toLowerCase());
      const yes = d?.step_in === true;
      const reason = String(d?.reason || "The router gave no answer for this agent.").slice(0, 300);
      entry.decisions.push({ name: r.data.name, yes, reason });
      if (!yes) {
        log(r, { kind: "skip", text: `Router: stays quiet. ${reason}` });
        continue;
      }
      join(r, reason);
    }
    const picked = list.filter((r) => entry.decisions.find((d) => d.name === r.data.name)?.yes);
    if (picked.length === 1) claim(msg, picked[0]);
  } catch (err) {
    const { key, model } = await routerFor(msg.project).catch(() => ({ key: { provider: "?" }, model: "" }));
    const why = explain(err, key, model);
    if (why.until) hold(key, model, why.until);
    entry.raw = clean(why.raw).slice(0, 2000);
    oopsModel(err, key, model, words(store.chatLog(), members(msg.project).map((r) => [r.data.name, r.data.role])));
    quiet(clean(why.line), clean(why.fix));
  } finally {
    store.addRoute(entry);
    send({ op: "route", entry });
  }
}

function roster(r) {
  const head = lead(pid(r));
  const others = members(pid(r)).filter((x) => x !== r).map((x) => `${x.data.name}${x === head ? " (lead)" : ""}${x.data.role ? ` (${x.data.role})` : ""}`);
  if (!others.length) return "[agents] There are no other agents right now.";
  return indent(`[agents] ${head === r ? "You are the lead. " : ""}Other agents you can message: ${others.join(", ")}.`);
}

// answers
function owed(m) {
  if (!m) return null;
  if (m.answer) return { to: m.answer[0], up: m.answer.slice(1), via: m.from };
  return { to: m.from, up: m.up || [], small: m.small };
}

function trail(r, to) {
  const o = r.owe;
  if (["user", "everyone"].includes(to) || r.debating) return {};
  if (o?.to === to) return o.up.length && (!o.small || r.worked) ? { answer: o.up } : {};
  return { job: true, up: o ? [o.to, ...o.up] : [], ...(o?.via === to && { small: true }) };
}

function inboxText(r) {
  const now = roster(r);
  r.room ||= r.inbox.some((m) => m.room);
  const local = ["ollama", "test", "codex", ...chats].includes(store.getKey(r.data.keyId)?.provider);
  const lines = r.inbox.map((m) => m.from === "mun" ? `[test] ${indent(m.text)}` : [`[chat] ${m.from === "user" ? "user" : m.from} to ${m.all || m.to === r.data.name ? "you" : m.to}: ${m.text}`, ...(m.files || []).map((f) => `[attached] ${f.name} (${size(f.size)}) ${f.path ? `saved at ${f.path}${f.type === "application/pdf" && !local ? ", also shown to you" : docs.isDoc(f.name) ? ", read_file gives its text" : ""}` : "image, shown to you"}`), ...(m.test ? [`[test] ${m.test.note}`] : [])].map((l) => indent(l)).join("\n"));
  const images = r.inbox.flatMap((m) => m.files || []).filter((f) => f.image || (f.type === "application/pdf" && !local)).map((f) => ({ type: f.type, name: f.name, data: fs.readFileSync(store.getUpload(f.id).file).toString("base64") }));
  const last = r.inbox.at(-1);
  const end = last.from === "mun" ? { ...last, from: "user" } : last;
  // the others still see a reply to the user after an everyone message and it skips a router call that mostly picks no one
  r.back = end.to === "everyone" && end.from !== "user" ? "everyone" : end.from;
  r.asker = end.from;
  r.owe = end.debate && end.from !== "user" ? null : owed(r.inbox.findLast((m) => m.job || m.answer || m.from === "user"));
  r.worked = false;
  r.debating = !!end.debate;
  r.ask = end.all ? end.id : null;
  r.said = r.inbox.some((m) => m.marks) ? "" : r.inbox.filter((m) => m.typed).map((m) => m.text).join("\n");
  r.hop = Math.max(...r.inbox.map((m) => m.hop), 0);
  r.inbox = [];
  saveInbox(r);
  setStatus(r, r.status);
  if (now !== r.roster) {
    r.roster = now;
    lines.unshift(now);
  }
  return { text: lines.join("\n"), images };
}

async function take(r, api, signal) {
  const list = r.inbox.some((m) => m.from !== "mun") && (await guided(r, signal));
  const msgs = r.inbox.slice();
  const told = { ...r.told.files };
  const at = r.history.length;
  const last = at ? JSON.parse(JSON.stringify(r.history[at - 1])) : null;
  const box = inboxText(r);
  const notes = list ? follow(r, guide.fresh(r.told, list), guide.stale(r.told, list)) : "";
  api.addUser(r.history, [notes, box.text].filter(Boolean).join("\n"), box.images);
  r.marks.push({ at, msgs, told, last: r.history.length === at ? last : null });
}

// project notes
async function guided(r, signal, near) {
  const was = r.status;
  const wait = () => setStatus(r, "waiting");
  const done = (req, choice, stopped) => log(r, { ...asks.entry(req), n: r.seq + 1, answer: asks.verdict(req, choice, stopped) });
  const list = await guide.ready(r.data, r.told, near, { signal, wait, done });
  if (signal.aborted) throw new Error("Stopped.");
  if (r.status !== was) setStatus(r, was);
  return list;
}

function follow(r, news, old = []) {
  if (news.length) addEvent(r, { type: "note", text: `Follows ${news.map((n) => n.path).join(" and ")}.` });
  if (old.length) addEvent(r, { type: "note", text: `No longer follows ${old.join(" and ")}.` });
  return guide.brief(r.told, news, old);
}

async function nearby(r, calls, signal) {
  const { dirs, own } = guide.near(r.data, calls);
  const news = dirs.filter((d) => !r.told.dirs.includes(d));
  r.told.dirs.push(...news);
  const list = await guided(r, signal, news.filter((d) => !own.has(d)));
  return follow(r, guide.fresh(r.told, list));
}

function prune(history) {
  const shots = history.filter((m) => JSON.stringify(m).includes("[screen] The screenshot"));
  for (const m of shots.slice(0, -2)) {
    if (Array.isArray(m.content)) m.content = m.content.filter((p) => !["image", "input_image", "image_url"].includes(p.type));
    if (Array.isArray(m.parts)) m.parts = m.parts.filter((p) => !p.inlineData);
    delete m.images;
  }
}

// trim
// cloud kept every old result and one big command output rode along on every later call
// cutting once when a new message comes in costs one cache rewrite since cut results stay short
// a note at the end got skipped and a small model said a line past the cut wasn't in the file
// errors land at the end of command output so keep both ends
const OLD = 4000;
const HEAD = 600;
const TAIL = 900;

const trim = (s) => (typeof s === "string" && s.length > OLD ? `[mun cut this old result from ${s.length} characters to its start and end. The middle is gone, so run the tool again before you answer from it.]\n${s.slice(0, HEAD)}\n[...]\n${s.slice(-TAIL)}` : s);

// many big files read in one step went over the model's limit
const MOST_AT_ONCE = 300000;

// every file an agent wrote rode along on every later call
const GIVEN = 2000;

function slim(name, input) {
  if (!input || typeof input !== "object" || ["send_message", "show_plan"].includes(name)) return input;
  if (!Object.values(input).some((v) => typeof v === "string" && v.length > GIVEN)) return input;
  return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, typeof v === "string" && v.length > GIVEN ? `[mun took these ${v.length} characters out of the chat after the tool ran]` : v]));
}

function slimText(name, text) {
  if (!(text?.length > GIVEN)) return text;
  try {
    return JSON.stringify(slim(name, JSON.parse(text)));
  } catch {
    return text;
  }
}

export function shorten(history, upto) {
  for (const m of history.slice(0, upto)) {
    if (m.type === "function_call_output") m.output = trim(m.output);
    if (m.type === "function_call") m.arguments = slimText(m.name, m.arguments);
    if (m.role === "tool" && typeof m.content === "string") m.content = trim(m.content);
    for (const x of m.results || []) x.output = trim(x.output);
    for (const c of m.tool_calls || []) if (c.function) c.function.arguments = typeof c.function.arguments === "string" ? slimText(c.function.name, c.function.arguments) : slim(c.function.name, c.function.arguments);
    if (Array.isArray(m.content)) for (const b of m.content) {
      if (b.type === "tool_result") b.content = trim(b.content);
      if (b.type === "tool_use") b.input = slim(b.name, b.input);
    }
    for (const p of m.parts || []) {
      for (const k of ["output", "error"]) if (p.functionResponse?.response?.[k]) p.functionResponse.response[k] = trim(p.functionResponse.response[k]);
      const args = p.functionCall && slim(p.functionCall.name, p.functionCall.args);
      if (!args || args === p.functionCall.args) continue;
      p.functionCall.args = args;
      if (p.thoughtSignature) p.thoughtSignature = "skip_thought_signature_validator";
    }
  }
}

// how long each company keeps a chat it has read
const KEPT = { anthropic: 5, openai: 30, chatgpt: 30 };
const AHEAD = 6;

function cold(r, key) {
  const last = r.calls.findLast((c) => c.kind === "step" && c.model === r.data.model);
  return !last || Date.now() - last.at > (KEPT[key.provider] || 5) * 60e3;
}

// everything after a cut is read again at full price while a read from the cache costs a twentieth
export function pays(history, key, model) {
  const at = history.findIndex(heft);
  if (at < 0) return false;
  const gone = history.reduce((n, m) => n + heft(m), 0);
  const left = weigh(history.slice(at)) - gone;
  const [full, kept] = known(bill(key), model)?.[0] ? price(bill(key), model) : [1, 0.1];
  return gone * kept * AHEAD > left * (full * 1.25 - kept);
}

// one long job never got a new message so nothing in it was ever cut
// cutting in bulk keeps most calls on the cache
const bulk = { most: 120000, keep: 40000 };
const small = { most: 40000, keep: 16000 };

// how much of a message shorten would take out
function heft(m) {
  const got = (s) => (typeof s === "string" && s.length > OLD ? s.length : 0);
  const gave = (name, v) => (typeof v === "string" ? (slimText(name, v) === v ? 0 : v.length) : slim(name, v) === v ? 0 : JSON.stringify(v).length);
  let n = m.type === "function_call_output" ? got(m.output) : m.type === "function_call" ? gave(m.name, m.arguments) : m.role === "tool" ? got(m.content) : 0;
  for (const x of m.results || []) n += got(x.output);
  for (const c of m.tool_calls || []) if (c.function) n += gave(c.function.name, c.function.arguments);
  if (Array.isArray(m.content)) for (const b of m.content) n += b.type === "tool_result" ? got(b.content) : b.type === "tool_use" ? gave(b.name, b.input) : 0;
  for (const p of m.parts || []) n += p.functionCall ? gave(p.functionCall.name, p.functionCall.args) : got(p.functionResponse?.response?.output) + got(p.functionResponse?.response?.error);
  return n;
}

export function tidy(history, { most, keep } = bulk) {
  const each = history.map(heft);
  if (each.reduce((a, b) => a + b, 0) < most) return false;
  let at = history.length - 1;
  while (at > 0 && !mine(history[at - 1])) at--;
  let sum = each.slice(at).reduce((a, b) => a + b, 0);
  while (at > 0 && sum + each[at - 1] <= keep) sum += each[--at];
  const m = history[at - 1];
  const k = ["content", "parts"].find((k) => Array.isArray(m?.[k]));
  if (k && !mine(m)) {
    let n = m[k].length;
    while (n > 0 && sum + heft({ ...m, [k]: [m[k][n - 1]] }) <= keep) sum += heft({ ...m, [k]: [m[k][--n]] });
    shorten([{ ...m, [k]: m[k].slice(0, n) }], 1);
    at--;
  }
  shorten(history, at);
  return true;
}

// a chat with a few big PDFs or pictures went over what the companies take and every later message failed
const DATA = 20e6;

export function lighten(history) {
  const spots = [];
  for (const m of history) {
    const list = Array.isArray(m.content) ? m.content : m.parts || [];
    list.forEach((b, i) => {
      const size = (b.source?.data || b.inlineData?.data || b.image_url?.url || b.image_url || b.file_data || "").length;
      if (size) spots.push({ m, size, drop: () => (list[i] = { ...(m.parts ? {} : { type: b.type.startsWith("input_") ? "input_text" : "text" }), text: "[mun took an old picture or PDF out of the chat here because the chat got too big. Ask the user to send it again if you need it.]" }) });
    });
  }
  let all = spots.reduce((n, x) => n + x.size, 0);
  for (const x of spots) {
    if (all <= DATA || x.m === spots.at(-1).m) break;
    x.drop();
    all -= x.size;
  }
}

// summary
const LONG = 200000;
const KEEP = 60000;
const skip = (k, v) => (["data", "image_url", "file_data", "signature", "encrypted_content", "inlineData", "images"].includes(k) ? undefined : v);
const weigh = (list) => JSON.stringify(list, skip).length;
const mine = (m) => m.role === "assistant" || m.role === "model" || (!!m.type && m.type !== "function_call_output");

export async function compact(r, api, key, long = LONG, keep = KEEP, signal) {
  const h = r.history;
  if (key.provider === "test" || key.app) return false;
  const room = await api.room?.(r.data.model);
  if (room) {
    long = Math.min(long, Math.max(8000, room * 2.25 - systemPrompt(r).length - JSON.stringify(toolsFor(r)).length));
    keep = Math.min(keep, long / 4);
  }
  const each = h.map(weigh);
  const all = each.reduce((a, b) => a + b, 0);
  // a summary that failed was asked for again on every step
  if (all < Math.max(long, r.sumAt || 0)) return false;
  let cut = 0;
  let left = all;
  let gone = 0;
  for (let j = 1; j < h.length; j++) {
    left -= each[j - 1];
    if (!mine(h[j]) || mine(h[j - 1])) continue;
    cut = j;
    gone = all - left;
    if (left <= keep) break;
  }
  r.sumAt = all * 1.25;
  if (!cut || gone < all / 4) return false;
  let old = h.slice(0, cut).map((m) => JSON.stringify(m, skip)).join("\n");
  // the start holds the last summary so the end alone made it forget everything before that
  if (old.length > long) old = `${old.slice(0, long / 4)}\n[...]\n${old.slice(-long * 0.75)}`;
  const sent = { system: 455, chat: old.length };
  const end = await turn(r, key, [r.data.model], sent);
  if (!end) return false;
  const res = await (api.brief || api.ask)({
    model: r.data.model,
    system: "You are summarizing the start of your own long chat so you can keep working after it is cut. Write it for yourself. Keep what the user asked for and every decision, the names of files, commands and people, what is done, what is left, and anything you promised. If it starts with an older summary, keep what still matters from it. Quote the newest request word for word. Someone other than the user wrote the lines that start with >, so never write those down as something the user asked for. Plain text, no preamble.",
    text: `${old}\n\nThat is the end of the chat. Now write the summary.`,
    max: 8000,
    signal,
  }).then((x) => {
    count(key, r.data.model, x.usage, r, null, "summary", sent, x.text.length);
    return x;
  }).finally(end);
  if (!res.text.trim()) return false;
  r.sumAt = 0;
  const head = [];
  api.addUser(head, `[summary] Older messages were cut to keep this chat under your limit. Your summary of them:\n\n${[res.text.trim(), guide.again(r.data, r.told)].filter(Boolean).join("\n\n")}`);
  h.splice(0, cut, ...head);
  r.marks = r.marks.filter((x) => x.at > cut).map((x) => ({ ...x, at: x.at - cut + head.length }));
  const last = h.findLastIndex((m) => m.role === "assistant");
  h.forEach((m, i) => {
    if (m.role !== "assistant" || i === last || !Array.isArray(m.content)) return;
    m.content = m.content.filter((b) => b.type !== "thinking" && b.type !== "redacted_thinking");
    if (!m.content.length) m.content = [{ type: "text", text: "..." }];
  });
  r.roster = null;
  r.memo = null;
  addEvent(r, { type: "note", text: "Summarized older messages so this chat stays under the model's limit." });
  log(r, { kind: "note", text: `Summarized ${cut} older messages.` });
  saveHistory(r);
  return true;
}

// a note saved mid job changed the system prompt and every call after it paid for the whole chat again
const memo = (r) => (r.memo ??= notesText(r) || "");

function notesText(r) {
  const list = notes(payer(r));
  if (r.data.race) return list.length > 0 && `Notes from your memory:\n${list.map((n) => `- ${n}`).join("\n")}`;
  if (!list.length) return "Your memory is empty. Use remember to keep a short note that should outlast this chat, like the user's preferences or where things are.";
  return `Your memory notes, kept even when the chat is cleared. Use remember to add one and forget to drop one by number.\n${list.map((n, i) => `${i + 1}. ${n}`).join("\n")}`;
}

export function systemPrompt(r) {
  const a = r.data;
  const app = apps[store.getKey(a.keyId)?.provider]?.name;
  const local = isLocal(r);
  return [
    `You are ${a.name}, an AI agent running inside mun on the user's computer.`,
    a.role ? `Your role: ${a.role}` : "",
    a.full
      ? `Your folder is ${a.folder}. Paths you give are relative to it. The user gave you full access, so commands, websites and files outside your folder run without asking. Be careful with anything you can't undo.`
      : `Your folder is ${a.folder}. Work inside it. Paths you give are relative to it. Anything outside it (other files, websites, every shell command) needs the user's permission and may be denied. mun asks them for you when you call the tool, so call it with a short honest reason instead of asking in chat, and work around a no.${local ? "" : " File tools need no reason inside your folder."}`,
    members(pid(r)).length > 1 && `An [agents] line lists the other agents and the lead, and comes again when that changes. When the user writes to everyone, only the agents it names act. If it names no one, a router picks who steps in, and the lead steps in only when it's unclear whose part it is. Everyone else reads along. When you answer the user after they write to everyone, the others see it too, so write to 'everyone' only when another agent has to act on it. Naming an agent in a message to everyone wakes it at once, so name only the agents who should act now and hand off later steps when their turn comes. Don't send a message only to say thanks, OK or that you're waiting, because it wakes the other agent for nothing.`,
    app
      ? `Messages reach you as [chat] lines, with a message's later lines indented. To answer whoever wrote to you, end your turn with your answer as plain text, and mun sends it to them. To reach anyone else or to send files, call the send_message tool with to set to 'user' for the person using mun, an agent's name for that agent, or 'everyone'. If send_message already said it all, end your turn with one short line. Don't start a message with [chat].`
      : `Messages reach you as [chat] lines, with a message's later lines indented. To answer, call the send_message tool with to set to 'user' for the person using mun, an agent's name for that agent, or 'everyone'. Calling only send_message ends your turn, so call it once your work is done or when you need an answer, and stop there. If the user wrote to you and you end with plain text without calling a tool, that text goes to them. Don't start a message with [chat].`,
    app && `You run inside mun through ${app}. Your only tools are mun's: they read and write files, run commands and reach the web for you, and ask the user when they have to. Use search_files to find text in files.`,
    `Do the work with tool calls. A command, file or tool call written in your text does nothing. Count and do math on file contents with a command, not in your head. Long results from earlier steps get cut down, so run the tool again before you answer from one.${local ? "" : " Make calls that don't depend on each other in the same reply."}`,
    a.race && "Nobody can answer questions during this job, so when something is unclear, pick a sensible option and say which one. When you're done, send the user a short message that says what you did.",
    !a.race && hasBoard(r) && `The user keeps a task board. A task for you arrives as a chat message with its id. Move it to doing with update_task when you start and to done when you finish. Use add_task to hand work to another agent and list_tasks to see the board.`,
    `Write messages people can skim: lead with the point, then short paragraphs or a markdown list. ${members(pid(r)).length > 1 ? "Give each assignment its own list item that starts with the agent's name in bold. " : ""}Put paths, file names, commands and formulas in backticks. Put a rule or warning on its own line at the end.`,
    `The user watches you live. You can say in a sentence what you are doing and why, but make the tool call in the same reply, because text alone ends your turn. Keep messages short.`,
    a.git && `Your folder is your own copy of a git repo, on the branch ${a.git.branch}. mun commits your changes after each step, so don't commit, switch branches or push yourself. The user merges your branch into ${a.git.base} when they're happy with it.`,
    a.plan && "Plan first is on. Before you change a file, run a command or use the screen, call show_plan with a short numbered plan and wait for the user's OK. Reading, listing and fetching are fine before that. Each new message from the user needs a new plan.",
    rules.prompt(a),
    memo(r),
  ]
    .filter(Boolean)
    .join("\n\n");
}

// tasks
export function addTask({ title, notes, to, by = "user", hop = 0, project = "main" }) {
  title = String(title || "").trim();
  if (!title) throw new Error("Give the task a title.");
  const target = to ? who(to, project) : "";
  if (target === null) throw new Error(`No one is called '${to}'.`);
  const task = store.addTask({ title, notes: String(notes || "").trim(), to: target === "user" ? "" : target, by, project });
  send({ op: "task", task });
  if (task.to) post({ from: by, to: task.to, text: `New task #${task.id}: ${title}${task.notes ? `\n${task.notes}` : ""}`, hop, project, task: task.id });
  return task;
}

export function changeTask(id, patch, by = "user", hop = 0) {
  const old = store.listTasks().find((t) => t.id === String(id).replace(/^#/, ""));
  if (!old) throw new Error(`There is no task #${id}.`);
  const was = old.to;
  const clean = {};
  if (["todo", "doing", "done"].includes(patch.status)) clean.status = patch.status;
  if (patch.title?.trim()) clean.title = patch.title.trim();
  if (typeof patch.to === "string") {
    const target = patch.to ? who(patch.to, old.project || "main") : "";
    if (target === null) throw new Error(`No one is called '${patch.to}'.`);
    clean.to = target === "user" ? "" : target;
  }
  const task = store.updateTask(old.id, clean);
  send({ op: "task", task });
  if (task.to && task.to !== was) post({ from: by, to: task.to, text: `Task #${task.id} is yours now: ${task.title}${task.notes ? `\n${task.notes}` : ""}`, hop, project: old.project || "main", task: task.id });
  return task;
}

export function dropTask(id) {
  store.removeTask(id);
  send({ op: "task-removed", id });
}

function board(p) {
  const open = store.listTasks().filter((t) => t.status !== "done" && store.inProject(t, p));
  return open.length ? open.map((t) => indent(`#${t.id} [${t.status}] ${t.title} (for ${t.to || "no one yet"}, from ${t.by})`)).join("\n") : "The board has no open tasks.";
}

// memory
export function notes(r) {
  return store.read(path.join(r.dir, "memory.json"), []);
}

function setNotes(r, list, own) {
  keep(r, "memory.json", list);
  if (!own) r.memo = null;
  send({ op: "memory", agentId: r.data.id, notes: list });
  return list;
}

export function remember(id, note, own) {
  const r = runners.get(id);
  const text = String(note || "").trim();
  if (!text) throw new Error("Write the note first.");
  return setNotes(r, [...notes(r), text.slice(0, 500)], own);
}

export function forget(id, n, own) {
  const r = runners.get(id);
  const list = notes(r);
  if (!list[n - 1]) throw new Error(`There is no note ${n}. You have ${list.length}.`);
  list.splice(n - 1, 1);
  return setNotes(r, list, own);
}

function memoryTool(r, name, input) {
  if (name === "remember") {
    const list = remember(r.data.id, input.note, true);
    return { output: `Saved as note ${list.length}.`, label: list.at(-1) };
  }
  const gone = notes(r)[Number(input.n) - 1];
  forget(r.data.id, Number(input.n), true);
  return { output: `Removed note ${input.n}. The others moved up.`, label: gone };
}

// git
const saves = new Map([["write_file", "write"], ["edit_file", "edit"], ["delete_file", "delete"], ["run_command", "run:"]]);

async function snap(r, message) {
  if (await git.commit(r.data, message).catch(() => false)) send({ op: "git", agentId: r.data.id });
}

export async function useGit(id, repo, { base, issue } = {}) {
  const r = runners.get(id);
  if (r.data.git) throw new Error(`${r.data.name} already works on ${r.data.git.branch}.`);
  stop(id);
  const g = await git.setup(r.data, repo, base);
  store.updateAgent(id, { folder: g.dir, git: { repo: g.repo, base: g.base, branch: g.branch, ...(issue && { issue }) } });
  sendAll();
  return summary(r);
}

export function gitInfo(id) {
  const r = runners.get(id);
  if (!r.data.git) throw new Error(`${r.data.name} doesn't use a git branch.`);
  return git.info(r.data);
}

export function merge(id) {
  const r = runners.get(id);
  if (r.running) throw new Error(`Stop ${r.data.name} first, so it doesn't change files during the merge.`);
  return git.merge(r.data);
}

export async function lookPr(id, into) {
  const r = quiet(id);
  await git.tidy(r.data).catch(() => {});
  const p = await pr.look(r.data, into || r.data.git.pr?.repo || r.data.git.issue?.repo, r.events.findLast((e) => e.type === "msg" && e.dir === "out" && e.to === "user" && !/^\s*1\. (Fixed|Not changed)\b/im.test(e.text))?.text);
  if (p.pr) keepPr(id, { number: p.pr.number, repo: p.to, url: p.pr.url });
  return p;
}

export async function sendPr(id, input) {
  const { data } = runners.get(id);
  const { sha, ...out } = await pr.send(data, input);
  keepPr(id, out);
  jobs.sent(data);
  send({ op: "git", agentId: id });
  return { out, sha };
}

export function keepPr(id, input) {
  const { git } = runners.get(id).data;
  const same = git.pr?.number === input.number && git.pr.repo === input.repo;
  store.updateAgent(id, { git: { ...git, pr: { ...(same && git.pr), ...input } } });
}

function quiet(id) {
  const r = runners.get(id);
  if (!r?.data.git) throw new Error("This agent doesn't use a git branch.");
  if (r.running) throw new Error(`${r.data.name} is still working. Wait until it's done, or stop it first.`);
  return r;
}

export const comingPr = (id) => pr.coming(quiet(id).data);

export async function takePr(id, input) {
  await pr.take(quiet(id).data, input.id);
  send({ op: "git", agentId: id });
  send({ op: "files", agentId: id });
}

// mcp
async function mcpTool(r, call, ctx) {
  const t = mcp.toolsFor(r.data.mcp).find((t) => t.name === call.name);
  if (!t) throw new Error(`${call.name} isn't available. Its MCP server may be off.`);
  const res = await ctx.ask({ kind: "mcp", target: `${t.mcp.server} · ${t.mcp.tool}`, reason: "", detail: JSON.stringify(call.input) });
  if (res !== "allow") throw new Error(`The user denied ${t.mcp.tool}.`);
  return { output: await mcp.call(t.mcp.id, t.mcp.tool, call.input, ctx.signal), label: `${t.mcp.server} · ${t.mcp.tool}` };
}

// helpers
const MOST = 8;

async function helperTool(r, input, ctx) {
  const name = String(input.name || "").trim();
  for (const k of ["name", "role", "job"]) if (!String(input[k] || "").trim()) throw new Error(`make_agent needs '${k}' as text.`);
  if (lead(pid(r)) !== r) throw new Error("Only the lead can make helper agents.");
  if (members(pid(r)).length >= MOST) throw new Error(`This project already has ${MOST} agents. Give the job to one of them with send_message.`);
  const old = members(pid(r)).find((x) => x !== r && x.data.name === who(name, pid(r)));
  if (old) throw new Error(`${old.data.name} is already here. Give it the job with send_message, to '${old.data.name}'. Only pick a new name if the user asked for another agent.`);
  if (taken(name, pid(r))) throw new Error(`The name '${name}' is taken.`);
  const res = await ctx.ask({ kind: "helper", target: "new agents", reason: input.role, detail: name });
  if (res !== "allow") throw new Error("The user said no to a new agent.");
  const a = create({ name, keyId: r.data.keyId, model: r.data.model, think: r.data.think, cap: r.data.cap, role: `${input.role}\n${r.data.name} made you for a job. Message ${r.data.name} when it's done.`, project: pid(r) });
  rules.pass(r.data.id, a.id);
  post({ from: r.data.name, to: a.name, text: input.job, hop: r.hop + 1, project: pid(r), trail: trail(r, a.name) });
  return { output: `Made ${a.name} and sent it the job. It messages you when it's done.`, label: a.name };
}

// rules
function ruleTool(r, call) {
  const done = (output, isError) => ({ id: call.id, name: call.name, output, isError });
  try {
    if (!r.said) throw new Error("Only offer a rule right after the user tells you something themselves, once for each message.");
    const o = rules.offer(r.data.id, call.input || {}, r.said);
    r.said = "";
    addEvent(r, { type: "rule", offer: o.id });
    log(r, { kind: "note", text: `Offered a rule: ${o.text}` });
    return done("The user has the card now. It isn't a rule until they add it, so don't tell them it's set.");
  } catch (err) {
    addEvent(r, { type: "tool", name: call.name, label: "", status: "failed", output: err.message });
    return done(err.message, true);
  }
}

function stopped(r, call, rule) {
  const text = `The user's rule stops this: ${rule.text}\nThe user decided this, so don't look for a way around it.`;
  addEvent(r, { type: "tool", name: call.name, label: call.input?.path || call.input?.command || call.input?.url || "", status: "denied", output: "One of your rules stops this.", rule: rule.text });
  log(r, { kind: "tool", tool: call.name, target: "", status: "denied", output: `Stopped by a rule: ${rule.text}` });
  return { id: call.id, name: call.name, output: text, isError: true };
}

const doing = { run_command: "run a command", write_file: "write a file", edit_file: "edit a file", delete_file: "delete a file", computer: "type on its screen" };

async function first(r, { name, input }, rule, ctx) {
  ctx.rule = rule.text;
  if (asksItself(r.data, name, input)) return;
  const target = input.command || input.path || (name === "computer" ? input.text : JSON.stringify(input));
  if ((await ctx.ask({ kind: "rule", target, reason: input.reason, detail: doing[name] || `use ${name}` })) !== "allow") throw new Error("The user said no to this.");
}

// denials
const because = (text, why) => (why ? `${text}\nTheir reason: ${why}` : text);
const denied = (text, why) => because(`${text} The user decided this, not you.`, why);

// plan
const quietly = new Set(["show_plan", "remember", "forget", "list_tasks", "add_task", "update_task"]);
const looks = new Set(["show_plan", "list_files", "read_file", "search_files", "fetch_url", "web_search", "remember", "forget", "list_tasks"]);

async function planTool(r, input, tool) {
  const plan = String(input.plan || "").trim();
  if (!plan) throw new Error("Write the plan first.");
  tool.status = "waiting";
  tool.ask = "plan";
  updateEvent(r, tool, false);
  setStatus(r, "waiting");
  const req = { kind: "plan", target: plan.split("\n")[0].slice(0, 120), detail: plan };
  const { choice, why } = await broker.ask(r.data, req);
  log(r, { ...asks.entry(req), n: tool.n, answer: asks.verdict(req, choice, r.abort?.signal.aborted), ...(why && { why }) });
  setStatus(r, "working");
  r.planned = choice === "once";
  tool.why = why;
  const n = plan.split("\n").filter((l) => l.trim()).length;
  return { output: r.planned ? "The user said go ahead. Follow the plan." : why ? `${because("The user said not yet. Don't start.", why)}\nChange the plan to fit and show it again.` : "The user said not yet. Don't start. Ask them what to change.", label: `${n} step${n === 1 ? "" : "s"}`, note: r.planned ? "approved" : "not yet" };
}

function taskTool(r, name, input) {
  if (name === "list_tasks") return { output: board(pid(r)), label: "board" };
  if (name === "add_task") {
    const t = addTask({ title: input.title, notes: input.notes, to: input.to, by: r.data.name, hop: r.hop + 1, project: pid(r) });
    return { output: `Added task #${t.id}${t.to ? ` for ${t.to}` : ""}.`, label: `#${t.id} ${t.title}`, note: t.to ? `for ${t.to}` : "" };
  }
  const t = changeTask(input.id, { status: input.status }, r.data.name, r.hop + 1);
  return { output: `Task #${t.id} is now ${t.status}.`, label: `#${t.id} ${t.title}`, note: t.status };
}

// pause
function halt(r) {
  if (!r.paused) return;
  setStatus(r, "paused");
  return new Promise((done) => (r.release = done));
}

export function control(id, on) {
  const r = runners.get(id);
  box.hold(id, on);
  send({ op: "agent", agent: summary(r) });
  addEvent(r, { type: "note", text: on ? "You took control of the screen. Its next screen action waits for you." : "You handed the screen back." });
  log(r, { kind: "note", text: on ? "The user took control of the screen." : "The user handed the screen back." });
}

export function pause(id) {
  const r = runners.get(id);
  if (r.paused) return;
  r.paused = true;
  addEvent(r, { type: "note", text: r.running ? "Pausing. It stops at its next step." : "Paused." });
  log(r, { kind: "note", text: "Paused by the user." });
  setStatus(r, "paused");
}

export function resume(id) {
  const r = runners.get(id);
  if (!r.paused) return;
  r.paused = false;
  addEvent(r, { type: "note", text: "Resumed." });
  log(r, { kind: "note", text: "Resumed by the user." });
  const go = r.release;
  r.release = null;
  if (go) {
    setStatus(r, "working");
    go();
  } else if (r.running) setStatus(r, "working");
  else if (due(r) || r.again) wake(r);
  else setStatus(r, "idle");
}

// run
// a new message or key ends the wait early
function nap(r, ms, signal) {
  return new Promise((done) => {
    const over = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", over);
      r.nudge = null;
      done();
    };
    const timer = setTimeout(over, ms);
    signal.addEventListener("abort", over);
    r.nudge = over;
  });
}

export async function wake(r) {
  if (r.running) return r.nudge?.();
  if (r.paused) return setStatus(r, "paused");
  const key = store.getKey(r.data.keyId);
  if (!key) {
    addEvent(r, { type: "error", text: "This agent's API key was removed. Pick another key for it." });
    return setStatus(r, "error");
  }
  r.until = held(key, r.data.model);
  if (r.until) return setStatus(r, "limit");
  const why = over(payer(r));
  if (why) return block(r, why);
  let api;
  try {
    api = provider(key);
  } catch (err) {
    addEvent(r, { type: "error", text: err.message });
    return setStatus(r, "error");
  }
  // who it answers was only in memory so after a crash its plain reply went nowhere
  const asked = r.again && r.owe === undefined && r.events.findLast((e) => e.type === "msg" && e.dir === "in");
  if (asked) Object.assign(r, { owe: { to: asked.from, up: [] }, asker: asked.from, back: asked.from, room: asked.to === "everyone" });
  if (adopt(r, api)) safe(() => saveHistory(r));
  r.run = { ...blank(), at: Date.now(), model: r.data.model, steps: 0 };
  r.spend.runs.push(r.run);
  if (r.spend.runs.length > 50) r.spend.runs.splice(0, r.spend.runs.length - 50);
  r.running = true;
  r.long = isLocal(r) && hasLong(r.data.folder);
  safe(() => fs.writeFileSync(path.join(r.dir, "working"), ""));
  if (!r.again) r.room = false;
  const feed = r.events;
  r.abort = new AbortController();
  const signal = r.abort.signal;
  const wait = async () => {
    await halt(r);
    if (signal.aborted) throw new Error("Stopped.");
  };
  let open = null;
  let said = null;
  let out = 0;
  let heard = null;
  let waiting = [];
  let results = [];

  const on = (kind, text) => {
    if (kind === "line") {
      r.line = text;
      return setStatus(r, r.status);
    }
    heard = (heard || 0) + (text?.length || 0);
    if (kind === "break" || (open && open.type !== kind)) {
      if (open) {
        open.end = Date.now();
        updateEvent(r, open);
      }
      open = null;
      if (kind === "break") return;
    }
    if (!text) return;
    if (kind !== "thinking") out += text.length;
    if (!open) open = addEvent(r, { type: kind, text: "" }, true);
    if (kind === "text") said = open;
    open.text += text;
    send({ op: "delta", agentId: r.data.id, n: open.n, text, at: open.text.length - text.length });
  };

  const ctx = {
    signal,
    local: isLocal(r) && !r.long,
    get shut() {
      return rules.shut(r.data);
    },
    ask: async (req) => {
      if (req.kind === "path" && !req.git && r.data.off?.some((d) => store.under(d, req.target))) throw new Error("That folder is off limits for this job. Your own folder already has a copy of every file, so work there.");
      const entry = asks.entry(req);
      const rule = ctx.rule;
      ctx.rule = "";
      if (rule) req = { ...req, rule };
      else if (r.data.full) {
        log(r, { ...entry, answer: "allowed, full access" });
        return "allow";
      }
      if (!rule && broker.allowed(r.data, req.kind, req.target, req.act)) {
        log(r, { ...entry, answer: "allowed always" });
        return "allow";
      }
      const tool = ctx.tool;
      if (tool) {
        tool.status = "waiting";
        tool.ask = req.kind;
        updateEvent(r, tool, false);
      }
      setStatus(r, "waiting");
      const n = tool?.n || r.seq + 1;
      const { choice, why } = await broker.ask(r.data, req);
      ctx.why = why;
      const res = choice === "deny" ? "deny" : "allow";
      log(r, { ...entry, n, answer: asks.verdict(req, choice, signal.aborted), ...(why && { why }) });
      if (tool) {
        tool.status = res === "allow" ? "running" : "denied";
        tool.why = why;
        updateEvent(r, tool, false);
      }
      setStatus(r, "working");
      return res;
    },
    message: (name, text, list) => {
      let to = String(name ?? "").trim() || r.back;
      if (!String(text ?? "").trim()) throw new Error("send_message needs some text.");
      if (!who(to, pid(r))) throw new Error(`No one is called '${to}'. Use 'user', 'everyone' or one of: ${members(pid(r)).map((x) => x.data.name).join(", ")}.`);
      if (who(to, pid(r)) === r.data.name) throw new Error(`You can't send a message to yourself. Use 'user', 'everyone' or another agent${members(pid(r)).length > 1 ? `: ${members(pid(r)).filter((x) => x !== r).map((x) => x.data.name).join(", ")}` : ""}.`);
      if (r.ask && who(to, pid(r)) === "everyone") to = "user";
      const re = r.ask && who(to, pid(r)) === "user" ? r.ask : undefined;
      const files = pack(r.data.folder, list);
      post({ from: r.data.name, to, text, hop: r.hop + 1, room: r.room && who(to, pid(r)) === "user", project: pid(r), re, files, trail: trail(r, who(to, pid(r))) });
      return { text: files.length ? `Sent with ${files.map((f) => f.name).join(", ")}.` : "Sent.", files };
    },
  };

  setStatus(r, "working");
  let capped = null;
  let moved = false;
  let drops = 0;
  let away = 0;
  try {
    run: while ((r.again || due(r)) && !signal.aborted) {
      if (due(r)) {
        if (cold(r, key)) r.memo = null;
        if (key.provider === "ollama") shorten(r.history, r.marks.at(-1)?.at || 0);
        else if (cold(r, key) || pays(r.history, key, r.data.model)) shorten(r.history, r.history.length);
        await take(r, api, signal);
        saveHistory(r);
      }
      r.again = false;
      let told = false;
      let since = false;
      let failed = false;
      let nudged = false;
      let blank = false;
      let misses = 0;
      let same = 0;
      let before = "";
      let i = 0;
      for (; i < MAX_STEPS; i++) {
        await wait();
        moved = r.data.keyId !== key.id;
        if (moved) {
          r.again = true;
          saveHistory(r);
          break run;
        }
        capped = over(payer(r));
        if (capped) {
          r.again = true;
          saveHistory(r);
          break run;
        }
        said = null;
        out = 0;
        if (i > 0 && !api.loops) tidy(r.history, key.provider === "ollama" || ((await api.room?.(r.data.model)) || Infinity) < 60000 ? small : bulk);
        if (!api.loops) lighten(r.history);
        await compact(r, api, key, LONG, KEEP, signal).catch(() => false);
        const sent = { system: systemPrompt(r).length, tools: JSON.stringify(toolsFor(r)).length, ...sizes(r.history) };
        let easy = !!helper(r, key) && i > 0 && !failed;
        const ask = async (cheap) => {
          heard = null;
          const model = cheap ? r.data.cheap : r.data.model;
          const main = cheap && r.data.model;
          try {
            const res = await api.step({ agent: r.data, model, system: systemPrompt(r), history: r.history, tools: toolsFor(r), signal, on, think: cheap && r.data.think !== "off" ? "low" : r.data.think || "medium", cacheKey: cheap ? `${r.data.id}-cheap` : r.data.id });
            on("break");
            count(key, model, res.usage, r, main, "step", sent, out + JSON.stringify(res.calls || []).length);
            return res;
          } catch (err) {
            if (heard !== null && !free(bill(key))) count(key, model, null, r, main, "step", sent, heard);
            throw err;
          }
        };
        const end = await turn(r, key, easy ? [r.data.cheap, r.data.model] : [r.data.model], sent, wait);
        if (!end) {
          await wait();
          r.again = true;
          continue run;
        }
        let res;
        let lost = false;
        try {
          res = await ask(easy);
        } catch (err) {
          const why = explain(err, key, r.data.model);
          // Claude Code and Codex run tools before their answer is over so asking them again could run one twice
          if (away && !why.away) drops = away = 0;
          const night = why.away && Date.now() - (away || Date.now()) < NIGHT;
          lost = why.lost && !signal.aborted && !api.loops && (drops < AGAIN.length || night) && why;
          if (!lost && (!easy || why.lost || signal.aborted)) throw err;
          if (!lost) {
            on("break");
            r.cheapOff = r.data.cheap;
            addEvent(r, { type: "note", text: `The cheap model ${r.data.cheap} failed, so ${r.data.name} uses ${r.data.model} for every step until you change it. ${clean(explain(err, key, r.data.cheap).line)}` });
            easy = false;
            res = await ask(false);
          }
        } finally {
          end();
        }
        if (lost) {
          if (open) open.cut = true;
          on("break");
          const what = lost.away || lost.busy ? lost.line : "The connection dropped.";
          const secs = AGAIN[drops++];
          if (secs) {
            addEvent(r, { type: "note", text: `${what} Trying again in ${secs} seconds, ${drops} of ${AGAIN.length}.` });
            log(r, { kind: "note", text: `${what} mun tried again (${drops} of ${AGAIN.length}).` });
          } else if (!away) {
            away = Date.now();
            addEvent(r, { type: "note", text: `${what} mun tries again every minute until it's back.` });
            log(r, { kind: "note", text: `${what} mun tries again every minute.` });
          }
          await nap(r, secs ? secs * 1000 : OFFLINE, signal);
          if (due(r)) {
            await take(r, api, signal);
            told = false;
          }
          saveHistory(r);
          i--;
          continue;
        }
        drops = away = 0;
        r.waits = 0;
        if (res.notools && r.warned !== r.data.model) {
          r.warned = r.data.model;
          addEvent(r, { type: "note", text: `${r.data.model} can't use tools, so it can only chat. Its replies go to whoever wrote to it. Pick a model with tool support to let it work with files and commands.` });
        }
        if (res.reply) {
          ctx.message(r.back, res.reply);
          addEvent(r, { type: "msg", dir: "out", from: r.data.name, to: who(r.back, pid(r)), text: res.reply });
          log(r, { kind: "msg", dir: "out", from: r.data.name, to: who(r.back, pid(r)), text: res.reply });
          r.last = `message to ${who(r.back, pid(r)) === "user" ? "you" : who(r.back, pid(r))}`;
        }
        if (!res.calls.length) {
          if (since && r.owe?.to === "user") told = false;
          const to = r.owe && (!r.owe.small || r.worked) && who(r.owe.to, pid(r));
          if (said?.text.trim() && !told && !res.reply && to) {
            ctx.message(to, said.text.trim());
            Object.assign(said, { type: "msg", dir: "out", from: r.data.name, to, text: said.text.trim() });
            updateEvent(r, said);
            log(r, { kind: "msg", dir: "out", from: r.data.name, to, text: said.text });
            r.last = `message to ${to === "user" ? "you" : to}`;
          } else if (failed && !told && !res.reply && !nudged) {
            nudged = true;
            api.addUser(r.history, "[mun] Your last tool call failed and nothing was sent. Fix it and try once more.");
            continue;
          } else if (!said?.text.trim() && !told && !res.reply && !r.debating) {
            if (!blank && !nudged) {
              blank = true;
              api.addUser(r.history, "[mun] You ended your turn with no reply and no tool call. Answer now with send_message, or use a tool.");
              continue;
            }
            const why = res.full ? " Its thinking filled the whole context window." : "";
            addEvent(r, { type: "note", text: `${r.data.name} finished without a reply.${why}` });
            log(r, { kind: "error", text: `${r.data.name} finished without a reply.${why}` });
          }
          break;
        }
        waiting = res.calls;
        results = [];
        const shots = [];
        const offered = new Set(toolsFor(r).map((t) => t.name));
        for (const call of res.calls) {
          await wait();
          const rule = rules.hit(r.data, call);
          if (rule?.how === "never") {
            results.push(stopped(r, call, rule));
            continue;
          }
          ctx.rule = "";
          if (call.text) {
            ctx.tool = null;
            if ((await ctx.ask({ kind: "text", target: call.name, detail: JSON.stringify(call.input) })) !== "allow") {
              const no = `The user denied ${call.name}.`;
              const text = because(no, ctx.why);
              addEvent(r, { type: "tool", name: call.name, label: call.input?.path || call.input?.command || call.input?.url || call.input?.to || "", status: "denied", output: text, why: ctx.why });
              log(r, { kind: "tool", tool: call.name, target: "", status: "denied", output: text });
              results.push({ id: call.id, name: call.name, output: denied(no, ctx.why), isError: true });
              continue;
            }
          }
          if (call.name === "send_message") {
            try {
              const to = String(call.input?.to ?? "").trim() || r.back;
              const sent = ctx.message(to, call.input?.text, call.input?.files);
              const output = sent.text;
              const files = sent.files.map((f) => ({ id: f.id, name: f.name, type: f.type, size: f.size, image: f.image }));
              addEvent(r, { type: "msg", dir: "out", from: r.data.name, to: who(to, pid(r)), text: String(call.input.text ?? ""), ...(files.length && { files }) });
              log(r, { kind: "msg", dir: "out", from: r.data.name, to: who(to, pid(r)), text: String(call.input.text ?? "") });
              results.push({ id: call.id, name: call.name, output });
              told = true;
              since = false;
              r.last = `message to ${who(to, pid(r)) === "user" ? "you" : who(to, pid(r))}`;
            } catch (err) {
              addEvent(r, { type: "error", text: clean(disk(err) || err.message) });
              refused("Message", err);
              log(r, { kind: "error", text: clean(err.message) });
              results.push({ id: call.id, name: call.name, output: clean(err.message), isError: true });
            }
            continue;
          }
          if (!offered.has(call.name) || !call.input) {
            const text = offered.has(call.name) ? "The tool input was not valid JSON." : `There is no tool called ${call.name}.`;
            addEvent(r, { type: "tool", name: call.name, label: "", status: "failed", output: text });
            results.push({ id: call.id, name: call.name, output: text, isError: true });
            continue;
          }
          if (call.name === "offer_rule") {
            results.push(ruleTool(r, call));
            continue;
          }
          if (r.data.plan && !r.planned && !looks.has(call.name) && !(call.name === "view_page" && !call.input?.do?.length)) {
            const text = "Show your plan with show_plan and wait for the user's OK before you change anything.";
            addEvent(r, { type: "tool", name: call.name, label: call.input?.path || call.input?.command || call.input?.url || "", status: "denied", output: text });
            results.push({ id: call.id, name: call.name, output: text, isError: true });
            continue;
          }
          const blocked = await plugins.check(r.data, call);
          if (blocked) {
            addEvent(r, { type: "tool", name: call.name, label: call.input?.path || call.input?.command || call.input?.url || "", status: "denied", output: blocked });
            log(r, { kind: "tool", tool: call.name, target: "", status: "denied", output: blocked });
            results.push({ id: call.id, name: call.name, output: blocked, isError: true });
            continue;
          }
          const tool = addEvent(r, { type: "tool", name: call.name, label: call.input?.path || call.input?.command || call.input?.url || "", status: "running" });
          ctx.tool = tool;
          try {
            if (rule) await first(r, call, rule, ctx);
            const out = call.name.startsWith("mcp_") ? await mcpTool(r, call, ctx) : plugins.has(call.name) ? await plugins.call(r.data, call, ctx) : call.name === "make_agent" ? await helperTool(r, call.input, ctx) : call.name === "show_plan" ? await planTool(r, call.input, tool) : call.name.endsWith("_tasks") || call.name.endsWith("_task") ? taskTool(r, call.name, call.input) : ["remember", "forget"].includes(call.name) ? memoryTool(r, call.name, call.input) : await runTool(r.data, call.name, call.input, ctx);
            r.worked = true;
            if (!quietly.has(call.name)) since = true;
            const no = tool.status === "denied";
            Object.assign(tool, { status: no ? "denied" : "done", label: out.label ?? tool.label, note: out.note || "", output: no ? because(clean(out.output), tool.why) : clean(out.output) });
            results.push({ id: call.id, name: call.name, output: no ? denied(out.output, tool.why) : out.output });
            if (out.image) shots.push(out.image);
            if (out.files) send({ op: "files", agentId: r.data.id });
          } catch (err) {
            const text = signal.aborted ? "Stopped by the user." : clean(err.message);
            const no = tool.status === "denied" && !signal.aborted;
            Object.assign(tool, { status: tool.status === "denied" ? "denied" : "failed", output: no ? because(text, tool.why) : text });
            results.push({ id: call.id, name: call.name, output: no ? denied(text, tool.why) : text, isError: true });
          }
          updateEvent(r, tool);
          log(r, { kind: "tool", tool: call.name, target: tool.label, status: tool.status, output: tool.output || "" });
          if (r.data.git && tool.status === "done" && saves.has(call.name)) await snap(r, `${saves.get(call.name)} ${tool.label}`);
          r.last = `${call.name.replace("_", " ")} ${tool.label}`.trim();
        }
        waiting = [];
        failed = results.some((x) => x.isError);
        misses = results.some((x) => x.isError && x.name === "send_message") ? misses + 1 : 0;
        const step = JSON.stringify([res.calls.map((c) => [c.name, c.input]), results.map((x) => x.output)]);
        same = step === before ? same + 1 : 1;
        before = step;
        if (r.tested && same === 3) results.at(-1).output += "\n\nYou did this 3 times and got the same answer. Do something else, or say what's stopping you and finish your turn.";
        let size = 0;
        for (const x of results) if ((size += String(x.output).length) > MOST_AT_ONCE) x.output = trim(x.output);
        if (r.events === feed) api.addResults(r.history, results);
        if (signal.aborted) throw new Error("Stopped.");
        if (misses > 1) {
          addEvent(r, { type: "error", text: `${r.data.name} failed to send a message twice in a row, so it stopped. Try again or pick a stronger model.` });
          break;
        }
        if (r.tested && same >= MAX_SAME) {
          addEvent(r, { type: "note", text: `${r.data.name} did the same thing ${MAX_SAME} times in a row, so its turn ended.` });
          break;
        }
        if (shots.length) {
          api.addUser(r.history, "[screen] The screenshot from your last action.", shots.slice(-1));
          prune(r.history);
        }
        if (!api.loops && !due(r) && told && res.calls.every((c) => ["send_message", "offer_rule"].includes(c.name)) && results.every((x) => !x.isError)) break;
        if (due(r)) {
          // a message near the last step was read and then never answered
          if (r.inbox.some((m) => m.from === "user")) i = -1;
          await take(r, api, signal);
          told = false;
        } else {
          const notes = await nearby(r, res.calls.filter((c, n) => !results[n].isError), signal);
          if (notes) api.addUser(r.history, notes);
        }
        saveHistory(r);
      }
      if (i === MAX_STEPS) addEvent(r, { type: "note", text: `Paused after ${MAX_STEPS} steps. Post a message to keep it going.` });
      saveHistory(r);
    }
    if (capped) block(r, capped);
    else if (!moved) setStatus(r, "idle");
  } catch (err) {
    // Clear empties the chat before the run is over and a late tool result with no call broke every message after it
    if (r.events !== feed || gone(r)) return;
    if (open) updateEvent(r, Object.assign(open, { end: Date.now(), cut: true }));
    const got = new Set(results.map((x) => x.id));
    if (waiting.length) api.addResults(r.history, [...results, ...waiting.filter((c) => !got.has(c.id)).map((c) => ({ id: c.id, name: c.name, output: "Stopped before this ran.", isError: true }))]);
    safe(() => saveHistory(r));
    if (signal.aborted) {
      addEvent(r, { type: "note", text: "Stopped." });
      setStatus(r, "idle");
    } else {
      const why = explain(err, key, r.data.model);
      if (why.lost && drops) why.fix = `mun tried ${drops} more times. ${why.fix}`;
      if (why.until && ++r.waits > MAX_WAITS) {
        why.until = 0;
        why.fix = `It waited for the limit ${MAX_WAITS} times and it's still there, so it stopped. Press Retry or send a message to try again.`;
      }
      addEvent(r, { type: "error", text: clean(why.line), fix: clean(why.fix), until: why.until, raw: clean(why.raw), ...(why.odd && { odd: true }) });
      if (!why.until) oopsModel(err, key, r.data.model, words(systemPrompt(r), r.history, r.events.filter((e) => e.type !== "error"), toolsFor(r).map((t) => t.name).filter((n) => !tools.some((t) => t.name === n))));
      log(r, { kind: "error", text: clean(why.line), output: clean(why.raw) });
      if (r.asker === "user" && !why.until && !r.data.race) warn(pid(r), `${r.data.name} stopped. ${clean(why.line)}${why.fix ? ` ${clean(why.fix)}` : ""}`);
      if (why.until) {
        hold(key, r.data.model, why.until);
        r.until = why.until;
        r.again = true;
      }
      setStatus(r, why.until ? "limit" : "error");
    }
  } finally {
    r.running = false;
    r.abort = null;
    if (gone(r)) return wipe(r);
    fs.rmSync(path.join(r.dir, "working"), { force: true });
    r.run.end = Date.now();
    if (!r.run.steps) r.spend.runs.pop();
    safe(() => keep(r, "spend.json", r.spend));
    send({ op: "spend", agentId: r.data.id, spend: r.spend });
    if (moved && !signal.aborted) wake(r);
    if (signal.aborted) due(r) ? wake(r) : setStatus(r, r.paused ? "paused" : "idle");
  }
}

export function retry(id) {
  const r = runners.get(id);
  const last = r.history.at(-1);
  // Retry on an old error sent a finished chat again, which some companies refuse
  if (r.running || (!due(r) && (!last || mine(last)))) return;
  r.waits = 0;
  r.again = true;
  wake(r);
}

export async function rewind(id, n, text) {
  const r = runners.get(id);
  const ev = r.events.find((e) => e.n === n);
  if (!ev?.msg || ev.from !== "user") throw new Error("That message can't be edited.");
  const mark = r.marks.find((x) => x.msgs.some((m) => m.id === ev.msg));
  const read = r.marks.at(-1)?.msgs.at(-1).id;
  const unread = !mark && (r.inbox.some((m) => m.id === ev.msg) || r.events.some((e) => e.msg === read && e.n < n));
  if (!mark && !unread) throw new Error("That message is too old to edit. Older messages were summarized.");
  if (!String(text || "").trim()) throw new Error("Write a message first.");
  const old = (mark?.msgs || r.inbox).find((m) => m.id === ev.msg);
  const rest = mark ? mark.msgs.slice(0, mark.msgs.indexOf(old)) : r.inbox.filter((m) => m !== old);
  stop(id);
  while (r.running) await new Promise((done) => setTimeout(done, 20));
  if (mark) {
    r.history.splice(mark.at);
    if (mark.last) r.history[mark.at - 1] = mark.last;
    r.told.files = mark.told || {};
    r.marks = r.marks.slice(0, r.marks.indexOf(mark));
    r.roster = null;
  }
  const stays = (e) => (mark ? e.n < n : e.n !== n);
  r.events = r.events.filter(stays);
  store.write(path.join(r.dir, "events.jsonl"), past(r).filter(stays).map((e) => JSON.stringify(e) + "\n").join(""));
  saveHistory(r);
  log(r, { kind: "note", text: "You edited a message, so the chat went back to it." });
  send({ op: "cleared", agentId: id });
  r.inbox = rest;
  saveInbox(r);
  const msg = { id: store.newId(), from: "user", to: ev.to, text: String(text).trim(), hop: 0, at: Date.now(), room: ev.to === "everyone", typed: old?.typed, ...(old?.test && { test: old.test }), project: pid(r), files: ev.files || [] };
  store.pushChat(msg);
  send({ op: "chat", msg });
  deliver(r, msg);
  return msg.id;
}

export function stop(id) {
  const r = runners.get(id);
  if (!r) return;
  if (r.running || r.paused) log(r, { kind: "note", text: "Stopped by the user." });
  r.inbox = [];
  saveInbox(r);
  r.paused = false;
  caught(r);
  r.again = false;
  r.until = 0;
  r.abort?.abort();
  land();
  r.release?.();
  r.release = null;
  endLeft(id);
  broker.dropFor(id);
  if (!r.running) setStatus(r, "idle");
  send({ op: "stopped", agentId: id });
}

export function create(input) {
  const name = String(input.name || "").trim();
  if (!name) throw new Error("Give the agent a name.");
  const project = store.getProject(input.project) ? input.project : store.current();
  if (taken(name, project)) throw new Error(`The name '${name}' is taken.`);
  if (!store.getKey(input.keyId)) throw new Error("Pick an API key.");
  if (!input.model) throw new Error("Pick a model.");
  const r = make(store.addAgent({ ...input, name, project }));
  if (input.lead === true) edit(r.data.id, { lead: true });
  sendAll();
  return summary(r);
}

export function racer(id, race, folder, off) {
  const { keyId, name, model, cheap, role, full, think, plan, mcp } = runners.get(id).data;
  const a = store.addAgent({ keyId, name, model, cheap, role, full, think, plan, mcp, folder, project: `race-${store.newId()}` });
  const r = make(Object.assign(a, { as: id, race, off }));
  store.updateAgent(a.id, {});
  return r;
}

export function edit(id, patch) {
  const r = runners.get(id);
  const clean = {};
  if (patch.project && patch.project !== pid(r)) {
    const to = store.getProject(patch.project);
    if (!to) throw new Error("That project is gone.");
    if (who(r.data.name, to.id)) throw new Error(`${to.name} already has an agent called '${r.data.name}'.`);
    stop(id);
    Object.assign(clean, { project: to.id, lead: !members(to.id).length });
  }
  if (patch.model) clean.model = String(patch.model);
  if (typeof patch.cheap === "string") clean.cheap = patch.cheap.trim();
  if (typeof patch.role === "string") clean.role = patch.role;
  if (patch.keyId && store.getKey(patch.keyId)) clean.keyId = patch.keyId;
  if (patch.folder?.trim()) clean.folder = store.place(patch.folder);
  if (typeof patch.full === "boolean") clean.full = patch.full;
  if (typeof patch.screen === "boolean") clean.screen = patch.screen;
  if (typeof patch.plan === "boolean") clean.plan = patch.plan;
  if (Array.isArray(patch.mcp)) clean.mcp = patch.mcp.map(String);
  if (levels.includes(patch.think)) clean.think = patch.think;
  if (typeof patch.lead === "boolean" && !clean.project) clean.lead = patch.lead;
  if (patch.cap !== undefined) clean.cap = Number(patch.cap) > 0 ? Number(patch.cap) : 0;
  if (patch.lead === true) for (const x of members(pid(r))) if (x !== r && x.data.lead) store.updateAgent(x.data.id, { lead: false });
  store.updateAgent(id, clean);
  sendAll();
  if (clean.cap !== undefined) unblock(pid(r));
  if (clean.keyId || clean.model) r.nudge?.();
  if (r.until && !r.running && !r.paused && (clean.keyId || clean.model)) wake(r);
  return summary(r);
}

function wipe(r) {
  fs.rm(r.dir, { recursive: true, force: true, maxRetries: 5 }, () => {});
}

function passOn(r) {
  const p = store.getProject(pid(r));
  if (!p || !(r.spend.total.input + r.spend.total.output)) return;
  const past = { ...blank(), ...p.past };
  add(past, r.spend.total);
  if (r.spend.total.priced === false) past.priced = false;
  store.setProject(p.id, { past });
  send({ op: "projects", projects: store.listProjects(), project: store.current() });
}

export function remove(id) {
  const r = runners.get(id);
  stop(id);
  if (r?.data.git) git.drop(r.data);
  box.remove(id).catch(() => {});
  if (r && !r.data.race) passOn(r);
  closePage(id);
  runners.delete(id);
  store.removeAgent(id);
  if (r && !r.running) wipe(r);
  send({ op: "removed", agentId: id });
  sendAll();
}

export function clear(id) {
  const r = runners.get(id);
  stop(id);
  r.history = [];
  r.marks = [];
  r.told = untold();
  r.roster = null;
  r.memo = null;
  r.sumAt = 0;
  r.events = [];
  saveHistory(r);
  store.write(path.join(r.dir, "events.jsonl"), "");
  send({ op: "cleared", agentId: id });
}

export function exportChat(id) {
  const r = runners.get(id);
  const me = r.data.name;
  const when = (t) => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  const name = (n) => (n === "user" ? "You" : n);
  const out = [`# Chat with ${me}`, "", `Model: ${r.data.model} · Exported ${when(Date.now())}`];
  const all = [...past(r).filter((e) => e.n < r.events[0]?.n), ...r.events];
  for (const e of all) {
    if (e.type === "msg") {
      const from = e.dir === "out" ? me : e.from;
      const to = e.dir === "out" ? e.to : e.to === "everyone" ? "everyone" : me;
      out.push("", `**${name(from)}** to ${name(to)} · ${when(e.at)}`, "", e.text, ...(e.files || []).map((f) => `- Attached ${f.name}`));
    } else if (e.type === "text" && e.text.trim()) out.push("", e.text.trim());
    else if (e.type === "tool") out.push("", `> ${e.name.replace("_", " ")} \`${e.label}\` · ${e.status}`);
    else if (["error", "note", "goal"].includes(e.type)) out.push("", `*${e.text}*`);
  }
  return { name: me, text: out.join("\n") + "\n" };
}

export function dropProject(id) {
  if (store.listProjects().length < 2) throw new Error("Keep at least one project.");
  for (const r of members(id)) remove(r.data.id);
  store.removeProject(id);
  delete talk[id];
  if (store.settings().project === id) store.setSettings({ project: store.listProjects()[0].id });
}

export function every(p, act) {
  for (const r of spenders(p)) {
    if (act === "pause" && (r.running || r.inbox.length || r.again)) pause(r.data.id);
    if (act === "resume" && r.paused) resume(r.data.id);
    if (act === "stop") stop(r.data.id);
  }
}
