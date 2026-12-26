import * as store from "../store.js";
import { send } from "../bus.js";
import { chats, provider } from "../providers/index.js";
import { cost, price, free, known } from "../prices.js";
import * as jobs from "../jobs.js";
import * as left from "../left.js";
import { keep } from "./disk.js";
import { payer, pid, members, addEvent, log, setStatus, setNow, spenders, due, wake } from "./runners.js";

export const blank = () => ({ input: 0, cached: 0, written: 0, output: 0, cost: 0, priced: true, saved: 0, cheap: 0 });

export function add(to, u) {
  for (const k of ["input", "cached", "written", "output"]) to[k] += u[k] || 0;
  if (u.guess) to.priced = false;
  to.cost += u.cost;
  if (u.worth) to.worth = (to.worth || 0) + u.worth;
  if (u.saved) to.saved = (to.saved || 0) + u.saved;
  if (u.main) to.cheap = (to.cheap || 0) + 1;
}

const shot = 3240;
const hide = ["signature", "encrypted_content", "id", "type", "role", "tool_use_id", "call_id", "images", "cache_control", "tool_call_id", "via"];

export function sizes(history) {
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
  keep(r, "calls.json", r.calls);
  send({ op: "call", agentId: r.data.id, call: r.calls.at(-1) });
}

export const bill = (key) => (key.free ? "free" : key.provider);
const like = (key, model, u) => u.like || (key.provider === "chatgpt" && { provider: "openai", model });
export const spent = (t) => t.cost + (t.worth || 0);
const tokens = (sent, said) => ({ input: Math.round(Object.values(sent).reduce((a, b) => a + b, 0) / 3), output: Math.round(said / 3) });

const amount = (n) => (Number.isFinite(+n) && n > 0 ? +n : 0);

export const helper = (r, key) => (!key.app && r.data.cheap && r.data.cheap !== r.data.model && r.cheapOff !== r.data.cheap ? r.data.cheap : "");

export function count(key, model, usage, r, main, kind, sent, said) {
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
  const twin = like(key, model, u);
  if (twin) u.worth = cost(twin.provider, twin.model, u);
  if (main) Object.assign(u, { main, saved: u.guess || !known(bill(key), main) ? 0 : Math.max(0, cost(bill(key), main, u) - u.cost) });
  send({ op: "usage", keyId: key.id, usage: store.addUsage(key.id, u, !["ollama", "test"].includes(key.provider)) });
  if (!r) return left.use(key, "", u);
  if (kind && !(key.app && !u.input && !u.output)) note(r, key, model, u, kind, sent, said);
  add(r.spend.total, u);
  if (twin) r.like = twin;
  let job = "";
  // nobody runs while a checker reads, so it goes with the work it read
  if (kind === "check" && r.spend.runs.length) add(r.spend.runs.at(-1), u);
  else if (r.running) {
    add(r.run, u);
    r.run.steps++;
    if (kind !== "router") job = jobs.spend(r.data.id, key, main || model, helper(r, key), u);
  }
  left.use(key, job, u);
  keep(r, "spend.json", r.spend, { sure: r.running ? "step" : "end" });
  send({ op: "spend", agentId: r.data.id, spend: r.spend });
  const p = payer(r);
  if (p !== r) {
    add(p.spend.total, u);
    keep(p, "spend.json", p.spend, { sure: r.running ? "step" : "end" });
    send({ op: "spend", agentId: p.data.id, spend: p.spend });
  }
  near(p);
}

// budgets
const dollars = (n) => `$${n.toFixed(2)}`;
const used = (n, list) => (list.every((x) => x.spend.total.priced !== false && !x.spend.total.worth) ? "" : "~") + dollars(n);
// plans have no price a token so a budget on one goes by what a key would cost
const how = (list) => (list.some((x) => x.spend.total.worth) ? " On a plan, that's what the tokens would cost with an API key." : "");
const flying = (list) => list.flatMap((x) => [...x.flying]);
const sum = (list) => list.reduce((n, x) => n + x.cost, 0);
const waiters = [];

export function land() {
  for (const go of waiters.splice(0)) go();
}

function tight(r, next) {
  const p = store.getProject(pid(r));
  const full = (cap, had, list) => cap && list.length && had + sum(list) + next > cap;
  return next > 0 && (full(r.data.cap, spent(r.spend.total), flying([r])) || full(p?.cap, projectSpent(pid(r)), flying(members(pid(r)))));
}

export async function turn(r, key, models, sent, wait = () => {}) {
  if (chats.includes(key.provider)) await provider(key).warm();
  const last = r.calls.findLast((c) => c.kind === "step");
  const guess = { input: Math.max(tokens(sent, 0).input, last?.input || 0), output: last?.output || 1000 };
  const call = { cost: Math.max(...models.map((m) => {
    const twin = like(key, m, r);
    return twin ? cost(twin.provider, twin.model, guess) : cost(bill(key), m, guess);
  })) };
  const p = payer(r);
  while (true) {
    await wait();
    if (over(p) || r.abort?.signal.aborted) return null;
    if (!tight(p, call.cost)) break;
    if (r.running) setNow(r, "budget");
    await new Promise((done) => waiters.push(done));
  }
  p.flying.add(call);
  return () => {
    p.flying.delete(call);
    land();
  };
}

export function projectSpent(p) {
  return members(p).reduce((n, x) => n + spent(x.spend.total), spent({ cost: 0, ...store.getProject(p)?.past }));
}

export function over(r) {
  const cap = r.data.cap;
  if (cap && spent(r.spend.total) >= cap) return `${r.data.name} has spent ${used(spent(r.spend.total), [r])} of its ${dollars(cap)} budget.${how([r])}`;
  const p = store.getProject(pid(r));
  const all = projectSpent(pid(r));
  if (p?.cap && all >= p.cap) return `The ${p.name} project has spent ${used(all, members(pid(r)))} of its ${dollars(p.cap)} budget.${how(members(pid(r)))}`;
}

function near(r) {
  const cap = r.data.cap;
  const mine = spent(r.spend.total);
  if (cap && mine >= cap * 0.8 && mine < cap && r.data.warned80 !== cap) {
    store.updateAgent(r.data.id, { warned80: cap });
    const text = `${r.data.name} has used ${used(mine, [r])} of its ${dollars(cap)} budget. It stops when it reaches the cap.${how([r])}`;
    addEvent(r, { type: "note", text });
    send({ op: "budget", text });
  }
  const p = store.getProject(pid(r));
  const all = projectSpent(pid(r));
  if (p?.cap && all >= p.cap * 0.8 && all < p.cap && p.warned80 !== p.cap) {
    store.setProject(p.id, { warned80: p.cap });
    send({ op: "budget", text: `The ${p.name} project has used ${used(all, members(pid(r)))} of its ${dollars(p.cap)} budget. Its agents stop when it reaches the cap.${how(members(pid(r)))}` });
  }
}

export function block(r, why) {
  if (r.status !== "budget") {
    addEvent(r, { type: "note", text: `Stopped: ${why} Raise the budget to keep going.` });
    log(r, { kind: "note", text: `Stopped by the budget. ${why}` });
  }
  setStatus(r, "budget");
}

export function unblock(p) {
  for (const r of spenders(p)) if (r.status === "budget" && !over(payer(r))) {
    if (due(r) || r.again) wake(r);
    else setStatus(r, "idle");
  }
  land();
}
