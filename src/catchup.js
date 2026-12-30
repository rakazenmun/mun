import * as store from "./store.js";
import * as agents from "./agent.js";
import * as goal from "./goal.js";
import * as race from "./race.js";
import * as debate from "./debate.js";
import * as broker from "./broker.js";
import * as undo from "./undo.js";
import { made } from "./review.js";
import { junkIn } from "./copies.js";
import { relOf } from "./roots.js";
import { past } from "./agent/disk.js";
import { free, planned } from "./prices.js";
import { bus, send, clean } from "./bus.js";
import { bad, empty, jobsOf, main, users } from "./ends.js";
import { asksYou } from "../web/catchup.js";

export { jobsOf };

const GONE = Number(process.env.MUN_TEST_GONE ?? 36e5);
const LONG = 400;
const FILES = 40;
const NEWS = 50;
const file = "catchup.json";
let book = store.load(file, {});

const save = () => store.save(file, book);
const cut = (text) => clean(text).replace(/\s+/g, " ").trim().slice(0, LONG);

// what it cost
const meter = () => ({
  use: Object.fromEntries(store.listKeys().map(({ id, usage: u }) => [id, { cost: u.cost, tokens: u.input + u.output }])),
  who: Object.fromEntries(store.live().map(({ id }) => [id, agents.get(id).spend.total.cost])),
});

function bill({ use, who }) {
  const out = { dollars: 0, tokens: 0, plan: 0, guess: false };
  for (const k of store.listKeys()) {
    const was = use[k.id] || { cost: 0, tokens: 0 };
    const tokens = k.usage.input + k.usage.output - was.tokens;
    if (tokens <= 0) continue;
    out.tokens += tokens;
    out.dollars += Math.max(0, k.usage.cost - was.cost);
    if (planned(k.provider)) out.plan += tokens;
    else if (!k.free && !free(k.provider) && !k.usage.priced) out.guess = true;
  }
  const by = agents.all().map((a) => [a, a.spent.cost - (who[a.id] || 0)]).sort((a, b) => b[1] - a[1]);
  if (by.length > 1 && by[1][1] > 0 && by[0][1] > out.dollars / 2) Object.assign(out, { most: by[0][0].name });
  return out;
}

// jobs
function newest(r, from) {
  const all = !r.events.length || r.events[0].at <= from ? r.events : past(r);
  const first = all.findLastIndex((e) => e.at <= from && e.type === "msg" && e.dir === "in");
  return jobsOf(all.slice(Math.max(0, first)));
}

const testing = ["work", "wait", "ask", "line", "running", "check"];

function stateOf(r, g, ask) {
  if (ask) return "ask";
  if (["error", "budget", "limit"].includes(r.status)) return r.status;
  if (r.paused) return "paused";
  if (r.cut) return "shut";
  if (g?.state === "hold" && g.why.endsWith("waiting for your OK on its plan.")) return "plan";
  return r.running || r.inbox.length || testing.includes(g?.state) ? "busy" : "";
}

function agentRow(r, from, to) {
  const { id, name } = r.data;
  if (!r.events.slice(-3).some((e) => (e.end || e.at) > from)) return null;
  const list = newest(r, from).filter((j) => j.end > from && j.at <= to);
  const last = list.at(-1);
  if (!last) return null;
  const ask = broker.list().find((q) => q.agentId === id && q.at > from);
  const state = stateOf(r, goal.all().find((g) => g.agentId === id), ask);
  const over = list.filter((j) => j.how && !(j === last && state && !bad.includes(j.how)));
  const stuck = state && state !== "busy";
  const j = stuck || !over.length ? last : main(over);
  const fixed = (x) => list.some((y) => y.at > x.at && y.text === x.text && !bad.includes(y.how));
  const files = undo.touched(id, from, to).filter((f) => !junkIn(relOf(r.data, f)) && !made.test(relOf(r.data, f)));
  const how = stuck ? state : over.length ? j.how : "busy";
  return {
    id, name, project: r.data.project || "main", how, job: cut(j.text), at: ask?.at || j.on, own: list.some((x) => x.how !== "passed" && (x.by === "user" || users.includes(x.to))),
    ...(state === "busy" && { busy: true }),
    ...(j.line && { line: cut(j.line) }),
    ...(j.bent && { note: cut(goal.edits(j.bent)) }),
    ...(how === "said" && { said: cut(j.said), asks: j.to === "user" ? cut(asksYou(j.said)) : "", ...(empty(id, j) && { empty: true }), ...(j.bad && { bad: cut(j.bad) }) }),
    ...(how === "limit" && { until: r.until }),
    ...(ask && { ask: ask.id }),
    jobs: over.length,
    missed: over.filter((x) => x !== j && bad.includes(x.how) && !fixed(x)).length,
    files: files.slice(0, FILES),
    extra: Math.max(0, files.length - FILES),
  };
}

// a race or a pull request leaves no time behind, so mun writes down when it heard
const heard = (from, how, id) => (book.news || []).filter((n) => n.at > from && n.how === how && (!id || n.id === id));
const racing = (r) => r.lanes.some((l) => ["ready", "running"].includes(l.state) || ["line", "ask", "running"].includes(l.test?.state));
const on = new Set();

function write(n) {
  book.news = [...(book.news || []).filter((x) => !(x.how === n.how && x.id === n.id && x.how === "race")), { ...n, at: Date.now() }].slice(-NEWS);
  save();
}

bus.on("out", (p) => {
  if (p.op === "pr") write({ how: "pr", id: p.agentId, name: p.name, what: p.what || "pull request", line: p.text });
  if (p.op !== "race") return;
  const { id } = p.race;
  if (p.race.status === "open" && racing(p.race)) on.add(id);
  else if (on.delete(id) && p.race.status === "open") write({ how: "race", id });
});

function story(start, to) {
  const { from } = start;
  const rows = store.live().filter((a) => !a.race && !a.boss).map((a) => agentRow(agents.get(a.id), from, to)).filter(Boolean);
  const more = [
    ...race.all().filter((r) => r.status === "open" && !racing(r)).flatMap((r) => heard(from, "race", r.id).map(({ at }) => ({ id: r.id, how: "race", project: r.project, job: cut(r.job), at }))),
    ...debate.all().filter((d) => d.status !== "running" && d.end > from && d.end <= to).map((d) => ({ id: d.id, how: "debate", project: d.project, job: cut(d.question), at: d.end, line: cut(d.why || "") })),
    ...heard(from, "pr").filter((p) => store.getAgentData(p.id)).map((p) => ({ ...p, project: store.getAgentData(p.id).project || "main" })),
  ];
  const all = [...rows, ...more].sort((a, b) => b.at - a.at);
  return all.some((r) => !["busy", "ask", "paused", "stopped"].includes(r.how)) ? { from, to, cost: bill(start), rows: all } : null;
}

// here
const open = () => !!book.last && !book.last.closed;
const start = () => (open() && !book.last.seen ? book.last.start : book.mark);

export function view() {
  const { start: _, ...last } = open() ? book.last : {};
  return { ...last, read: book.read || 0 };
}

const tell = () => send({ op: "catchup", catchup: view() });

function end() {
  book.read = book.last.to;
  book.last.closed = true;
}

// a mouse that moved at 3 am would hide what happened before it, so one nobody read goes on
export function here() {
  const now = Date.now();
  const from = start();
  const got = book.mark && now - book.mark.from >= GONE && story(from, now);
  const old = open() && book.last.seen && now - book.last.seen >= GONE;
  if (old) end();
  if (got) book.last = { ...got, start: from };
  book.mark = { from: now, ...meter() };
  book.news = (book.news || []).filter((n) => n.at > start().from);
  save();
  if (got || old) tell();
  return view();
}

export function seen() {
  if (!open() || book.last.seen) return;
  book.last.seen = Date.now();
  save();
  tell();
}

export function close() {
  if (!open()) return;
  end();
  save();
  tell();
}

// mun news
export function news() {
  const now = Date.now();
  if (book.mark && now - book.mark.from >= GONE) here();
  const got = !(open() && !book.last.seen) && book.mark && story(book.mark, now);
  if (got && !open()) book.last = { ...got, start: book.mark, seen: now, closed: true };
  here();
  seen();
  const { start: _, ...last } = got || book.last || { from: now };
  return { ...last, live: { agents: agents.all(), requests: broker.list(), projects: store.listProjects() } };
}
