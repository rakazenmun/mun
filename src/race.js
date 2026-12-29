import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import os from "node:os";
import * as store from "./store.js";
import * as agents from "./agent.js";
import * as git from "./git.js";
import * as undo from "./undo.js";
import * as box from "./box.js";
import * as broker from "./broker.js";
import * as comments from "./comments.js";
import * as ready from "./ready.js";
import { list, copy, clear, compare, same, MANY } from "./copies.js";
import { trial } from "./trial.js";
import { scan, comparePacks } from "./checks.js";
import { checking, edits } from "./goal.js";
import { closeFor } from "./providers/apps/session.js";
import { bus, send } from "./bus.js";
import { endLeft } from "./tools.js";
import { roots, eachRepo, rootOf, shown } from "./roots.js";

const MOST = 6;
const HUGE = 5e9;
const SHOW = 300;
const root = path.join(fs.realpathSync(store.home), "races");
const races = store.load("races.json", []);
const live = ["working", "waiting", "paused", "limit"];
const testing = ["ask", "line", "running"];
const timers = new Map();
const tests = new Map();
const lists = new Map();
const gb = (n) => `${(n / 1e9).toFixed(1)} GB`;
const short = (p) => (store.within(os.homedir(), p) ? path.join("~", path.relative(os.homedir(), p)) : p);
const names = (l) => (l.length > 3 ? `${l.slice(0, 3).join(", ")} and ${l.length - 3} more` : l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : l[0]);

export function view(r) {
  const undone = !!r.change && !!undo.list(r.lanes[r.winner].as).find((c) => c.id === r.change)?.undone;
  const lanes = r.lanes.map(({ made, ...l }) => {
    const now = r.status === "open" && agents.get(l.id);
    return { ...l, ...(now && { spent: now.spend.total, now: { status: now.status, line: !!now.line, paused: !!now.paused, until: now.until || 0 } }), folder: spot(r, l) };
  });
  return { ...r, undone, lanes };
}

export const all = () => races.map(view);
export const busy = () => races.some((r) => ["copying", "keeping"].includes(r.status) || (r.status === "open" && r.lanes.some((l) => ["working", "waiting"].includes(agents.get(l.id)?.status) || testing.includes(l.test?.state))));

function save(r) {
  while (races.length > 30) {
    const i = races.findIndex((x) => ["kept", "dropped"].includes(x.status));
    if (i < 0) break;
    races.splice(i, 1);
  }
  store.save("races.json", races);
  if (r) send({ op: "race", race: view(r) });
}

export function get(id) {
  const r = races.find((x) => x.id === id);
  if (!r) throw new Error("That race is gone.");
  return r;
}

const start = (r) => path.join(root, r.id, "start", r.name);
const repo = (r) => (r.git ? path.join(root, r.id, "repo", ".git") : null);
const spot = (r, l) => path.join(root, r.id, l.dir, r.name);
const laneOf = (id) => {
  for (const r of races) {
    const l = r.status === "open" && r.lanes.find((l) => l.id === id);
    if (l) return [r, l];
  }
  return [];
};

function pick(folder) {
  const full = String(folder || "").trim().replace(/^~(?=$|[\\/])/, os.homedir());
  if (!path.isAbsolute(full)) throw new Error("Pick a full folder path, like ~/work or /Users/you/work.");
  if (!fs.statSync(full, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`There's no folder at ${full}.`);
  const dir = fs.realpathSync(full);
  const home = fs.realpathSync(store.home);
  const ours = store.within(home, dir) && !store.listAgents().some((a) => !a.race && roots(a).some((f) => store.sameDir(f.folder, dir)));
  if (ours || store.within(dir, home)) throw new Error("mun keeps its own files in there. Pick another folder.");
  return dir;
}

export function begin({ job, ids, folder, project, test }) {
  const text = String(job || "").trim();
  if (!text) throw new Error("Write the job first.");
  const list = [...new Set(Array.isArray(ids) ? ids : [])].map((id) => agents.get(id));
  if (list.length < 2) throw new Error("Pick at least two agents.");
  if (list.length > MOST) throw new Error(`Pick up to ${MOST} agents.`);
  if (!list.every((a) => a && !a.data.race && store.inProject(a.data, project))) throw new Error("Every agent needs to be in this project.");
  if (races.some((r) => r.project === project && ["copying", "open", "keeping"].includes(r.status))) throw new Error("A race is already open here. Keep one or none of its copies first.");
  const dir = pick(folder);
  const r = {
    id: store.newId(),
    project,
    job: text,
    test: String(test || "").trim(),
    folder: dir,
    name: path.basename(dir) || "folder",
    status: "copying",
    at: Date.now(),
    lanes: list.map((a, i) => ({ id: "", as: a.data.id, name: a.data.name, model: a.data.model, keyId: a.data.keyId, provider: store.getKey(a.data.keyId)?.provider, free: !!store.getKey(a.data.keyId)?.free, full: !!a.data.full, dir: String(i + 1), state: "ready", ms: 0, since: 0, files: [], left: [] })),
  };
  races.push(r);
  save(r);
  prepare(r).catch((err) => {
    if (r.status !== "copying") return;
    end(r, "dropped", err.code === "MANY" ? `That folder has more than ${MANY.toLocaleString("en-US")} files. Pick a smaller one.` : `mun couldn't copy the folder. ${err.message}`);
  }).finally(() => r.status === "dropped" && wipe(r));
  return view(r);
}

async function prepare(r) {
  const off = () => r.status !== "copying";
  const items = await list(r.folder, new Set([".git"]), MANY);
  const size = [...items.values()].reduce((n, x) => n + (x.kind === "file" ? x.size : 0), 0);
  if (size > HUGE) throw new Error(`It's ${gb(size)}, and a race takes up to ${gb(HUGE)}.`);
  const all = size * (r.lanes.length + (r.test ? 2 : 1));
  fs.mkdirSync(root, { recursive: true });
  const disk = fs.statfsSync(root);
  if (all > disk.bavail * disk.bsize * 0.9) throw new Error(`The copies need ${gb(all)} and this disk has ${gb(disk.bavail * disk.bsize)} free.`);
  await copy(r.folder, start(r), { items: new Map([...items].filter(([p]) => !p.split(path.sep).includes("node_modules"))), stop: off });
  const deps = new Map([...items].filter(([p]) => p.split(path.sep).includes("node_modules")));
  const owner = ownerOf(r);
  r.git = !!(await git.fork(r.folder, path.join(root, r.id, "repo"), owner));
  const top = await ready.place(r.folder);
  const command = ready.get(top).setup;
  const files = await ready.found(r.folder, top, [...items].filter(([, x]) => x.kind === "file").map(([p]) => p.split(path.sep).join("/")));
  ready.hush(r.folder, files);
  for (const l of r.lanes) {
    if (off()) return;
    await copy(start(r), spot(r, l), { stop: off });
    await copy(r.folder, spot(r, l), { items: deps, stop: off });
    if (!r.git) continue;
    await copy(repo(r), path.join(spot(r, l), ".git"), { stop: off });
    await git.index(spot(r, l));
  }
  if (off()) return;
  const hide = [r.folder, root];
  for (const l of r.lanes) {
    if (!agents.get(l.as)) Object.assign(l, { state: "error", why: `${l.name} was deleted.` });
    else l.id = agents.racer(l.as, r.id, spot(r, l), hide, (files.length || command) && [{ repo: top, folder: spot(r, l), files, setup: command }]).data.id;
    ready.hush(spot(r, l), files);
  }
  if (command) {
    r.setup = command;
    save(r);
    await Promise.all(r.lanes.map((l) => l.id && agents.setUp(agents.get(l.id))));
  }
  for (const l of r.lanes) {
    if (off()) return;
    if (r.test) fs.writeFileSync(kits(r, l), JSON.stringify(await packs(r, l)));
    if (command) l.made = prints(r, l, await compare(start(r), spot(r, l), repo(r)));
  }
  if (off()) return;
  r.status = "open";
  r.go = Date.now();
  save(r);
  for (const l of r.lanes) if (l.id) agents.tell(l.id, r.job, { typed: true });
}

function clock(l, on) {
  if (on && !l.since) l.since = Date.now();
  if (!on && l.since) {
    l.ms += Date.now() - l.since;
    l.since = 0;
  }
}

const printOf = (r, l, f) => [f.path, f.how, f.how !== "gone" && undo.mark(path.join(spot(r, l), f.path))];
const prints = (r, l, got) => [...got.files.map((f) => JSON.stringify(printOf(r, l, f))), ...[...got.dirs, ...got.left].map((f) => f.path)];

// what the setup command did isn't the agent's work
async function mine(r, l) {
  const got = await compare(start(r), spot(r, l), repo(r));
  if (!l.made?.length) return got;
  const made = new Set(l.made);
  const rest = (list) => list.filter((f) => !made.has(f.path));
  return { files: got.files.filter((f) => !made.has(JSON.stringify(printOf(r, l, f)))), dirs: rest(got.dirs), left: rest(got.left) };
}

function sum(r, l, got) {
  const now = got.files.map((f) => printOf(r, l, f));
  return crypto.createHash("sha256").update(JSON.stringify([now, got.dirs])).digest("hex");
}

function show(r, l, got) {
  l.sum = sum(r, l, got);
  lists.set(l.id, got.files);
  l.count = got.files.length;
  l.files = got.files.slice(0, SHOW);
  l.left = [...got.left.filter((x) => x.why !== "ignored").slice(0, 20), ...got.left.filter((x) => x.why === "ignored").slice(0, 1)];
  l.ignored = got.left.filter((x) => x.why === "ignored").length;
}

async function look(r, l) {
  const got = await mine(r, l).catch(() => null);
  if (!got || r.status !== "open") return;
  show(r, l, got);
  save(r);
}

function soon(r, l) {
  clearTimeout(timers.get(l.id));
  timers.set(l.id, setTimeout(() => {
    timers.delete(l.id);
    look(r, l);
  }, 300).unref());
}

function settle(r, l, a) {
  const last = agents.get(l.id).events.at(-1);
  l.steps = agents.get(l.id).spend.runs.reduce((n, x) => n + x.steps, 0);
  if (a.status === "error") Object.assign(l, { state: "error", why: last?.text || "" });
  else if (a.status === "budget") Object.assign(l, { state: "budget", why: last?.text || "" });
  else if (a.cut) Object.assign(l, { state: "cut", why: last?.text || "" });
  else if (last?.text === "Stopped.") Object.assign(l, { state: "stopped", why: "" });
  else if (last?.type === "note" && /^Paused after/.test(last.text)) Object.assign(l, { state: "stopped", why: last.text.split(". ")[0] + "." });
  else Object.assign(l, { state: "done", why: "" });
}

const ownerOf = (r) => store.listAgents().flatMap(eachRepo).find((a) => a.git && store.sameDir(a.folder, r.folder));
const kits = (r, l) => path.join(root, r.id, `${l.dir}-packs.json`);
const packs = async (r, l) => (await scan(spot(r, l), r.test, {})).packs;
const report = (r, l) => path.join(root, r.id, `${l.dir}.txt`);

async function runTest(r, l, signal) {
  const set = (t) => {
    if (signal.aborted) return;
    l.test = t;
    save(r);
  };
  const a = agents.get(l.id).data;
  const inside = box.on() && !a.full;
  try {
    set({ state: "line" });
    const now = await packs(r, l);
    if (signal.aborted) return;
    l.packs = comparePacks(store.read(kits(r, l), now), now);
    let saw = broker.saw(a, r.test);
    const allowed = inside || a.full || broker.allowed(a, "command", r.test);
    const held = !allowed && !!broker.held(a, r.test);
    if (!allowed && !held) {
      set({ state: "ask" });
      const { choice, saw: seen } = await broker.ask(a, { kind: "command", target: r.test, test: true, detail: edits({ packs: l.packs }) });
      if (choice === "deny") return set({ state: "denied" });
      saw = seen;
    }
    set({ state: "line" });
    const { out, rest, ...got } = await trial(a, r.test, inside, path.join(root, r.id, "test", r.name), signal, (since) => set({ state: "running", since }), saw, held);
    if (!signal.aborted) fs.writeFileSync(report(r, l), out);
    set(got);
    soon(r, l);
    await rest;
  } catch (err) {
    set({ state: "error", why: err.message });
  }
}

function test(r, l) {
  const stop = new AbortController();
  const t = { stop };
  tests.set(l.id, t);
  t.done = runTest(r, l, stop.signal).finally(() => tests.get(l.id) === t && tests.delete(l.id));
}

function halt(l) {
  const t = tests.get(l.id);
  if (!t) return;
  t.stop.abort();
  broker.dropFor(l.id);
  l.test = { state: "stopped" };
  return t.done;
}

bus.on("out", (p) => {
  if (p.op === "agent" && p.agent.race) {
    const [r, l] = laneOf(p.agent.id);
    if (!r) return;
    clock(l, p.agent.status === "working" && !p.agent.line);
    if (live.includes(p.agent.status)) {
      if (l.state === "running") return;
      halt(l);
      Object.assign(l, { state: "running", why: "", test: undefined, sum: undefined });
      return save(r);
    }
    if (l.state !== "running" && !(l.state === "ready" && p.agent.status !== "idle")) return;
    settle(r, l, p.agent);
    save(r);
    if (r.test && l.state === "done") test(r, l);
    return soon(r, l);
  }
  if (p.op === "changes") {
    const [r, l] = laneOf(p.agentId);
    if (r) return soon(r, l);
    const kept = races.find((r) => r.change && r.lanes[r.winner].as === p.agentId);
    if (kept) send({ op: "race", race: view(kept) });
  }
  if (p.op === "removed") for (const r of races) {
    const l = r.status === "open" && r.lanes.find((l) => l.as === p.agentId && l.state === "running");
    if (l) agents.stop(l.id);
  }
  if (p.op === "projects") for (const r of races) if (["copying", "open"].includes(r.status) && !p.projects.some((x) => x.id === r.project)) end(r, "dropped", "Its project was deleted.");
});

agents.onPost(({ from, text, files, project }) => {
  if (from === "user") return null;
  for (const r of races) {
    const l = r.status === "open" && r.lanes.find((l) => l.id && agents.get(l.id)?.data.project === project);
    if (!l) continue;
    l.answer = text;
    l.sent = files.map((f) => ({ id: f.id, name: f.name, type: f.type, size: f.size, image: f.image }));
    save(r);
    return { id: store.newId(), from, to: "user", text, at: Date.now(), race: r.id };
  }
  return null;
});

const wipe = (r) => clear(path.join(root, r.id));

function bury(id) {
  agents.remove(id);
  lists.delete(id);
  return clear(store.agentDir(id));
}

async function clean(r, halted) {
  await Promise.all(halted);
  for (const l of r.lanes) {
    const a = l.id && agents.get(l.id);
    if (!a) continue;
    l.spent = { ...a.spend.total };
    await agents.stop(l.id);
    while (a.running) await new Promise((done) => setTimeout(done, 20));
    closeFor(l.id);
    await box.remove(l.id).catch(() => {});
    await bury(l.id);
  }
  store.save("races.json", races);
  await wipe(r);
}

function end(r, status, why = "") {
  Object.assign(r, { status, why, end: Date.now() });
  for (const l of r.lanes) {
    clock(l, false);
    if (l.id && agents.get(l.id)) l.spent = { ...agents.get(l.id).spend.total };
    if (["running", "ready"].includes(l.state)) l.state = "stopped";
    clearTimeout(timers.get(l.id));
  }
  const halted = r.lanes.map(halt);
  save(r);
  return clean(r, halted);
}

export function stop(id) {
  const r = get(id);
  if (r.status === "copying") end(r, "dropped", "You stopped it before it started.");
  else for (const l of r.lanes) {
    if (l.state === "running") agents.stop(l.id);
    halt(l);
  }
  save(r);
  return view(r);
}

export async function drop(id) {
  const r = get(id);
  if (!["copying", "open"].includes(r.status)) throw new Error("This race is over.");
  await end(r, "dropped");
  return view(r);
}

function lane(r, n) {
  const l = r.lanes[n];
  if (!l) throw new Error("That copy is gone.");
  return l;
}

export function retry(id, n) {
  const r = get(id);
  const l = lane(r, n);
  const a = r.status === "open" && agents.get(l.id);
  if (!a) throw new Error("That copy is gone.");
  if (l.state === "running") return view(r);
  if (l.state === "stopped") agents.tell(l.id, a.history.length ? "Keep going from where you stopped." : r.job, { typed: true });
  else if (a.history.length || a.inbox.length) agents.retry(l.id);
  else agents.tell(l.id, r.job, { typed: true });
  return view(r);
}

export function check(id, n) {
  const r = get(id);
  const l = lane(r, n);
  if (r.status !== "open" || !r.test || !agents.get(l.id)) throw new Error("That copy is gone.");
  if (l.state === "running") throw new Error(`${l.name} is still working. Stop it first, or wait until it's done.`);
  if (!tests.has(l.id) || !testing.includes(l.test?.state)) test(r, l);
  return view(r);
}

export function uncheck(id, n) {
  const r = get(id);
  halt(lane(r, n));
  save(r);
  return view(r);
}

export function output(id, n) {
  const r = get(id);
  if (r.status !== "open") throw new Error("This copy was cleaned up.");
  return { text: fs.readFileSync(report(r, lane(r, n)), "utf8") };
}

export function events(id) {
  const r = get(id);
  return { lanes: r.lanes.map((l) => (r.status === "open" && agents.get(l.id)?.events) || []) };
}

export async function files(id, n) {
  const r = get(id);
  const l = lane(r, n);
  const kept = r.status === "kept" && r.winner === n && undo.list(l.as).find((c) => c.id === r.change);
  if (kept) return { files: kept.files.filter((f) => ![f.before, f.after].includes("dir")).map((f) => ({ path: f.show, how: !f.before ? "add" : f.after ? "edit" : "gone" })) };
  if (r.status === "open" && !lists.has(l.id)) await look(r, l);
  return { files: lists.get(l.id) || l.files };
}

const plain = (file) => file && undo.straight(file) && fs.lstatSync(file, { throwIfNoEntry: false })?.isFile();

export function lines(id, n, i) {
  const r = get(id);
  const l = lane(r, n);
  if (r.status === "kept" && r.winner === n && r.change) return comments.change(l.as, r.change, i);
  if (r.status !== "open") throw new Error("This copy was cleaned up.");
  const f = (lists.get(l.id) || l.files)[i];
  if (!f) throw new Error("That file isn't in this copy.");
  const [a, b] = [start(r), spot(r, r.lanes[n])].map((d) => path.join(d, f.path));
  if ([a, b].some((x) => plain(x) && fs.statSync(x).size > undo.BIG)) return { note: "This file is over 10 MB, so mun doesn't compare it." };
  return comments.shown(l.id, b, `race/${f.path}`, undo.text(...[a, b].map((x) => (plain(x) ? fs.readFileSync(x) : Buffer.alloc(0)))));
}

// you changed the file too, and git puts both in one when the lines don't touch
function joined(r, l, file) {
  const [real, was, mine] = [r.folder, start(r), spot(r, l)].map((d) => path.join(d, file));
  if (![real, was, mine].every((x) => plain(x) && fs.statSync(x).size < 1e6)) return null;
  const to = path.join(root, r.id, "joined", file);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(real, to);
  if (spawnSync("git", ["merge-file", "-q", to, was, mine], { cwd: root, windowsHide: true }).status !== 0) return null;
  fs.chmodSync(to, fs.statSync(mine).mode);
  return to;
}

function plan(r, l, got) {
  const todo = [];
  const moved = [];
  l.joined = [];
  for (const f of got.files) {
    const [real, was, mine] = [r.folder, start(r), spot(r, l)].map((d) => path.join(d, f.path));
    const now = fs.lstatSync(real, { throwIfNoEntry: false });
    if (f.how === "gone" ? !now : same(real, mine) && !((now.mode ^ fs.lstatSync(mine).mode) & 0o111)) continue;
    if (undo.straight(real) && f.how === "edit" && now && !same(real, was)) {
      const from = joined(r, l, f.path);
      if (from) l.joined.push(f.path);
      from ? todo.push({ path: real, show: f.path, from }) : moved.push(f.path);
      continue;
    }
    if (!undo.straight(real) || (f.how === "add" ? now : !same(real, was))) moved.push(f.path);
    else todo.push({ path: real, show: f.path, from: f.how === "gone" ? null : mine });
  }
  for (const d of got.dirs) {
    const real = path.join(r.folder, d.path);
    const now = fs.lstatSync(real, { throwIfNoEntry: false });
    if (d.how === "gone" ? !now?.isDirectory() : now?.isDirectory()) continue;
    if (!undo.straight(real) || (d.how === "add" && now)) moved.push(d.path);
    else todo.push({ path: real, show: d.path, from: d.how === "gone" ? null : path.join(spot(r, l), d.path), dir: true });
  }
  return { todo, moved };
}

async function snap(r, message) {
  const owner = ownerOf(r);
  if (owner && (await git.commit(owner, message).catch(() => false))) send({ op: "git", agentId: owner.id });
}

export async function keep(id, n) {
  const r = get(id);
  const l = lane(r, n);
  if (r.status !== "open") throw new Error("This race is over.");
  if (!l.id || l.state === "running") throw new Error(`${l.name} is still working. Stop it first, or wait until it's done.`);
  if (!fs.existsSync(r.folder)) throw new Error(`${short(r.folder)} is gone, so there's nowhere to put the files.`);
  r.status = "keeping";
  await halt(l);
  try {
    await box.remove(l.id).catch(() => {});
    await endLeft(l.id);
    const got = await mine(r, l);
    if ((got.files.length || got.dirs.length) && sum(r, l, got) !== l.sum) {
      const seen = l.sum;
      show(r, l, got);
      if (!seen) throw new Error(`mun was still listing ${l.name}'s files. Look at them, then press Keep This One.`);
      l.test = undefined;
      throw new Error(`${l.name}'s files changed after mun showed them to you, so nothing was kept. Look at them again, then press Keep This One.`);
    }
    const { todo, moved } = plan(r, l, got);
    if (moved.length) throw new Error(`${names(moved)} changed in ${short(r.folder)} after the race started, so mun left everything as it was. ${l.name}'s version is in ${short(spot(r, l))}.`);
    const first = r.job.split("\n")[0].slice(0, 80);
    r.winner = n;
    if (todo.length) {
      store.save("races.json", races);
      const a = store.getAgentData(l.as);
      const named = a.more && rootOf(a, r.folder);
      r.change = undo.land(l.as, r.id, first, named ? todo.map((t) => ({ ...t, show: shown(a, t.path) })) : todo).id;
    }
    const files = todo.filter((t) => !t.dir);
    l.count = files.length;
    l.files = files.slice(0, SHOW).map((t) => got.files.find((f) => f.path === t.show));
    if (todo.length) {
      await snap(r, `race: ${first}`);
      for (const a of store.listAgents()) if (roots(a).some((f) => store.sameDir(f.folder, r.folder))) send({ op: "files", agentId: a.id });
    }
  } catch (err) {
    r.status = "open";
    delete r.winner;
    save(r);
    throw err;
  }
  comments.move(l.id, l.as, (p) => path.join(r.folder, path.relative(spot(r, l), p)), r.change);
  await end(r, "kept");
  return view(r);
}

export async function back(id) {
  const r = get(id);
  if (!r.change) throw new Error("There's nothing to undo.");
  const l = r.lanes[r.winner];
  const a = agents.all().find((a) => a.id === l.as);
  if (a && (live.includes(a.status) || a.paused || checking(a.id))) throw new Error(`Stop ${a.name} first. Undo only runs while it isn't working.`);
  const got = undo.undo(l.as, r.change, false);
  await snap(r, `undo race: ${r.job.split("\n")[0].slice(0, 80)}`);
  return got;
}

export function boot() {
  for (const r of races) {
    if (r.status === "copying") {
      end(r, "dropped", "mun closed before the race started.");
      continue;
    }
    if (r.status === "keeping") {
      const l = r.lanes[r.winner];
      const half = l && undo.list(l.as).find((c) => c.tool === "race" && c.race === r.id);
      if (half) undo.revert(l.as, half.id);
      r.status = "open";
      delete r.winner;
    }
    if (r.status !== "open") continue;
    for (const l of r.lanes) {
      if (testing.includes(l.test?.state)) l.test = { state: "stopped" };
      if (!["running", "ready"].includes(l.state)) continue;
      const last = agents.get(l.id)?.events.findLast((e) => e.type !== "error" && !e.cut);
      if (l.since) l.ms += Math.max(0, (last?.end || last?.at || l.since) - l.since);
      Object.assign(l, { since: 0, state: "cut", why: `mun closed while ${l.name} was working.` });
      soon(r, l);
    }
  }
  store.save("races.json", races);
  const open = new Set(races.filter((r) => r.status === "open").map((r) => r.id));
  for (const a of store.listAgents().filter((a) => a.race && !a.fix && !open.has(a.race))) bury(a.id);
  // with the list of races gone, every copy looks like one nobody needs
  if (store.wasHurt(path.join(store.home, "races.json"))) return;
  if (fs.existsSync(root)) for (const d of fs.readdirSync(root)) if (!open.has(d)) wipe({ id: d });
}
