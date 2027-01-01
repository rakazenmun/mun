import fs from "node:fs";
import path from "node:path";
import * as store from "./store.js";
import * as git from "./git.js";
import * as desk from "./merge/desk.js";
import { clear } from "./copies.js";
import { clean } from "./bus.js";
import { setGit } from "./roots.js";
import * as split from "./split.js";
import * as words from "./words.js";

const root = path.join(store.home, "lands");

export function boot() {
  if (fs.existsSync(root)) for (const d of fs.readdirSync(root)) clear(path.join(root, d));
}

// look
export async function gather(agent, asks, { from, to } = {}) {
  const { repo, base, issue } = agent.git;
  const on = `refs/heads/${base}`;
  const [seen, wordy, got] = await Promise.all([words.subjects(repo, on), words.wordy(repo, on), split.look(agent, { from, asks })]);
  const change = { ...got, issue, subjects: seen, wordy };
  return { change, plain: words.plainly({ ...change, to }) };
}

export const look = (agent, asks) => git.told(agent, () => seen(agent, asks));

async function seen(agent, asks) {
  const { repo, base, branch } = agent.git;
  await git.mergeable(agent);
  await git.commit(agent, "last changes");
  await git.whole(agent);
  const { ahead } = await git.info(agent);
  if (!ahead) throw new Error(`${base} already has everything on ${branch}.`);
  return { ...(await gather(agent, asks)), count: ahead, kept: git.keptOut(agent.folder) };
}

const some = (l) => `${l.slice(0, 3).join(", ")}${l.length > 3 ? ` and ${l.length - 3} more` : ""}`;

export const land = (agent, ...how) => git.inLine(agent.git.repo, () => git.told(agent, () => put(agent, ...how)));

async function put(agent, { how = "all", title = "", text = "", titles = [], skip = [], sha }, { jobs, files = [] } = {}) {
  const { repo, base, branch, pr } = agent.git;
  if (sha && (await git.tip(repo, branch)) !== sha) throw new Error(`${branch} changed since you looked. Close this and open it again.`);
  const [was, tip] = [await git.tip(repo, base), await git.tip(repo, branch)];
  const done = async (left) => {
    const more = how === "all" ? {} : { ticks: { ...agent.git.ticks, ...split.ticksOf(files, skip) }, rest: { sha: left, out: skip } };
    setGit(agent, agent.extra, { ...agent.git, ...more, last: { sha: await git.tip(repo, base), was, tip, left, at: Date.now() } });
    return git.info(agent);
  };
  if (how === "all") {
    await git.merge(agent);
    return done(await git.tip(repo, branch));
  }
  title = clean(title).trim();
  text = clean(text).trim();
  if (how === "jobs" && (!jobs?.length || jobs.length !== titles.length)) throw new Error(`${branch} changed since you looked. Close this and open it again.`);
  if (how === "one" && !title) throw new Error("Give the commit a title.");
  const parts = how === "jobs" ? split.steps(jobs, titles.map((t) => clean(t))) : [{ title, text }];
  const loose = await git.mergeable(agent);
  await git.whole(agent);
  const dir = path.join(root, store.newId());
  try {
    await desk.open(dir, repo, was);
    const clash = (await desk.meet(dir, was, tip)).files;
    if (clash.length) throw new Error(`${branch} conflicts with ${base}, so nothing was merged. Press Fix Conflicts, and ${agent.name} sorts it out on a copy first.`);
    const all = (await desk.git(dir, ["write-tree"])).trim();
    const steps = [];
    // a step that only fits once the next one is there goes in with it
    for (const [i, g] of parts.entries()) {
      const tree = i === parts.length - 1 ? all : await desk.meld(dir, was, g.sha);
      if (tree) steps.push({ ...g, tree: await swap(dir, tree, was, skip) });
    }
    const end = steps.at(-1).tree;
    if (end === (await git.git(repo, "rev-parse", `${was}^{tree}`))) throw new Error(files.length && files.every((f) => skip.includes(f.path)) ? split.NONE : skip.length ? `Nothing you ticked changes ${base}.` : `There's nothing left to merge. ${base} has all of it already.`);
    await fetch(repo, dir, steps, was);
    const now = await split.chain(repo, was, steps);
    await git.forward(agent, now, loose);
    let left = tip;
    if (!pr) left = await follow(agent, dir, now, skip.length ? all : "", skip, tip).catch(() => tip);
    return await done(left);
  } finally {
    clear(dir);
  }
}

async function swap(dir, tree, from, skip) {
  if (!skip.length) return tree;
  await desk.git(dir, ["read-tree", tree]);
  return desk.put(dir, new Map(await Promise.all(skip.map(async (f) => [f, await desk.entry(dir, from, f)]))));
}

// the new files are only in the copy until your repo gets a commit that has them
async function fetch(repo, dir, steps, on) {
  for (const s of steps) on = await desk.commit(dir, s.tree, [on], "mun", { name: "mun", email: "agent@mun.local" });
  await git.git(repo, "fetch", "-q", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", path.join(dir, "git"), "refs/there");
}

// the agent goes on from the new commit, and what you left out stays with it
async function follow(agent, dir, now, all, skip, tip) {
  let to = now;
  if (all) {
    await desk.commit(dir, all, [now], `keep ${some(skip)}`, { name: `${agent.name} (mun)`, email: "agent@mun.local" }).then((sha) => (to = sha));
    await git.git(agent.git.repo, "fetch", "-q", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", path.join(dir, "git"), "refs/there");
  }
  await git.jump(agent, tip, to);
  return to;
}

// the same for a pull request, where nothing from the base came in between
export async function goOn(agent, real, now, skip) {
  const { repo } = agent.git;
  let to = now;
  if (skip.length) {
    const tree = await split.without(repo, await git.git(repo, "rev-parse", `${now}^{tree}`), real, skip);
    const env = Object.fromEntries(["AUTHOR", "COMMITTER"].flatMap((k) => [[`GIT_${k}_NAME`, `${agent.name} (mun)`], [`GIT_${k}_EMAIL`, "agent@mun.local"]]));
    to = await git.git(repo, { env }, "commit-tree", tree, "-p", now, "-m", `keep ${some(skip)}`);
  }
  await git.jump(agent, real, to);
  return to;
}

// back
export async function undoable({ git: { repo, base, last } }) {
  if (!last || (await git.tip(repo, base).catch(() => "")) !== last.sha) return false;
  return !(await git.git(repo, "branch", "-r", "--contains", last.sha));
}

export const back = (agent) => git.inLine(agent.git.repo, () => git.told(agent, () => unland(agent)));

async function unland(agent) {
  const { repo, base, branch, last } = agent.git;
  if (!last) throw new Error(`There's no merge of ${branch} left to undo.`);
  if (!(await undoable(agent))) throw new Error(`${base} has moved on or was pushed since this merge, so mun can't undo it. Use git revert instead.`);
  await git.rewind(agent, last.was);
  if ((await git.tip(repo, branch)) === last.left && last.left !== last.tip) await git.jump(agent, last.left, last.tip);
  setGit(agent, agent.extra, { ...agent.git, last: undefined });
  return git.info(agent);
}
