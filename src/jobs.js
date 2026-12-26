import fs from "node:fs";
import path from "node:path";
import * as store from "./store.js";
import * as undo from "./undo.js";
import * as git from "./git.js";
import { bus, send } from "./bus.js";
import { disk } from "./errors.js";
import { free, planned } from "./prices.js";
import { nameOf } from "../web/scores.js";
import { roots } from "./roots.js";

const file = path.join(store.home, "jobs.json");
const MOST = 1000;
const first = !fs.existsSync(file);
const passed = { pass: "pass", fail: "fail", late: "fail" };
const resting = ["paused", "limit", "budget"];
const asked = new Set();
let jobs = store.read(file, []);

for (const j of jobs) if (j.state === "open") Object.assign(j, { since: 0, last: resting.includes(j.last) ? j.last : "error" });

export const all = () => jobs;

let later = 0;

function save() {
  clearTimeout(later);
  later = 0;
  while (jobs.length > MOST) jobs.splice(Math.max(0, jobs.findIndex((j) => j.state !== "open")), 1);
  try {
    store.write(file, JSON.stringify(jobs));
  } catch (err) {
    if (!disk(err)) throw err;
  }
}

const soon = () => (later ||= setTimeout(save, 10000).unref());
process.on("exit", () => later && save());

function tell() {
  save();
  send({ op: "scores" });
}

const opened = (id) => jobs.findLast((j) => j.agent === id && j.state === "open");

function clock(j, on) {
  const now = Date.now();
  if (j.since) j.ms += now - j.since;
  j.since = on ? now : 0;
}

function begin(a) {
  const more = jobs.findLast((j) => j.agent === a.id && (j.state === "open" || j.long || j.race));
  const fresh = asked.delete(a.id);
  if (more && (a.race || more.long || !fresh || more.last !== "error")) return Object.assign(more, { state: "open", end: 0, long: false, halted: false });
  if (more) close(more, "stopped");
  const j = { id: store.newId(), agent: a.id, at: Date.now(), state: "open", ms: 0, since: 0, by: [], ...(a.race && { race: a.race }) };
  const [one, ...others] = a.race ? [] : roots(a).filter((r) => r.git).map(({ git: { repo, base, branch } }) => ({ repo, base, branch }));
  if (one) j.git = one;
  if (others.length) j.more = others;
  jobs.push(j);
  return j;
}

function close(j, state) {
  clock(j, false);
  Object.assign(j, { state, end: Date.now() });
  if (j.race) return;
  if (!j.changed && !j.goal) jobs = jobs.filter((x) => x !== j);
  else if (j.more) tips(j).catch(() => {});
  else if (j.git) git.tip(j.git.repo, j.git.branch).then((sha) => ((j.git.sha = sha), save()), () => {});
}

const gits = (j) => [j.git, ...(j.more || [])].filter(Boolean);

// a repo the job didn't touch would count as merged at once
async function tips(j) {
  const out = [];
  for (const g of gits(j)) {
    g.sha = await git.tip(g.repo, g.branch).catch(() => "");
    if (g.sha && !(await git.merged(g.repo, g.base, [g.sha])).size) out.push(g);
  }
  if (!out.length) return;
  [j.git, ...j.more] = out;
  save();
}

function status(a) {
  const on = a.status === "working" && !a.line;
  const j = a.status === "working" ? begin(a) : opened(a.id);
  if (!j) return;
  j.last = a.status;
  if (on !== !!j.since) clock(j, on);
  if (a.status !== "idle") return;
  close(j, j.halted || j.long ? "stopped" : "done");
  tell();
}

function changes(id) {
  const list = undo.list(id).filter((c) => !["race", "back", "part"].includes(c.tool));
  let news = false;
  for (const j of jobs.filter((j) => j.agent === id && !j.race)) {
    const mine = list.filter((c) => c.at >= j.at && c.at <= (j.end || Infinity));
    const undone = mine.some((c) => c.undone);
    if (!mine.length || (j.changed && !!j.undone === undone)) continue;
    Object.assign(j, { changed: true, undone });
    news = true;
  }
  if (news) tell();
}

const ended = (l) => l.state === "done" || (l.state === "stopped" && !!l.why);

function settle(r, make) {
  if (!["kept", "dropped"].includes(r.status) || !r.go) return;
  r.lanes.forEach((l, i) => {
    let j = l.id && jobs.find((j) => j.race === r.id && j.agent === l.id);
    if (r.why || (r.winner !== i && !ended(l))) return j && (jobs = jobs.filter((x) => x !== j));
    if (!j && make && (j = { id: store.newId(), agent: l.id, race: r.id, at: r.at, by: make(l) })) jobs.push(j);
    if (j) Object.assign(j, { state: "done", ms: l.ms, since: 0, end: r.end, won: r.winner === i, undone: r.undone, test: passed[l.test?.state] });
  });
}

function goal(g) {
  const j = jobs.findLast((j) => j.goal === g.id) || opened(g.agentId) || (!g.command && jobs.findLast((j) => j.agent === g.agentId));
  if (!j) return;
  const over = g.state === "pass" || (g.state === "stop" && (g.ok || /^It (still fails|failed)/.test(g.why)));
  Object.assign(j, { goal: g.id, long: !over, ...(over && g.command && { test: g.state === "stop" && !g.ok ? "fail" : [...g.files, ...(g.packs || [])].some((f) => f.how !== "add") ? "" : "pass" }) });
  if (j.state !== "open") j.state = over ? "done" : "stopped";
  tell();
}

bus.on("out", (p) => {
  if (p.op === "agent") return status(p.agent);
  if (p.op === "changes") return changes(p.agentId);
  if (p.op === "race" && ["kept", "dropped"].includes(p.race.status)) return settle(p.race), tell();
  if (p.op === "goal") return goal(p.goal);
  if (p.op === "removed") {
    jobs = jobs.filter((j) => j.agent !== p.agentId || (j.race ? j.won !== undefined : j.state !== "open"));
    return save();
  }
  if (p.op !== "event") return;
  const e = p.event;
  if (e.type === "msg" && e.dir === "in") asked.add(e.agentId);
  if (e.type !== "note") return;
  const j = opened(e.agentId);
  if (j && e.text === "Stopped.") j.halted = true;
  if (j && /^Paused after/.test(e.text)) j.long = true;
});

const blank = (key, model, helper) => ({ provider: key.provider, host: key.provider === "custom" ? new URL(key.url).host : "", model: nameOf(key.provider, model), helper: helper ? nameOf(key.provider, helper) : "", input: 0, output: 0, cost: 0, pay: "free" });
const pays = ["free", "plan", "paid", "unknown"];

function payFor(key, u) {
  if (u.guess) return "unknown";
  if (key.free) return "free";
  if (u.cost || u.as || !free(key.provider)) return "paid";
  return planned(key.provider) ? "plan" : "free";
}

function add(to, u, pay) {
  to.input += u.input;
  to.output += u.output;
  to.cost += u.cost;
  to.pay = pays[Math.max(pays.indexOf(to.pay), pays.indexOf(pay))];
  return to;
}

export function spend(id, key, model, helper, u) {
  const j = opened(id);
  if (!j) return;
  const now = blank(key, model, helper);
  let by = j.by.find((b) => ["provider", "host", "model", "helper"].every((k) => b[k] === now[k]));
  if (!by) j.by.push((by = now));
  add(by, u, payFor(key, u));
  clock(j, !!j.since);
  soon();
  return j.id;
}

// plans
export function share(id, key, row, n) {
  const j = jobs.find((j) => j.id === id);
  if (!j) return;
  if (j.plan !== key) Object.assign(j, { plan: key, left: {} });
  j.left[row] = (j.left[row] || 0) + n;
  soon();
}

const ENOUGH = 3;

export function usual(key, model, goal) {
  const mine = (b) => b.provider === key.provider && b.model === nameOf(key.provider, model);
  const list = jobs.filter((j) => j.plan === key.id && j.state !== "open" && !!j.goal === goal && j.by.length === 1 && mine(j.by[0])).slice(-20);
  const out = {};
  for (const row of new Set(list.flatMap((j) => Object.keys(j.left)))) {
    const all = list.map((j) => j.left[row]).filter((n) => n !== undefined).sort((a, b) => a - b);
    if (all.length >= ENOUGH) out[row] = all[Math.floor(all.length / 2)];
  }
  return out;
}

export function sent(a) {
  for (const j of jobs) if (j.state === "done" && gits(j).some((g) => g.repo === a.git.repo && g.branch === a.git.branch)) j.kept = true;
  tell();
}

export async function merged() {
  const wait = jobs.filter((j) => j.git?.sha && !j.kept && !j.undone && j.state === "done").reverse().flatMap((j) => gits(j).map((git) => ({ j, git })));
  const hit = new Set();
  const into = (x) => `${x.git.repo}\n${x.git.base}`;
  for (const place of new Set(wait.map(into))) {
    const here = wait.filter((x) => into(x) === place);
    const { repo, base } = here[0].git;
    const done = await git.merged(repo, base, [...new Set(here.map((x) => x.git.sha))]);
    for (const { j, git: g } of here) {
      const line = `${place}\n${g.branch}`;
      if (hit.has(line) || done.has(g.sha)) hit.add(line) && (j.kept = true);
    }
  }
  if (hit.size) save();
}

function old(r) {
  const a = r.data;
  const key = store.getKey(a.keyId);
  if (!key || a.race || a.git) return;
  const list = undo.list(a.id).filter((c) => !["race", "back", "part"].includes(c.tool));
  for (const x of r.spend.runs) {
    const mine = list.filter((c) => c.at >= x.at && c.at <= x.end);
    if (!mine.length || x.model !== a.model || (x.cheap && !a.cheap)) continue;
    const cut = r.events.some((e) => e.at >= x.at && e.at <= x.end && (e.type === "error" || (e.type === "note" && /^(Stopped|Paused after)/.test(e.text))));
    jobs.push({ id: store.newId(), agent: a.id, at: x.at, end: x.end, state: cut ? "stopped" : "done", changed: true, undone: mine.some((c) => c.undone), by: [add(blank(key, a.model, a.cheap), x, payFor(key, { ...x, guess: !x.priced }))] });
  }
}

export function boot(runners, races) {
  if (!first) return;
  runners.forEach(old);
  for (const r of races) settle(r, (l) => {
    if (!l.spent || l.spent.cheap || l.provider === "custom") return [];
    const key = { provider: l.provider, free: l.free };
    return [add(blank(key, l.model), l.spent, payFor(key, { ...l.spent, guess: l.spent.priced === false }))];
  });
  jobs.sort((a, b) => a.at - b.at);
  save();
}
