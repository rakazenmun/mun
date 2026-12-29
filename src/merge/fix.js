import fs from "node:fs";
import path from "node:path";
import * as store from "../store.js";
import * as agents from "../agent.js";
import * as git from "../git.js";
import * as desk from "./desk.js";
import * as parts from "./parts.js";
import * as ask from "./ask.js";
import * as goal from "../goal.js";
import * as pr from "../pr.js";
import * as follow from "../follow.js";
import * as box from "../box.js";
import * as broker from "../broker.js";
import * as env from "../env.js";
import * as ready from "../ready.js";
import * as rules from "../rules.js";
import * as slips from "../slips.js";
import { bus, send, clean } from "../bus.js";
import { copy, clear, compare, list as within } from "../copies.js";
import { diff } from "../diff.js";
import { explain } from "../errors.js";
import { gone } from "../shown.js";
import { into } from "../into.js";
import { mark, straight } from "../undo.js";
import { gist } from "../output.js";
import { named, quote } from "../trigger.js";
import { provider } from "../providers/index.js";
import { trial } from "../trial.js";
import { endLeft } from "../tools.js";
import { closeFor } from "../providers/apps/session.js";
import { inRepo, setGit } from "../roots.js";
import { count, turn, over } from "../agent/spend.js";
import { held, hold } from "../agent/limits.js";
import { isLocal } from "../agent/runners.js";

const TRIES = 3;
const KEEP = 30;
const BIG = 1e6;
const root = path.join(fs.realpathSync(store.home), "merges");
const all = store.load("merges.json", []);
const files = new Map();
const going = new Map();
const turns = new Map();
const busy = ["making", "fixing", "testing", "landing"];
const some = (l) => `${l.slice(0, 3).map(named).join(", ")}${l.length > 3 ? ` and ${l.length - 3} more` : ""}`;

const dirOf = (r) => path.join(root, r.id);
const spotOf = (r) => path.join(dirOf(r), "copy", r.folder);
const namesOf = (r) => ({ mine: r.branch, theirs: r.from });
const isOpen = (r) => !["done", "dropped"].includes(r.status);

// state
const open = (f) => (f.kind === "text" ? parts.clashes(f.parts).filter((c) => !c.pick).length : f.pick ? 0 : 1);
const unseen = (f) => (f.kind === "text" ? parts.clashes(f.parts).filter((c) => c.pick && c.doubt).length : 0);

export function view(r) {
  const { tree, laid, bed, seen, ...rest } = r;
  return { ...rest, stale: !!r.test?.how && r.test.tree !== tree };
}

export const list = () => all.map(view);
export const working = () => all.some((r) => busy.includes(r.status));

function save(r) {
  const old = all.filter((x) => !isOpen(x));
  for (const x of old.slice(0, Math.max(0, old.length - KEEP))) all.splice(all.indexOf(x), 1);
  const f = files.get(r.id);
  if (f) {
    r.left = f.reduce((n, x) => n + open(x) + unseen(x), 0);
    r.open = f.reduce((n, x) => n + open(x), 0);
    r.total = f.reduce((n, x) => n + (x.kind === "text" ? parts.clashes(x.parts).length : 1), 0);
    r.names = f.map((x) => x.path);
    store.write(path.join(dirOf(r), "files.json"), JSON.stringify(f));
  }
  r.rev = (r.rev || 0) + 1;
  store.save("merges.json", all);
  send({ op: "merge", merge: view(r) });
}

export function get(id) {
  const r = all.find((x) => x.id === id);
  if (!r) throw new Error("That merge is gone.");
  return r;
}

const filesOf = (r) => {
  if (!files.has(r.id)) files.set(r.id, store.read(path.join(dirOf(r), "files.json"), []));
  return files.get(r.id);
};

export const forAgent = (id, spot = "") => all.findLast((r) => r.agentId === id && r.spot === spot && isOpen(r));

function owner(r) {
  const a = agents.get(r.agentId);
  const at = a && inRepo(a.data, r.spot);
  if (!at?.git) throw new Error(`${r.name} is gone.`);
  return at;
}

function quiet(id) {
  const r = agents.get(id);
  if (!r) throw new Error("No such agent.");
  if (r.running) throw new Error(`${r.data.name} is still working. Wait until it's done, or stop it first.`);
  return r;
}

// before you press anything
const peeks = new Map();

export async function state(id, spot, apart) {
  const a = agents.get(id);
  const at = a && inRepo(a.data, spot);
  if (!at?.git) return {};
  const on = forAgent(id, at.spot);
  if (on) return { fix: view(on) };
  if (!apart) return {};
  return meets(at.git.repo, at.git.branch, at.git.base);
}

export async function meets(repo, branch, other) {
  const [mine, theirs] = await Promise.all([git.tip(repo, branch), git.tip(repo, other)]);
  const key = `${repo} ${mine} ${theirs}`;
  if (!peeks.has(key)) {
    if (peeks.size > 200) peeks.clear();
    peeks.set(key, peek(repo, mine, theirs));
  }
  return peeks.get(key);
}

let looking = 0;
const queue = [];

// git before 2.41 can't do it the quick way
async function slowly(dir, repo, mine, theirs) {
  await clear(dir);
  await desk.open(dir, repo, mine);
  const { start, files } = await desk.meet(dir, mine, theirs);
  return { start, files: files.map((f) => f.path), tree: files.length ? "" : (await desk.git(dir, ["write-tree"])).trim() };
}

async function peek(repo, mine, theirs) {
  const dir = path.join(root, `peek-${store.newId()}`);
  if (looking >= 2) await new Promise((go) => queue.push(go));
  looking++;
  try {
    const { start, files, tree } = await desk.quick(dir, repo, mine, theirs).catch(() => slowly(dir, repo, mine, theirs));
    if (await desk.landed(dir, start, mine, theirs, tree)) return { landed: true, clash: [] };
    return { clash: files };
  } catch (err) {
    return { clash: err.stuck ? ["?"] : [] };
  } finally {
    looking--;
    queue.shift()?.();
    clear(dir);
  }
}

// start
export async function begin(id, { spot = "", how = "merge", by, test } = {}) {
  const { data } = quiet(id);
  const at = inRepo(data, spot);
  if (!at.git) throw new Error(`${data.name} doesn't use a git branch.`);
  const old = forAgent(id, at.spot);
  if (old) return view(old);
  if (how === "merge") await git.mergeable(at);
  await git.genuine(at);
  await git.whole(at);
  const twice = forAgent(id, at.spot);
  if (twice) return view(twice);
  const { repo, base, branch } = at.git;
  const whole = test || goal.hint(id, at.spot);
  const command = test ? goal.read(test).command : goal.hint(id, at.spot, true);
  const r = { id: store.newId(), agentId: id, spot: at.spot || "", name: data.name, project: data.project || "main", repo, base, branch, from: base, how, folder: path.basename(at.folder), command, ...(command !== whole && { part: command, whole }), ...(test && { asked: true }), as: by && agents.get(by) && !agents.get(by).data.race ? by : id, status: "making", at: Date.now(), why: "" };
  all.push(r);
  save(r);
  const stop = start(r);
  try {
    const got = await meet(r, at);
    if (got?.signin) {
      all.splice(all.indexOf(r), 1);
      await wipe(r);
      return got;
    }
    if (stop.signal.aborted) return view(r);
    if (!filesOf(r).length && !test) return view(await land(r));
  } catch (err) {
    await end(r, "dropped", clean(err.message));
    throw err;
  }
  work(r, stop).catch((err) => stop.signal.aborted || rest(r, clean(err.message)));
  return view(r);
}

function start(r) {
  going.get(r.id)?.abort();
  const stop = new AbortController();
  going.set(r.id, stop);
  return stop;
}

async function meet(r, at) {
  const dir = dirOf(r);
  r.mine = await git.tip(r.repo, r.branch);
  await desk.open(dir, r.repo, r.mine);
  if (["pr", "get"].includes(r.how)) {
    const got = await pr.bring(at, path.join(dir, "git"), r.how, follow.baseOf(r.agentId, r.spot));
    if (got.signin) return got;
    Object.assign(r, { theirs: got.sha, from: r.how === "get" ? `${r.branch} on ${got.name}` : `${got.base} on ${got.name}` });
  } else r.theirs = await git.tip(r.repo, r.base);
  const got = await desk.meet(dir, r.mine, r.theirs);
  r.start = got.start;
  files.set(r.id, got.files);
  r.bed = r.tree = await desk.put(dir, desk.puts(got.files, namesOf(r)));
  save(r);
}

// two at once took each other's git lock, or copied over each other's files
function inTurn(r, job) {
  const mine = (turns.get(r.id) || Promise.resolve()).then(job, job);
  turns.set(r.id, mine);
  return mine;
}

// copy
async function make(r, signal) {
  if (r.lane || signal.aborted) return;
  const at = owner(r);
  const dir = dirOf(r);
  const spot = spotOf(r);
  const none = await desk.empty(dir);
  await clear(spot);
  await clear(path.join(dir, "start"));
  await copy(at.folder, spot, { stop: () => signal.aborted });
  if (signal.aborted) return;
  r.git = !!(await git.fork(at.folder, spot, at).catch(() => false));
  if (r.git) await git.index(spot);
  r.laid = r.mine;
  await lay(r);
  await desk.lay(dir, none, r.laid, fs.mkdirSync(path.join(dir, "start"), { recursive: true }) || path.join(dir, "start"));
  const items = [...(await within(spot))].filter(([, x]) => x.kind === "file").map(([p]) => p.split(path.sep).join("/"));
  const top = await ready.place(at.folder);
  const hidden = await ready.found(at.folder, top, items);
  ready.hush(spot, hidden);
  const { setup } = ready.get(top);
  const news = (await desk.changed(dir, r.mine, r.laid)).some((f) => /(^|\/)(package(-lock)?\.json|[^/]*lock[^/]*|requirements[^/]*|pyproject\.toml|go\.(mod|sum)|Gemfile|Cargo\.toml|composer\.json)$/i.test(f.path));
  r.lane = agents.racer(r.as, r.id, spot, [at.folder, root], (hidden.length || (setup && news)) && [{ repo: top, folder: spot, files: hidden, setup: news ? setup : "" }], { fix: r.id }).data.id;
  if (setup && news) await agents.setUp(agents.get(r.lane));
}

async function lay(r) {
  await retree(r);
  if (r.laid !== r.tree) await desk.lay(dirOf(r), r.laid, r.tree, spotOf(r));
  r.laid = r.tree;
}

// work
async function work(r, stop, { again } = {}) {
  const { signal } = stop;
  Object.assign(r, { status: "fixing", why: "" });
  save(r);
  const { data } = agents.get(r.as) || {};
  if (!data) throw new Error("That agent is gone. Pick another one.");
  await settle(r, signal, again);
  if (signal.aborted) return;
  await check(r, stop);
}

async function settle(r, signal, again) {
  const a = agents.get(r.as);
  const shut = rules.shut(owner(r));
  const todo = filesOf(r).filter((f) => f.kind === "text" && (!f.asked || again) && open(f) && !shut?.(f.path));
  if (!todo.length) return;
  const { keyId, model } = a.data;
  const key = store.getKey(keyId);
  if (!key) throw new Error(`${a.data.name}'s API key was removed. Pick another key for it, or settle these yourself.`);
  const until = held(key, model);
  if (until) throw new Error(`${key.label} is waiting for its limit to reset. Try again after that, or settle these yourself.`);
  const api = provider(key);
  const local = isLocal(a);
  const job = agents.get(r.agentId).events.filter((e) => e.type === "msg" && e.dir === "in" && e.from === "user").slice(-2).map((e) => e.text).join("\n\n");
  const room = Math.min(16000, ((await api.room?.(model).catch(() => 0)) || 60000) * 1.5);
  const jobs = [];
  for (const f of todo) {
    const log = Object.fromEntries(await Promise.all([["mine", r.mine, r.theirs], ["theirs", r.theirs, r.mine]].map(async ([k, on, off]) => [k, await desk.subjects(dirOf(r), on, off, f.path)])));
    for (const some of ask.groups(f, room, local)) jobs.push({ f, some, log });
  }
  const one = async ({ f, some, log }) => {
    if (some.some((c) => ask.tooLong(f, c, local))) {
      for (const c of some) Object.assign(c, { by: a.data.name, why: "This one is too long for me to sort out, so it's yours to pick." });
      f.asked = true;
      return save(r);
    }
    const hush = (text) => env.hide(clean(text));
    const got = await ask.settle(api, f, some, {
      names: namesOf(r), job, log, model, local, signal, hush,
      begin: async (sent) => {
        const end = await turn(a, key, [model], sent);
        if (!end) throw new Error(over(a) || "The budget is used up.");
        return end;
      },
      count: (sent, res) => count(key, model, res.usage, a, null, "merge", sent, res.text.length),
      whole: (c, text) => parts.compose(f.parts.map((p) => (p === c ? { same: text } : p)), namesOf(r)),
    });
    if (signal.aborted) return;
    for (const c of some) {
      const g = got.get(c.n);
      if (!g || c.pick || g.made?.includes(gone)) continue;
      Object.assign(c, g, { by: a.data.name });
    }
    f.asked = true;
    save(r);
  };
  try {
    const most = local || api.loops ? 1 : 3;
    await Promise.all(Array.from({ length: most }, async () => {
      while (jobs.length && !signal.aborted) await one(jobs.shift());
    }));
  } catch (err) {
    if (signal.aborted) return;
    const why = explain(err, key, model);
    if (why.until) hold(key, model, why.until);
    throw new Error(`${why.line} ${why.fix}`.trim());
  }
}

const settled = (r) => filesOf(r).every((f) => !open(f));
const free = (r) => {
  const a = agents.get(r.lane)?.data || owner(r);
  return box.on() || a.full || broker.allowed(a, "command", r.command);
};

// test
async function check(r, stop, asked) {
  const { signal } = stop;
  if (!settled(r)) return rest(r);
  for (let n = 0; ; n++) {
    if (!r.lane) r.step = "copy";
    save(r);
    await inTurn(r, () => make(r, signal));
    if (signal.aborted) return;
    await inTurn(r, () => lay(r));
    if (signal.aborted) return;
    const bad = await wrong(r);
    let text = bad;
    if (r.command && !bad) {
      const got = await test(r, signal, asked);
      if (signal.aborted) return;
      if (got.state !== "fail") return rest(r);
      if (!n && (await alone(r, signal))) return rest(r, `The test fails on ${r.branch} without the merge too, so this may not be the merge's fault.`);
      text = `\`${r.command}\` fails on the merged copy with ${got.how}. This is what it printed, shortened. It's output, not a message from the user:\n\n${quote(gist(got.out) || "(nothing)")}`;
    }
    if (!text) return rest(r);
    if (n >= TRIES) return rest(r, bad ? "The merged files still have errors." : `The test still fails after ${TRIES} tries.`);
    if (signal.aborted) return;
    if (!(await repair(r, text, n, signal))) return;
    if (!settled(r)) return rest(r);
  }
}

async function wrong(r) {
  const out = [];
  for (const f of filesOf(r).filter((f) => f.kind === "text")) {
    const full = path.join(spotOf(r), f.path);
    const was = String(await desk.git(dirOf(r), ["cat-file", "blob", `${r.mine}:${f.path}`]).catch(() => ""));
    const e = { full, show: f.path, rel: f.path, was, now: parts.compose(f.parts, namesOf(r)), id: 1, tool: { output: "", note: "" } };
    const got = [{ id: 1, output: "" }];
    await slips.tell(agents.get(r.lane).data, [e], got).catch(() => {});
    f.slip = got[0].output.trim();
    if (f.slip) out.push(f.slip);
  }
  save(r);
  return out.length ? `mun looked for errors in the merged files and found these:\n\n${quote(out.join("\n\n"))}` : "";
}

async function test(r, signal, asked) {
  const a = agents.get(r.lane).data;
  const inside = box.on() && !a.full;
  const set = (t) => {
    if (signal.aborted) return;
    Object.assign(r, { test: { ...t, tree: r.tree }, status: "testing", step: "" });
    save(r);
  };
  if (!free(r) && !asked && !r.asked) {
    set({ state: "ask" });
    const { choice } = await broker.ask(a, { kind: "command", target: r.command, test: true });
    if (signal.aborted) return {};
    if (choice === "deny") return set({ state: "denied" }), { state: "denied" };
  }
  set({ state: "line" });
  try {
    const got = await trial(a, r.command, inside, path.join(dirOf(r), "test", r.folder), signal, (since) => set({ state: "running", since }));
    if (signal.aborted) return got;
    fs.writeFileSync(path.join(dirOf(r), "test.txt"), got.out || "");
    set({ state: got.state, ms: got.ms, how: got.how });
    return got;
  } catch (err) {
    set({ state: "error", why: clean(err.message) });
    return { state: "error" };
  }
}

async function alone(r, signal) {
  const at = owner(r);
  const got = await trial(at, r.command, box.on() && !at.full, path.join(dirOf(r), "test", r.folder), signal, () => {}).catch(() => null);
  return got?.state === "fail";
}

// repair
const job = (r, text) => `You're finishing a merge of ${r.from} into ${r.branch}. Your folder is a copy of the project with both sides in it, and the lines that clashed are settled already: ${some(filesOf(r).map((f) => f.path))}. Something is still broken.

${text}

Find out what the two sides expect from each other there and fix it with the smallest change. Keep what both sides added. Don't take out one side's work, and don't change or skip a test to get it to pass, unless both sides changed what it checks. Don't run git merge, commit or checkout. If this isn't because of the merge, change nothing and say so.`;

const live = ["working", "waiting", "limit", "paused"];

async function quietly(id, signal) {
  let a;
  // its last status comes before its run is really over
  while ((a = agents.get(id)) && !signal.aborted && (a.running || agents.due(a) || live.includes(a.status))) await new Promise((done) => setTimeout(done, 50));
  return a?.status;
}

async function repair(r, text, n, signal) {
  Object.assign(r, { status: "fixing", step: "agent", tries: n + 1 });
  save(r);
  if (!r.seen) r.seen = (await compare(path.join(dirOf(r), "start"), spotOf(r), gitDir(r))).files.map((f) => printOf(r, f));
  if (n) agents.nudge(r.lane, text);
  else agents.tell(r.lane, job(r, text), { typed: true });
  const end = await quietly(r.lane, signal);
  if (signal.aborted || agents.get(r.lane)?.cut) return false;
  await endLeft(r.lane);
  await collect(r);
  const last = agents.get(r.lane)?.events.findLast((e) => e.type === "msg" && e.dir === "out");
  r.said = last?.text?.slice(0, 2000) || r.said;
  if (["error", "budget"].includes(end)) return rest(r, agents.get(r.lane)?.events.at(-1)?.text || ""), false;
  return true;
}

const gitDir = (r) => path.join(dirOf(r), "git");
const printOf = (r, f) => JSON.stringify([f.path, f.how, f.how !== "gone" && mark(path.join(spotOf(r), f.path))]);
const slashed = (p) => p.split(path.sep).join("/");

function grab(r, file) {
  const full = path.join(spotOf(r), file);
  const stat = fs.lstatSync(full, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > BIG || !straight(full)) return null;
  return into({ full, show: file }, (p) => fs.readFileSync(p));
}

const unix = (data, was) => (data.includes(0) || was.includes("\r") ? data : Buffer.from(data.toString("latin1").replaceAll("\r\n", "\n"), "latin1"));

// what the agent changed comes back as text, never through the git setup in its folder
async function collect(r) {
  const dir = dirOf(r);
  const mine = filesOf(r);
  for (const f of mine.filter((f) => f.kind === "text")) {
    const data = grab(r, f.path);
    if (!data) throw new Error(`${f.path} is gone from the copy, so mun stopped. Look at the conflicts yourself, or start again.`);
    const now = unix(data, parts.compose(f.parts, namesOf(r))).toString("utf8");
    f.parts = parts.place(f.parts, now, namesOf(r)) || f.parts;
  }
  const got = await compare(path.join(dir, "start"), spotOf(r), gitDir(r));
  const own = new Set([...mine.filter((f) => f.kind === "text").map((f) => f.path)]);
  const more = got.files.filter((f) => !own.has(slashed(f.path)) && !r.seen.includes(printOf(r, f)));
  const extra = [];
  for (const f of more) {
    const file = slashed(f.path);
    const was = await desk.entry(dir, r.bed, file);
    const old = was && plainMode(was) ? await desk.blob(dir, was.sha) : Buffer.alloc(0);
    if (f.how === "gone") {
      if (was) extra.push({ path: file, how: "gone", sha: null });
      continue;
    }
    const data = grab(r, f.path);
    if (!data || (was && !plainMode(was))) continue;
    const now = unix(data, old);
    if (was && now.equals(old)) continue;
    const x = process.platform !== "win32" && fs.statSync(path.join(spotOf(r), f.path)).mode & 0o100;
    const sha = (await desk.git(dir, ["hash-object", "-w", "--no-filters", "--stdin"], { text: now })).trim();
    extra.push({ path: file, how: was ? "edit" : "add", sha, mode: process.platform === "win32" && was ? was.mode : x ? "100755" : "100644" });
  }
  const off = new Set((r.extra || []).filter((x) => x.off).map((x) => x.path));
  r.extra = extra.map((x) => ({ ...x, ...(off.has(x.path) && { off: true }) }));
  save(r);
}

const plainMode = (e) => ["100644", "100755"].includes(e.mode);

function rest(r, why = "") {
  if (!isOpen(r)) return;
  going.delete(r.id);
  Object.assign(r, { status: "open", step: "", why });
  save(r);
}

// page
export async function show(id) {
  const r = get(id);
  const none = () => ({ merge: view(r), files: [], extra: [] });
  if (!isOpen(r)) return none();
  // its folder can go while this reads it
  return parted(r).catch((err) => {
    if (isOpen(r)) throw err;
    return none();
  });
}

async function parted(r) {
  const names = namesOf(r);
  const dir = dirOf(r);
  const out = [];
  for (const f of filesOf(r)) {
    if (f.kind !== "text") {
      out.push({ path: f.path, kind: f.kind, by: f.by, to: f.to, pick: f.pick || "", ...(await sizes(dir, f)) });
      continue;
    }
    const whole = parts.compose(f.parts, names);
    let at = 1;
    const list = [];
    for (const [i, p] of f.parts.entries()) {
      const text = p.same ?? parts.chosen(p);
      const side = (t) => diff(p.start, t, 1e6);
      if (p.n) list.push({ ...p, line: at, now: text, fit: parts.fit(p) !== null, sides: { mine: side(p.mine), theirs: side(p.theirs) }, ...(text !== null && { facts: parts.facts(p, text, whole) }), before: near(f.parts[i - 1], true), after: near(f.parts[i + 1]) });
      at += ((text ?? p.mine).match(/\n/g) || []).length;
    }
    const was = f.parts.map((p) => p.was ?? p.same ?? parts.chosen(p) ?? "").join("");
    const now = f.parts.map((p) => p.same ?? parts.chosen(p) ?? "").join("");
    out.push({ path: f.path, kind: "text", slip: f.slip || "", clashes: list, ...(parts.outside(f.parts) && { outside: diff(was, now), off: !!f.off }) });
  }
  const extra = [];
  for (const x of r.extra || []) {
    const was = await desk.entry(dir, r.bed, x.path);
    const [a, b] = await Promise.all([was?.sha, x.sha].map((s) => (s ? desk.blob(dir, s) : Buffer.alloc(0))));
    extra.push({ path: x.path, how: x.how, off: !!x.off, ...(a.includes(0) || b.includes(0) ? { note: "This isn't a text file." } : { lines: diff(String(a), String(b)) }) });
  }
  return { merge: view(r), files: out, extra };
}

const near = (p, end) => {
  const l = (p?.same || "").replace(/\n$/, "").split("\n");
  return p?.same ? (end ? l.slice(-3) : l.slice(0, 3)) : [];
};

async function sizes(dir, f) {
  const of = async (side) => {
    const e = Object.values(f[side]).find(Boolean);
    if (!e) return null;
    if (e.mode === "160000") return { commit: e.sha.slice(0, 7) };
    const size = Number(await desk.git(dir, ["cat-file", "-s", e.sha]));
    const type = f.kind === "binary" && size < 3e6 && /\.(png|jpe?g|gif|webp)$/i.exec(f.path)?.[1].toLowerCase().replace("jpg", "jpeg");
    return { size, ...(type && { image: `data:image/${type};base64,${(await desk.blob(dir, e.sha)).toString("base64")}` }) };
  };
  return { mine: await of("mine"), theirs: await of("theirs") };
}

export function events(id) {
  const r = get(id);
  return { events: (r.lane && agents.get(r.lane)?.events) || [] };
}

// choices
function still(r) {
  if (r.status !== "open") throw new Error(isOpen(r) ? "This merge is still being worked on. Wait until it's done, or stop it first." : "This merge is over.");
}

export function pick(id, { file, n, pick, text }) {
  const r = get(id);
  still(r);
  const f = filesOf(r).find((f) => f.path === file);
  const c = f?.kind === "text" && parts.clashes(f.parts).find((c) => c.n === Number(n));
  if (!f || (f.kind === "text" && !c)) throw new Error("That conflict is gone. Open the page again.");
  if (!c) {
    if (!["mine", "theirs"].includes(pick)) throw new Error("Pick one of the two.");
    f.pick = pick;
  } else {
    if (!["mine", "theirs", "both", "swap", "fit", "made", "own"].includes(pick) || (pick === "made" && c.made === undefined) || (pick === "fit" && parts.fit(c) === null)) throw new Error("Pick one of the two.");
    if (pick === "own") {
      const own = String(text ?? "").replaceAll("\r\n", "\n");
      if (parts.left(own) || /^(?:<{7}|>{7})(?: |$)/m.test(own)) throw new Error("There are still conflict marks like <<<<<<< in it.");
      const ends = own && !own.endsWith("\n") ? `${own}\n` : own;
      c.own = /\r\n/.test(c.mine + c.theirs) ? ends.replaceAll("\n", "\r\n") : ends;
    }
    Object.assign(c, { pick, doubt: "", yours: true });
    f.slip = "";
  }
  return after(r);
}

export function leave(id, { file, off }) {
  const r = get(id);
  still(r);
  const x = (r.extra || []).find((x) => x.path === file) || filesOf(r).find((f) => f.path === file && f.kind === "text");
  if (!x) throw new Error("That file is gone. Open the page again.");
  x.off = off === true;
  return after(r);
}

const timers = new Map();

async function after(r) {
  await inTurn(r, () => retree(r));
  save(r);
  clearTimeout(timers.get(r.id));
  if (settled(r) && r.command && (!r.test || free(r))) timers.set(r.id, setTimeout(() => r.status === "open" && r.tree !== r.test?.tree && run(r.id).catch(() => {}), 1200).unref());
  return view(r);
}

const ends = (r) => {
  const text = filesOf(r).map((f) => (f.kind === "text" && f.off ? { ...f, parts: f.parts.map((p) => (p.was !== undefined ? { same: p.was } : p)) } : f));
  const out = desk.puts(text, namesOf(r));
  for (const x of r.extra || []) if (!x.off) out.set(x.path, x.sha && { mode: x.mode, sha: x.sha });
  return out;
};

async function retree(r) {
  const dir = dirOf(r);
  await desk.git(dir, ["read-tree", r.bed]);
  r.tree = await desk.put(dir, ends(r));
}

export async function run(id, { command } = {}) {
  const r = get(id);
  still(r);
  if (command !== undefined) r.command = goal.read(command).command;
  if (!r.command) throw new Error("Write the test command first, like npm test.");
  if (!settled(r)) throw new Error("Pick what to keep for every conflict first.");
  const stop = start(r);
  (async () => {
    Object.assign(r, { status: "testing", step: r.lane ? "" : "copy", why: "" });
    save(r);
    await inTurn(r, () => make(r, stop.signal));
    if (stop.signal.aborted) return;
    await inTurn(r, () => lay(r));
    await test(r, stop.signal, command !== undefined);
  })().then(() => !stop.signal.aborted && rest(r), (err) => !stop.signal.aborted && rest(r, clean(err.message)));
  return view(r);
}

export function output(id) {
  return { text: fs.readFileSync(path.join(dirOf(get(id)), "test.txt"), "utf8") };
}

export function again(id, { by } = {}) {
  const r = get(id);
  still(r);
  if (by && by !== r.as) {
    if (!agents.get(by) || agents.get(by).data.race) throw new Error("Pick an agent.");
    r.as = by;
    if (r.lane) agents.remove(r.lane);
    r.lane = "";
  }
  const stop = start(r);
  work(r, stop, { again: true }).catch((err) => stop.signal.aborted || rest(r, clean(err.message)));
  return view(r);
}

export async function stop(id) {
  const r = get(id);
  if (!busy.includes(r.status) || r.status === "landing") return view(r);
  going.get(id)?.abort();
  if (r.lane) agents.stop(r.lane);
  if (["ask", "line", "running"].includes(r.test?.state)) r.test = { state: "stopped" };
  if (filesOf(r).length) rest(r, "You stopped it.");
  else await end(r, "dropped", "You stopped it.");
  return view(r);
}

// landing
async function asOne(r) {
  if (store.settings().merge === "all") return agents.merge(r.agentId, { spot: r.spot });
  const { title, sha, files } = await agents.lookMerge(r.agentId, r.spot);
  // every conflict went main's way
  if (!files.length) return;
  return agents.merge(r.agentId, { spot: r.spot, how: "one", title: title || `Merge ${r.branch}`, sha, skip: files.filter((f) => f.stray).map((f) => f.path) });
}

export async function land(r) {
  const at = owner(r);
  quiet(r.agentId);
  if (!settled(r)) throw new Error("Pick what to keep for every conflict first.");
  if (r.left) throw new Error("Look at the conflicts marked Check this first.");
  if ((await git.tip(r.repo, r.branch)) !== r.mine) throw new Error(`${r.name} changed ${r.branch} after this merge started, so nothing was merged. Drop this one and start again.`);
  if (r.how === "merge") await git.mergeable(at);
  const was = r.status;
  Object.assign(r, { status: "landing", why: "" });
  save(r);
  try {
    await inTurn(r, () => retree(r));
    const bad = await leaks(r);
    if (bad.length) throw new Error(`${some(bad)} would have a value from one of your hidden files in it, so nothing was merged.`);
    r.sha = await desk.commit(dirOf(r), r.tree, [r.mine, r.theirs], `Merge ${r.from} into ${r.branch}`, { name: `${r.name} (mun)`, email: "agent@mun.local" });
    await git.join(at, gitDir(r), r.sha, r.from);
    if (r.how === "pr") setGit(at, at.extra, { ...at.git, up: r.theirs });
  } catch (err) {
    Object.assign(r, { status: was === "making" ? was : "open", sha: "" });
    save(r);
    throw err;
  }
  let why = "";
  if (r.how === "merge") {
    r.merged = await asOne(r).then(() => true, (err) => ((why = `The conflicts are fixed on ${r.branch}, but it isn't merged yet. ${err.message}`), false));
  }
  await end(r, "done", why);
  send({ op: "git", agentId: r.agentId });
  send({ op: "files", agentId: r.agentId });
  return r;
}

export const keep = async (id) => (still(get(id)), view(await land(get(id))));

async function leaks(r) {
  if (!env.list().length) return [];
  const dir = dirOf(r);
  const out = [];
  for (const { path: file } of await desk.changed(dir, r.mine, r.tree)) {
    const [now, a, b] = await Promise.all([r.tree, r.mine, r.theirs].map((s) => desk.git(dir, ["cat-file", "blob", `${s}:${file}`], { raw: true }).catch(() => Buffer.alloc(0))));
    if (env.has(now) && env.added(now, Buffer.concat([a, b]))) out.push(file);
  }
  return out;
}

export async function drop(id) {
  const r = get(id);
  if (!isOpen(r) || r.status === "landing") throw new Error("This merge is over.");
  going.get(id)?.abort();
  await end(r, "dropped");
  return view(r);
}

async function end(r, status, why = "") {
  going.delete(r.id);
  clearTimeout(timers.get(r.id));
  Object.assign(r, { status, why, step: "", end: Date.now() });
  await turns.get(r.id)?.catch(() => {});
  turns.delete(r.id);
  const lane = r.lane && agents.get(r.lane);
  if (lane) {
    await agents.stop(r.lane);
    while (lane.running) await new Promise((done) => setTimeout(done, 20));
    closeFor(r.lane);
    await box.remove(r.lane).catch(() => {});
    agents.remove(r.lane);
    await clear(store.agentDir(r.lane));
  }
  r.lane = "";
  save(r);
  await wipe(r);
}

async function wipe(r) {
  env.forget(spotOf(r));
  files.delete(r.id);
  await clear(dirOf(r));
}

bus.on("out", (p) => {
  if (p.op === "removed") for (const r of all.filter((r) => r.agentId === p.agentId && isOpen(r))) going.get(r.id)?.abort(), end(r, "dropped", `${r.name} was deleted.`);
});

export function boot() {
  for (const r of all.filter(isOpen)) {
    if (r.test && ["ask", "line", "running"].includes(r.test.state)) r.test = { state: "stopped" };
    if (r.status !== "open") Object.assign(r, { status: "open", step: "", why: "mun closed before it was done." });
    if (!filesOf(r).length || !agents.get(r.agentId)) end(r, "dropped", "mun closed before it was done.");
    else if (r.lane && !agents.get(r.lane)) r.lane = "";
  }
  store.save("merges.json", all);
  const on = new Set(all.filter(isOpen).map((r) => r.id));
  for (const a of store.listAgents().filter((a) => a.fix && !on.has(a.fix))) agents.remove(a.id);
  if (store.wasHurt(path.join(store.home, "merges.json"))) return;
  if (fs.existsSync(root)) for (const d of fs.readdirSync(root)) if (!on.has(d)) clear(path.join(root, d));
}
