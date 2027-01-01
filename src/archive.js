import fs from "node:fs";
import path from "node:path";
import * as store from "./store.js";
import * as agents from "./agent.js";
import * as box from "./box.js";
import * as debate from "./debate.js";
import * as fix from "./merge/fix.js";
import * as git from "./git.js";
import * as goal from "./goal.js";
import * as race from "./race.js";
import * as ready from "./ready.js";
import * as schedule from "./schedule.js";
import * as trigger from "./trigger.js";
import { send } from "./bus.js";
import { clear, junkIn } from "./copies.js";
import { eachRepo } from "./roots.js";
import { trees as filesIn } from "./tools.js";
import { closeFor } from "./providers/apps/session.js";

const going = new Set();
const sizes = new Map();
const open = new Map();
const own = (a) => path.join(store.home, "agents", a.id);
const repos = (a) => eachRepo(a).filter((x) => x.git);
const caches = (a) => ["cache", "tmp"].map((d) => path.join(own(a), d));

const view = (a) => ({ id: a.id, name: a.name, model: a.model, keyId: a.keyId, project: a.project || "main", added: a.added, archived: a.archived, freed: a.freed || 0, folder: a.folder, repos: repos(a).map(({ spot, folder, git: { repo, base, branch } }) => ({ name: spot || "", folder, repo, base, branch })), spent: a.passed || null });

export const list = () => store.shelf().map(view);

function find(id) {
  const a = store.getAgentData(id);
  if (!a?.archived) throw new Error("That agent isn't in the archive.");
  if (going.has(id)) throw new Error(`mun is still busy with ${a.name}. Try again in a moment.`);
  return a;
}

async function alone(id, fn) {
  going.add(id);
  try {
    return await fn();
  } finally {
    going.delete(id);
  }
}

export async function archive(id) {
  const r = agents.get(id);
  if (!r || r.data.race || r.data.boss) throw new Error("No such agent.");
  const { name } = r.data;
  if (going.has(id)) throw new Error(`mun is still busy with ${name}. Try again in a moment.`);
  if (race.all().some((x) => ["copying", "open", "keeping"].includes(x.status) && x.lanes.some((l) => l.as === id))) throw new Error(`${name} is in a race. Finish or drop the race first.`);
  if (debate.arguing(id)) throw new Error(`${name} is in a debate. Stop it first, or wait until it's over.`);
  if (fix.list().some((m) => m.agentId === id && !["done", "dropped"].includes(m.status))) throw new Error(`${name} has a merge that isn't finished. Finish or drop it first.`);
  return alone(id, async () => {
    goal.shelve(id, "Archived before it was done.");
    r.shelving = true;
    if (!(await agents.cut(id, "Archived"))) {
      r.leaving = r.shelving = false;
      throw new Error(`${name} hasn't stopped yet. Try again in a moment.`);
    }
    for (const x of repos(r.data)) await git.commit(x, "last changes").catch(() => {});
    closeFor(id);
    await agents.shelve(id);
    box.rest(id).catch(() => {});
    const now = view(store.getAgentData(id));
    send({ op: "archived", agentId: id, agent: now });
    return now;
  });
}

export async function back(id) {
  const a = find(id);
  return alone(id, async () => {
    const said = [];
    for (const x of a.freed ? repos(a) : []) {
      const news = await git.seat(x);
      if (news) said.push(news);
      const at = a.ready?.find((y) => y.folder === x.folder);
      if (at) await ready.bring(x);
    }
    if (a.freed) store.updateAgent(id, { ready: a.ready?.map(({ repo, folder, files, setup }) => ({ repo, folder, files, setup })) });
    said.push(...schedule.wake(id));
    trigger.wake(id);
    open.delete(id);
    sizes.delete(id);
    const r = agents.unshelve(id, said);
    send({ op: "archived", agentId: id });
    if (a.freed) agents.setUp(r);
    return agents.summary(r);
  });
}

// disk
async function weigh(dir) {
  let sum = 0;
  const todo = [dir];
  while (todo.length) {
    const at = todo.pop();
    const all = await fs.promises.readdir(at, { withFileTypes: true }).catch(() => []);
    todo.push(...all.filter((it) => it.isDirectory()).map((it) => path.join(at, it.name)));
    const files = all.filter((it) => !it.isDirectory());
    for (let i = 0; i < files.length; i += 200) {
      const stats = await Promise.all(files.slice(i, i + 200).map((it) => fs.promises.lstat(path.join(at, it.name)).catch(() => null)));
      // one that's linked from elsewhere too gives nothing back
      for (const s of stats) if (s && s.nlink < 2) sum += s.blocks ? s.blocks * 512 : s.size;
    }
  }
  return sum;
}

const inside = (a) => !repos(a).some((x) => x.folder === a.folder) && store.within(path.join(store.home, "sandboxes"), a.folder);

export async function size(id) {
  const a = store.getAgentData(id);
  if (!a) throw new Error("No such agent.");
  if (a.archived && sizes.has(id)) return sizes.get(id);
  const add = async (dirs) => (await Promise.all(dirs.map(weigh))).reduce((n, x) => n + x, 0);
  const free = await add([...repos(a).map((x) => x.folder), ...caches(a)]);
  const all = await add([own(a), ...repos(a).map((x) => x.folder), ...(inside(a) ? [a.folder] : [])]);
  const out = { all, free };
  if (a.archived && !going.has(id)) sizes.set(id, out);
  return out;
}

export const weights = async () => ({ sizes: Object.fromEntries(await Promise.all(store.shelf().map(async (a) => [a.id, await size(a.id)]))) });

// what only its folder has
async function loose(x, a) {
  const had = a.ready?.find((y) => y.folder === x.folder)?.files || [];
  const kept = (p) => junkIn(p) || p.split("/").includes("node_modules") || had.some((f) => p === f || p.startsWith(`${f.replace(/\/$/, "")}/`));
  return (await git.unsaved(x)).filter((p) => !kept(p)).map((p) => (x.spot ? `${x.spot}:${p}` : p));
}

export async function look(id, spot) {
  const a = store.getAgentData(id);
  if (!a || a.race) throw new Error("No such agent.");
  const out = [];
  for (const x of repos(a)) {
    const { branch, base, repo } = x.git;
    const info = await git.info(x).catch(() => null);
    const same = info?.ahead && (await fix.meets(repo, branch, base).catch(() => ({}))).landed;
    out.push({ name: x.spot || "", repo, base, branch, ahead: same ? 0 : info?.ahead || 0, gone: !info });
  }
  const lost = a.freed ? [] : (await Promise.all(repos(a).filter((x) => !spot || x.spot === spot).map((x) => loose(x, a).catch(() => [])))).flat();
  return { repos: out, lost: lost.slice(0, 8), more: Math.max(0, lost.length - 8), folder: repos(a).some((x) => x.folder === a.folder) ? "" : a.folder, size: await size(id) };
}

async function empty(a) {
  for (const x of repos(a)) await git.unseat(x);
  for (const d of caches(a)) await clear(d);
}

export async function free(id) {
  const a = find(id);
  return alone(id, async () => {
    for (const x of repos(a)) {
      await git.calm(x);
      await git.commit(x, "last changes");
    }
    // marked first, so a crash halfway doesn't bring back half a folder
    store.updateAgent(id, { freed: Date.now() });
    sizes.delete(id);
    await empty(a);
    box.remove(id).catch(() => {});
    sizes.delete(id);
    send({ op: "archived", agentId: id, agent: view(a) });
    return { ...view(a), size: await size(id) };
  });
}

export async function boot() {
  for (const a of store.shelf().filter((a) => a.freed)) await empty(a).catch(() => {});
}

// its page
export function read(id) {
  const a = store.getAgentData(id);
  if (!a?.archived) return null;
  if (!open.has(id)) open.set(id, agents.load(a));
  const r = open.get(id);
  if (open.size > 3) open.delete(open.keys().next().value);
  return { agent: { ...agents.summary(r), ...view(a) }, events: r.events, files: a.freed ? [] : filesIn(a), spend: r.spend };
}

export const forget = (id) => (open.delete(id), sizes.delete(id));
