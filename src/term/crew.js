import fs from "node:fs";
import * as store from "../store.js";
import * as agents from "../agent.js";
import * as branch from "../branch.js";
import * as broker from "../broker.js";
import * as catchup from "../catchup.js";
import * as git from "../git.js";
import * as goal from "../goal.js";
import * as issue from "../issue.js";
import * as undo from "../undo.js";
import { begin } from "../agent/begin.js";
import { checker } from "../agent/edit.js";
import { ended } from "../ends.js";
import { roots } from "../roots.js";
import { state as meets } from "../merge/fix.js";
import { clean } from "../bus.js";
import { asksYou } from "../../web/catchup.js";
import { plain } from "../../web/plain.js";
import { result, testing } from "./end.js";
import { feed, hush, show, wash } from "./feed.js";
import { pick, spot } from "./serve.js";

let quiet = false;
export const boot = (own) => (quiet = !!own);

const low = (s) => String(s ?? "").trim().toLowerCase();
const goalOf = (id) => goal.all().find((g) => g.agentId === id);
const lastAsk = (r) => r.events.findLast((e) => e.type === "msg" && e.dir === "in" && e.from === "user");
const active = (r) => r.running || ["working", "waiting", ...(quiet ? [] : ["limit", "paused"])].includes(r.status) || goal.checking(r.data.id) || goalOf(r.data.id)?.state === "ask" || agents.settingUp(r.data.id);

export const busy = () => agents.all().some((a) => ["working", "waiting"].includes(a.status) || goal.checking(a.id));

const holds = new Set();
export const held = () => holds.size > 0;

export function hold(res) {
  holds.add(res);
  res.on("close", () => holds.delete(res)).on("error", () => {});
  res.writeHead(200, { "cache-control": "no-store" });
  res.write("\n");
}

// find
const near = (a, folder) => !!folder && roots(a).flatMap((x) => [x.git?.repo, x.folder]).some((f) => f && fs.existsSync(f) && store.under(f, folder));
const projectOf = (a) => store.getProject(a.project || "main")?.name || "";
const names = (list) => list.map((a) => a.name).join(", ");

export function find({ agent, folder, project }) {
  const p = project && store.listProjects().find((x) => low(x.name) === low(project));
  if (project && !p) throw new Error(`mun has no project called ${project}.`);
  if (low(agent) && !agents.all().some((a) => low(a.name) === low(agent)) && store.shelf().some((a) => low(a.name) === low(agent))) throw new Error(`${agent} is in the archive. Bring it back in mun first.`);
  const all = agents.all().filter((a) => !p || (a.project || "main") === p.id);
  if (!low(agent)) {
    const here = all.filter((a) => near(a, folder));
    if (here.length === 1) return here[0];
    throw new Error(here.length ? `More than one agent works here, so say which: ${names(here)}.` : "No agent works in this folder, so say which one you mean. mun agents lists them.");
  }
  const hits = all.filter((a) => low(a.name) === low(agent) || a.id === agent);
  if (!hits.length) throw new Error(`mun has no agent called ${agent}. mun agents lists them.`);
  if (hits.length < 2) return hits[0];
  const here = hits.filter((a) => near(a, folder));
  if (here.length === 1) return here[0];
  throw new Error(`${hits.length} agents are called ${hits[0].name}, so add --project with one of these: ${hits.map(projectOf).join(", ")}.`);
}

// list
const doing = (a) => {
  const g = goalOf(a.id);
  if (a.status !== "idle") return a.status;
  if (g?.state === "check") return "checking";
  if (["wait", "line", "running"].includes(g?.state)) return "testing";
  return g?.state === "ask" ? "waiting" : "idle";
};

function says(r, now) {
  const last = r.events.findLast((e) => e.type === "msg" && e.dir === "out" && e.to === "user")?.text || "";
  if (now === "error" || now === "budget") return r.events.findLast((e) => ["error", "note"].includes(e.type))?.text || "";
  if (now !== "idle" || !last) return "";
  return (ended(r) === "asked" && asksYou(last)) || plain(last);
}

export function list() {
  const asks = broker.list();
  const rows = agents.all().map((a) => {
    const r = agents.get(a.id);
    const now = doing(a);
    return {
      id: a.id,
      agent: a.name,
      project: projectOf(a),
      status: now,
      ended: now === "idle" ? ended(r) : "",
      asks: asks.filter((q) => q.agentId === a.id).map((q) => q.id),
      now: a.now,
      until: a.until || 0,
      since: a.since,
      at: r.events.at(-1)?.at || a.added,
      says: says(r, now).slice(0, 500),
      model: a.model,
      folders: roots(a).map((x) => ({ folder: x.git?.repo || x.folder, ...(x.git && { base: x.git.base, branch: x.git.branch }) })),
    };
  });
  return { agents: show(rows), asks: wash(asks.map(hush), clean), projects: store.listProjects().length };
}

// start
async function linked(text) {
  if (/\s/.test(text) || !issue.pick(text)) return null;
  const seen = await issue.look(text);
  if (seen.signin) throw new Error(`${seen.why} ${seen.service ? "Open mun, press Fix an Issue and paste the link there to sign in." : "Sign in with gh auth login, or add a token in the app."}`);
  return seen;
}

export async function start(b) {
  const text = String(b.job || "").trim();
  if (!text) throw new Error("Write the job first.");
  const from = spot(b.folder);
  const command = String(b.test || "").trim();
  if (command) goal.read(command, b.tries);
  const p = b.project && store.listProjects().find((x) => low(x.name) === low(b.project));
  if (b.project && !p) throw new Error(`mun has no project called ${b.project}.`);
  const project = p?.id || store.current();
  const repo = await git.find(from).catch(() => "");
  const seen = await linked(text);
  const twin = agents.all().filter((a) => near(a, from)).at(-1);
  const { keyId, model } = await pick(b, twin);
  const check = b.check ? checker({ ...(await pick({ model: b.check })), rounds: b.rounds }) : null;
  if (seen) {
    const a = await issue.start({ id: seen.id, folder: repo || seen.folder || from, keyId, model, old: b.old === true, branch: b.branch, project, command, tries: b.tries });
    if (a.old) throw new Error(`Your ${a.base} is older than the one on ${a.on || "GitHub"}. Run git pull first, or add --old to start from what you have.`);
    if (check) agents.edit(a.id, { check });
    return told(a.id, { issue: { called: seen.called, title: seen.title, by: seen.by } });
  }
  if (b.branch && !repo) throw new Error("--branch needs a git repo, and this folder isn't in one.");
  const a = await begin({ keyId, model, name: b.name, task: text, role: "", folder: repo ? "" : from, repo, branch: b.branch, project, cap: b.budget, check });
  if (command) await goal.start(a.id, { text, command, tries: b.tries, typed: true });
  else agents.post({ from: "user", to: a.name, text, typed: true, project });
  return told(a.id);
}

function told(id, more) {
  const { data } = agents.get(id);
  return show({ id, agent: data.name, project: projectOf(data), model: data.model, key: store.getKey(data.keyId)?.label, folder: data.git?.repo || data.folder, ...(data.git && { base: data.git.base, branch: data.git.branch }), ...more });
}

export function say(b) {
  const text = String(b.text || "").trim();
  if (!text) throw new Error("Write a message first.");
  const a = find(b);
  const was = agents.get(a.id).running;
  if (!agents.post({ from: "user", to: a.name, text, typed: true, project: a.project || "main" })) throw new Error(`${a.name} can't get messages right now.`);
  const r = agents.get(a.id);
  return { id: a.id, agent: a.name, status: r.status, later: was, paused: !!r.paused };
}

// follow
export async function follow(res, b) {
  const write = (x) => res.write(`${JSON.stringify(x)}\n`);
  res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
  res.on("error", () => {});
  let a;
  try {
    a = find(b);
  } catch (err) {
    write({ type: "end", state: "refused", why: clean(err.message) });
    return res.end();
  }
  const r = agents.get(a.id);
  const from = lastAsk(r);
  const g = goalOf(a.id);
  const { git: on } = r.data;
  const job = { id: a.id, only: true, at: from?.at || Date.now(), was: g && g.msg !== from?.msg && !testing.includes(g.state) ? g.id : undefined, watch: b.watch === true, lines: b.lines === true, own: (id) => id === a.id, tools: new Set(), asks: new Map(), guides: [], denied: 0, out: write, look: () => {}, alone: () => null };
  if (job.watch) catchup.here();
  const beat = setInterval(() => write({ type: "beat" }), 15000);
  const closed = new Promise((go) => res.on("close", go));
  const over = new Promise((go) => (job.look = () => setImmediate(() => {
    const now = agents.get(a.id);
    if (now !== r || !active(r) || (!job.watch && job.asks.size)) go(true);
  })));
  write(show({ type: "start", id: a.id, agent: a.name, folder: on?.repo || r.data.folder, model: r.data.model, key: store.getKey(r.data.keyId)?.label || "", project: projectOf(a), ...(on && { branch: on.branch }) }));
  job.past = r.events.slice(from ? r.events.indexOf(from) : -20);
  job.waiting = broker.list().filter((q) => q.agentId === a.id);
  const close = feed(job, write);
  job.stopped = !active(r) && ended(r) === "stopped";
  const worked = active(r);
  job.look();
  await Promise.race([over, closed]);
  clearInterval(beat);
  close();
  if (res.destroyed) return;
  const waits = !job.watch && job.asks.size > 0;
  const last = r.events.at(-1);
  write(show({ ...result(job), agent: a.name, hint: "", ...(!worked && last && { ms: Math.max(0, (last.end || last.at) - job.at) }), ...(waits && { state: "waiting", why: `${a.name} waits for your answer.` }) }));
  res.end();
}

// diff
const count = (lines, t) => lines.filter((l) => l.t === t).length;

function hunks(lines) {
  const out = [];
  for (const l of lines) {
    if (l.t === "gap") out.push([]);
    else (out.at(-1) || out[out.push([]) - 1]).push(l);
  }
  return out.filter((h) => h.length).map((h) => {
    const [a, b] = ["a", "b"].map((k) => h.map((l) => l[k]).filter((n) => n));
    const at = (list) => `${list[0] || 0},${list.length}`;
    return `@@ -${at(a)} +${at(b)} @@\n${h.map((l) => `${l.t}${l.text}\n`).join("")}`;
  }).join("");
}

function patchOf(rows) {
  return rows.map((f) => {
    const head = `diff --git a/${f.path} b/${f.path}\n`;
    if (!f.lines) return `${head}Binary files differ\n`;
    return `${head}--- ${f.how === "add" ? "/dev/null" : `a/${f.path}`}\n+++ ${f.how === "gone" ? "/dev/null" : `b/${f.path}`}\n${hunks(f.lines)}`;
  }).join("");
}

export async function changes(b) {
  const a = find(b);
  const r = agents.get(a.id);
  await undo.late(r.data);
  const own = roots(r.data).filter((x) => x.git && (!b.repo || low(x.name) === low(b.repo)));
  if (own.length && !b.last) {
    const parts = await Promise.all(own.map((x) => branch.patch(a.id, x.name)));
    return { agent: a.name, parts: parts.map((p) => ({ ...p, bytes: clean(p.bytes) })) };
  }
  const rows = undo.rows(a.id, b.last ? lastAsk(r)?.at || 0 : 0, 3);
  const files = rows.map(({ lines, same, ...f }) => ({ ...f, ...(lines ? { plus: count(lines, "+"), minus: count(lines, "-") } : { binary: true }) }));
  return { agent: a.name, last: !!b.last, parts: [{ repo: "", files, bytes: Buffer.from(clean(patchOf(rows))).toString("latin1"), loose: 0 }] };
}

// undo
function free(a) {
  const r = agents.get(a.id);
  if (active(r)) throw new Error(`${a.name} is still working. Wait until it's done, or stop it first.`);
  return r;
}

export async function back(b) {
  const a = find(b);
  const r = free(a);
  await undo.late(r.data);
  const job = agents.lastJob(a.id);
  if (!job) throw new Error(`There's nothing from ${a.name} to undo.`);
  const from = undo.list(a.id).find((c) => c.id === job.change).at;
  const files = undo.touched(a.id, from);
  const at = Date.now();
  try {
    const { skipped } = undo.undo(a.id, job.change, true);
    return show({ agent: a.name, job: job.text, files: files.filter((f) => !skipped.includes(f)), skipped });
  } finally {
    await git.undone(undo.list(a.id).filter((c) => c.undone >= at).flatMap((c) => c.files));
  }
}

export function halt(b) {
  const a = find(b);
  const was = active(agents.get(a.id));
  agents.stop(a.id);
  return { agent: a.name, was: !!was };
}

// merge
export async function look(b) {
  const a = find(b);
  free(a);
  const all = roots(a).filter((x) => x.git);
  if (!all.length) throw new Error(`${a.name} works right in ${roots(a)[0].folder}, so there's no branch to merge.`);
  const at = b.repo ? all.find((x) => low(x.name) === low(b.repo)) : all[0];
  if (!at) throw new Error(`${a.name} has no repo called ${b.repo}. It has ${names(all)}.`);
  if (!b.repo && all.length > 1) throw new Error(`${a.name} works in more than one repo, so add --repo with one of these: ${names(all)}.`);
  const more = { id: a.id, agent: a.name, repo: at.git.repo, spot: at.name };
  if (b.undo) return { ...more, base: at.git.base };
  const p = await agents.lookMerge(a.id, at.name);
  if ((await meets(a.id, at.name, true)).landed) throw new Error(`There's nothing left to merge. ${p.base} has all of it already.`);
  const g = goalOf(a.id);
  const red = g?.command && (g.state === "hold" || (g.state === "stop" && !g.ok)) ? g.command : "";
  return show({ ...p, ...more, red, one: store.settings().merge !== "all" });
}
