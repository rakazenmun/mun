import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "../store.js";
import * as agents from "../agent.js";
import { checker } from "../agent/edit.js";
import * as broker from "../broker.js";
import * as git from "../git.js";
import * as goal from "../goal.js";
import * as guide from "../guide.js";
import * as skills from "../skills.js";
import * as issue from "../issue.js";
import * as local from "../local.js";
import * as rules from "../rules.js";
import * as undo from "../undo.js";
import * as catchup from "../catchup.js";
import { junkIn } from "../copies.js";
import { bus, clean, send, tellProjects } from "../bus.js";
import { explain, names } from "../errors.js";
import { veil } from "../shown.js";
import { free, planned } from "../prices.js";
import { paths } from "../tools.js";
import { roots } from "../roots.js";
import { best, provider } from "../providers/index.js";
import * as left from "../left.js";
import { line, rowsOf, warning, when } from "../../web/left.js";
import { LOOSE, NET } from "../wall/wall.js";

const ROLE = "A general helper. Works in its own folder and asks before going outside it.";
const NOBODY = "Nobody is there to answer, and this wasn't allowed when the job started.";
const testing = ["work", "wait", "ask", "line", "running", "check"];
const live = new Map();
let quiet = false;

export const busy = () => live.size;
const uncap = (id, cap) => store.setProject(id, { cap, before: undefined });

export function boot(own) {
  quiet = !!own;
  for (const p of store.listProjects().filter((p) => p.before !== undefined)) {
    uncap(p.id, p.before);
    for (const a of agents.all()) if (a.project === p.id && a.status === "budget") agents.stop(a.id);
  }
  for (const a of store.listAgents()) if (a.term && !a.term.end) store.updateAgent(a.id, { term: { ...a.term, end: Date.now() } });
}

const wash = (x, fn) => (typeof x === "string" ? fn(x) : Array.isArray(x) ? x.map((v) => wash(v, fn)) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, wash(v, fn)])) : x);

// models
const usable = () => store.listKeys().filter((k) => !k.app || agents.all().some((a) => a.keyId === k.id));

async function modelsOf(k) {
  const key = store.getKey(k.id);
  if (key.local) await local.ready();
  return (await provider(key).models()).sort();
}

export async function models() {
  return { keys: await Promise.all(usable().map(async (k) => {
    await left.read(k.id);
    const x = left.of(k.id);
    const out = { key: k.label, provider: k.provider, left: x ? [...rowsOf(x).map((r) => line(r)), `Read ${when(x.at)}`] : [] };
    return modelsOf(k).then((models) => ({ ...out, models }), (err) => ({ ...out, models: [], why: k.local ? "" : clean(explain(err, store.getKey(k.id)).line) }));
  })) };
}

function keyFor(name) {
  const same = (x) => String(x || "").toLowerCase() === name.trim().toLowerCase();
  const all = store.listKeys();
  const key = all.find((k) => same(k.label)) || all.find((k) => same(k.provider));
  if (!key) throw new Error(`mun has no key called ${name}. Run mun models to see what it has.`);
  return key;
}

async function pick({ key, model }, old) {
  const has = (a) => a && store.getKey(a.keyId) && { keyId: a.keyId, model: a.model };
  if (!key && !model) {
    const used = (a) => agents.get(a.id).spend.runs.at(-1)?.at || a.added;
    const last = has(old) || has(agents.all().filter(has).toSorted((a, b) => used(b) - used(a))[0]);
    if (last) return last;
  }
  const list = key ? [keyFor(key)] : usable();
  if (model) {
    const seen = await Promise.all(list.map((k) => modelsOf(k).catch(() => [])));
    const own = list.findIndex((k, i) => k.id === old?.keyId && seen[i].includes(model));
    const at = own < 0 ? seen.findIndex((l) => l.includes(model)) : own;
    if (at >= 0) return { keyId: list[at].id, model };
    if (key && !seen[0].length) return { keyId: list[0].id, model };
    throw new Error(`No key has a model called ${model}. Run mun models to see what you can use.`);
  }
  for (const k of [...list.filter((k) => !k.local), ...list.filter((k) => k.local)]) {
    const all = await modelsOf(k).catch((err) => {
      if (key) throw new Error(k.local ? err.message : clean(explain(err, store.getKey(k.id)).line));
      return [];
    });
    const pick = best(all) || (k.local ? all.find((m) => (store.settings().models || []).some((x) => x.tag === m)) : "") || all[0];
    if (pick) return { keyId: k.id, model: pick };
  }
  throw new Error("mun has no model to use yet. Add a key in the app, set ANTHROPIC_API_KEY, OPENAI_API_KEY or GEMINI_API_KEY, or start Ollama with a model in it.");
}

// folder
function spot(folder) {
  if (!path.isAbsolute(String(folder))) throw new Error("mun needs the full path of the folder.");
  const full = fs.realpathSync(folder);
  if ([store.home, os.homedir()].some((d) => store.under(full, d)) || path.dirname(full) === full) throw new Error(`An agent can use everything in the folder it works in, and ${full} is too much. Go to a project folder first.`);
  if (store.under(store.home, full)) throw new Error("This folder is mun's own. Go to a project folder first.");
  return full;
}

const alike = (a, b) => a === b || (fs.existsSync(a) && store.under(a, b) && store.under(b, a));
const mine = (folder) => agents.all().filter((a) => a.term && alike(a.term.from, folder));
const lately = (folder) => mine(folder).toSorted((a, b) => b.term.at - a.term.at)[0];

function group(name) {
  const p = store.addProject(name);
  tellProjects();
  return p.id;
}

// asks
function granted({ allow, commands, test }, r) {
  const all = allow.includes("all");
  if (r.rule || (r.kind === "path" && store.under(store.home, r.target) && !roots(agents.get(r.agentId).data).some((x) => store.under(x.folder, r.target)))) return false;
  if (r.kind === "command" && r.act === LOOSE) return all;
  if (r.kind === "command" && r.act === NET) return all || allow.includes("web");
  if (r.kind === "command") return all || allow.includes("commands") || [test, ...commands].includes(r.target);
  if (r.kind === "path" && !r.git) return all || allow.includes(["list", "read"].includes(r.act) ? "read" : "write");
  if (r.kind === "server" && ["reach", "internet"].includes(r.act)) return all || allow.includes("web");
  if (r.kind === "guide") return all || allow.includes("notes");
  return all || allow.includes(r.kind);
}

// feed
const sentence = /^[\s\S]{60,}?[.!?:](?=\s)/;

function feed(job, out) {
  const { project } = job;
  const own = (id) => agents.get(id)?.data.project === project;
  const name = (id) => agents.get(id).data.name;
  const open = new Map();
  const told = new Set();
  const at = (e) => `${e.agentId} ${e.n}`;
  const say = (x, fn = (s) => veil(clean(s))) => out(wash(x, fn));

  const flow = (e, text, end) => {
    const s = open.get(at(e)) || { left: "", key: false };
    const put = (text, end) => {
      const was = s.key;
      s.key = /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text) || (was && !/-----END/.test(text));
      if (!was) say({ type: "line", kind: e.type, agent: name(e.agentId), text, end });
    };
    s.left += text;
    open.set(at(e), s);
    told.add(at(e));
    for (;;) {
      const end = s.left.indexOf("\n");
      const cut = end >= 0 ? end : sentence.exec(s.left)?.[0].length;
      if (cut === undefined) break;
      put(s.left.slice(0, cut), end >= 0);
      s.left = s.left.slice(cut + (end >= 0 ? 1 : 0));
    }
    if (!end) return;
    if (s.left) put(s.left, true);
    open.delete(at(e));
  };

  const event = (e) => {
    const agent = name(e.agentId);
    if (e.type === "text" || e.type === "thinking") {
      if (!e.end) return;
      if (job.lines && open.has(at(e))) flow(e, "", true);
      if (job.lines || !e.text.trim()) return;
      told.add(at(e));
      return say({ type: e.type, agent, text: e.text });
    }
    if (e.type === "msg") {
      if (e.dir !== "out") return;
      job.said = e.text;
      return say({ type: "message", agent, to: e.to, text: e.text, ...(told.has(at(e)) && { again: true }), ...(e.files && { files: e.files.map((f) => f.name) }) });
    }
    if (e.type === "tool") {
      const now = `${at(e)} ${e.status}`;
      if (job.tools.has(now) || e.status === "waiting" || (e.status === "denied" && e.output === undefined)) return;
      job.tools.add(now);
      const { name, label, status, note = "", output = "", try: n, most, early } = e;
      return say({ type: "tool", agent, id: e.n, name, label, status, ...(status !== "running" && { note, output }), ...(n && { try: n, most }), ...(early && { early }) });
    }
    if (e.type === "rule") return say({ type: "note", agent, text: `Offered a rule: ${rules.view().offers.find((o) => o.id === e.offer)?.text}. You can add it in the app.` });
    if (e.type === "error") job.bad = [e.text, e.fix].filter(Boolean).join(" ");
    if (e.type === "note" || e.type === "error") say({ type: e.type, agent, text: [e.text, e.fix].filter(Boolean).join(" ") });
  };

  const ask = (r) => {
    job.asks.set(r.id, r);
    const ok = granted(job, r);
    if (!ok && job.watch) return say({ type: "ask", ...r }, clean);
    say({ type: "ask", ...r, alone: true }, clean);
    if (r.guide) job.guides.push([r.guide, r.guide.file || r.target]);
    setImmediate(() => broker.answer(r.id, ok ? "once" : "deny", ok ? "" : NOBODY));
  };

  const hear = (p) => {
    if (p.op === "event" && own(p.event.agentId)) event(p.event);
    if (p.op === "delta" && own(p.agentId) && job.lines) flow(agents.get(p.agentId).events.find((e) => e.n === p.n), p.text);
    if (p.op === "request" && own(p.request.agentId)) ask(p.request);
    if (p.op === "answered" && job.asks.has(p.id)) {
      const r = job.asks.get(p.id);
      job.asks.delete(p.id);
      if (p.choice === "deny" && !job.stopped) job.denied++;
      say({ type: "answer", id: p.id, choice: p.choice, why: p.why || "", ...(p.command && { command: p.command }) });
      if (r.guide && p.choice === "off") job.guides = job.guides.filter(([, f]) => f !== (r.guide.file || r.target));
    }
    if (p.op === "agent" && p.agent.project === project) say({ type: "status", agent: p.agent.name, status: p.agent.status, ...(p.agent.until && { until: p.agent.until }) });
    if (p.op === "goal" && p.goal.agentId === job.id) say({ type: "status", agent: name(job.id), status: p.goal.state === "check" ? "checking" : testing.slice(2).includes(p.goal.state) ? "testing" : agents.get(job.id).status });
    job.look();
  };
  bus.on("out", hear);
  return () => bus.off("out", hear);
}

// end
const crew = (job) => agents.all().filter((a) => a.project === job.project).map((a) => agents.get(a.id));
const test = (job) => goal.all().find((g) => g.agentId === job.id && g.id !== job.was);

function over(job) {
  const all = crew(job);
  if (!all.length) return true;
  const g = test(job);
  if (g && testing.includes(g.state) && !job.stopped) return false;
  if (!job.watch && all.some((r) => r.status === "limit")) return all.every((r) => !r.running);
  return all.every((r) => !r.running && !r.inbox.length && !["working", "waiting", "limit", "paused"].includes(r.status));
}

function bill(job) {
  const runs = crew(job).flatMap((r) => r.spend.runs.filter((x) => x.at >= job.at).map((x) => ({ ...x, key: store.getKey(r.data.keyId) })));
  const sum = (k) => runs.reduce((n, x) => n + (x[k] || 0), 0);
  const cost = sum("cost");
  const key = store.getKey(crew(job)[0]?.data.keyId);
  const pay = cost || runs.some((x) => x.priced === false) ? "paid" : planned(key?.provider) ? "plan" : key?.free || free(key?.provider) ? "free" : "paid";
  return { dollars: cost, known: runs.every((x) => x.priced !== false), pay, input: sum("input"), output: sum("output") };
}

function result(job) {
  const r = agents.get(job.id);
  const g = test(job);
  const all = crew(job);
  const stuck = all.find((x) => x.status === "budget" || x.status === "limit" || x.status === "error");
  const last = r?.events.findLast((e) => ["msg", "error", "tool", "note", "goal"].includes(e.type));
  const cut = /^Paused after \d+ steps/.exec(last?.text)?.[0];
  const trouble = { budget: "It ran out of budget.", limit: job.bad, error: job.bad }[stuck?.status] || (last?.type === "error" && job.bad);
  const why = job.stopped ? "It was stopped." : last?.cut ? last.text : !r ? "The agent was removed." : trouble || (cut ? `${cut}. Run mun run -c "go on" to keep it going.` : "");
  const state = job.stopped ? "stopped" : why ? "failed" : g && g.state !== "pass" ? (g.ok ? "check failed" : "test failed") : "done";
  const files = all.flatMap((x) => undo.since(x.data.id, job.at).map((f) => ({ ...f, ...(x !== r && { agent: x.data.name }) }))).filter((f) => !junkIn(f.path));
  const { git } = r?.data || {};
  return {
    type: "end",
    state,
    why: why || (/^(test|check) failed$/.test(state) ? g.why : ""),
    said: job.said || "",
    files,
    test: g?.command ? { command: g.command, passed: g.ok || g.state === "pass", tries: g.try, why: g.ok ? "" : g.why, edits: goal.edits(g) } : null,
    check: g?.checker ? { model: g.checker, passed: g.state === "pass", rounds: g.round, problems: g.problems } : null,
    hint: r && !g?.command ? goal.hint(job.id) : "",
    spent: bill(job),
    denied: job.denied,
    ms: Date.now() - job.at,
    ...(git && { git: { repo: git.repo, base: git.base, branch: git.branch, folder: r.data.folder } }),
  };
}

export function stop(id) {
  const job = live.get(id);
  if (!job) return {};
  job.stopped = true;
  for (const r of crew(job)) agents.stop(r.data.id);
  job.look();
  return {};
}

// job
const listOf = (x) => (Array.isArray(x) ? x.map(String) : []);

async function begin(job, b, from) {
  const text = String(b.job || "").trim();
  if (!text) throw new Error("Write the job first.");
  const budget = Number(b.budget) || 0;
  if (job.test) goal.read(job.test, b.tries);
  const link = b.link && /^\S+$/.test(text) && !!issue.pick(text);
  if (b.branch && !link) throw new Error("--branch names the branch for an issue, so it needs an issue link.");
  const old = link ? null : b.go ? lately(from) : mine(from).find((a) => alike(a.folder, from));
  if (b.go && !old) throw new Error("There's no earlier job in this folder to go on with.");
  if (old && active(old.project)) throw new Error(`${old.name} is still working on another job in this folder.`);
  job.project = old?.project;
  if (old) for (const a of agents.all()) if (a.project === old.project && a.status !== "idle") agents.stop(a.id);
  const seen = link && (await issue.look(text));
  if (seen?.signin) throw new Error(`${seen.why} ${seen.service ? "Open mun, press Fix an Issue and paste the link there to sign in." : "Sign in with gh auth login, or add a token in the app."}`);
  const { keyId, model } = await pick(b, old || mine(from).at(-1));
  const check = b.check ? checker({ ...(await pick({ model: b.check })), rounds: b.rounds }) : null;
  job.project ||= group(seen ? `${seen.repo} ${seen.called.replace(/^Issue /, "")}` : path.basename(from));
  job.fresh = !old;
  const p = store.getProject(job.project);
  if (budget) {
    job.cap = p.cap || 0;
    store.setProject(p.id, { cap: agents.projectSpent(p.id) + budget, before: job.cap });
  }
  const make = () => agents.create({ keyId, model, name: "Ada", role: ROLE, folder: from, project: p.id });
  if (!seen) {
    const a = old ? agents.edit(old.id, { keyId, model }) : make();
    job.id = a.id;
    if (!b.go) agents.fresh(a.id);
  }
  job.close = feed(job, job.out);
  const start = (a, more) => {
    job.id = a.id;
    Object.assign(agents.get(a.id), { alone: !job.watch, check });
    job.was = goal.all().find((g) => g.agentId === a.id && g.at < job.at)?.id;
    store.updateAgent(a.id, { term: { from, at: job.at } });
    if (b.path) paths.set(a.id, String(b.path));
    job.out(wash({ type: "start", id: job.key, agent: a.name, folder: a.folder, model, key: store.getKey(keyId).label, project: p.name, ...more }, clean));
  };
  if (seen) {
    const folder = inRepo(from) || seen.folder || from;
    const a = await issue.start({ id: seen.id, folder, keyId, model, old: b.old === true, branch: b.branch, project: p.id, command: job.test, tries: b.tries, ready: (a) => start(a, { issue: { number: seen.number, called: seen.called, title: seen.title, by: seen.by, closed: seen.closed } }) });
    if (a.old) throw new Error(`Your ${a.base} is older than the one on ${a.on || "GitHub"}. Run git pull first, or add --old to start from what you have.`);
    return tight(job, keyId, model);
  }
  start(agents.get(job.id).data, {});
  await tight(job, keyId, model);
  if (job.test) await goal.start(job.id, { text, command: job.test, tries: b.tries, typed: true });
  else agents.post({ from: "user", to: agents.get(job.id).data.name, text, typed: true, project: p.id });
}

async function tight(job, keyId, model) {
  const key = store.getKey(keyId);
  await Promise.race([left.now(key), new Promise((done) => setTimeout(done, 5000).unref())]);
  const text = warning(left.of(keyId), { model, who: key.app ? key.label : names[key.provider], goal: !!job.test });
  if (text) job.out({ type: "note", agent: agents.get(job.id).data.name, text });
}

const active = (project) => [...live.values()].some((j) => j.project === project) || agents.all().some((a) => a.project === project && (goal.checking(a.id) || ["working", "waiting", ...(quiet ? [] : ["limit", "paused"])].includes(a.status)));

function inRepo(from) {
  for (let at = from; path.dirname(at) !== at; at = path.dirname(at)) if (fs.existsSync(path.join(at, ".git"))) return at;
  return "";
}

export async function serve(res, b) {
  const write = (x) => res.write(`${JSON.stringify(x)}\n`);
  const job = { key: store.newId(), at: Date.now(), watch: b.watch === true, lines: b.lines === true, allow: listOf(b.allow), commands: listOf(b.commands), test: String(b.test || "").trim(), tools: new Set(), asks: new Map(), guides: [], denied: 0, out: write, look: () => {} };
  live.set(job.key, job);
  if (job.watch) catchup.here();
  res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
  const beat = setInterval(() => write({ type: "beat" }), 15000);
  res.on("error", () => {});
  res.on("close", () => live.has(job.key) && quiet && stop(job.key));
  try {
    const done = new Promise((go) => (job.look = () => setImmediate(() => job.going && over(job) && go())));
    await begin(job, b, spot(b.folder));
    job.going = true;
    if (job.stopped) stop(job.key);
    job.look();
    await done;
    write(wash(result(job), (s) => veil(clean(s))));
  } catch (err) {
    write({ type: "end", state: "refused", why: clean(err.message) });
    if (job.fresh && job.project && !crew(job).length) agents.dropProject(job.project);
  } finally {
    clearInterval(beat);
    job.close?.();
    for (const r of job.id ? crew(job) : []) {
      Object.assign(r, { alone: false, check: null });
      if (["limit", "waiting", "budget"].includes(r.status)) agents.stop(r.data.id);
    }
    for (const [g, file] of job.guides) g.skill ? skills.forget(g.at, g.paths, g.skill === "file" ? "" : g.skill) : guide.forget(g.at, file);
    if (agents.get(job.id)?.data.term) store.updateAgent(job.id, { term: { ...agents.get(job.id).data.term, end: Date.now() } });
    if (job.cap !== undefined && store.getProject(job.project)?.before !== undefined) uncap(job.project, job.cap);
    live.delete(job.key);
    res.end();
  }
}

// undo
export async function undoLast(folder) {
  const a = lately(spot(folder));
  if (!a) throw new Error("mun hasn't run a job in this folder yet.");
  if (active(a.project)) throw new Error(`${a.name} is still working. Wait until it's done, or stop it first.`);
  const { at, end = Infinity } = a.term;
  for (const r of crew(a)) await undo.late(r.data);
  const all = crew(a).flatMap((r) => undo.list(r.data.id).toReversed().filter((c) => c.at >= at && !c.undone && c.tool !== "back").map((c) => ({ ...c, by: r.data.id })));
  const todo = all.filter((c) => c.at <= end).sort((x, y) => y.at - x.at);
  if (!todo.length) throw new Error("There's nothing to undo from the last job here.");
  const paths = new Set(todo.flatMap((c) => c.files.map((f) => f.path)));
  const again = all.filter((c) => c.at > end).flatMap((c) => c.files).find((f) => paths.has(f.path));
  if (again) throw new Error(`${again.show} changed again after that job. Undo that in the app first.`);
  const ids = [...new Set(todo.map((c) => c.by))];
  const files = ids.flatMap((id) => undo.since(id, at, end).map((f) => f.path));
  const skipped = [];
  let done = 0;
  try {
    for (const c of todo) {
      skipped.push(...undo.undo(c.by, c.id).skipped);
      done++;
    }
    return { files: files.filter((f) => !skipped.includes(f)), skipped };
  } catch (err) {
    throw undo.partly(done, err);
  } finally {
    await git.undone(todo.flatMap((c) => c.files));
  }
}
