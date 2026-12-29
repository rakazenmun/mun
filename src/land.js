import fs from "node:fs";
import path from "node:path";
import * as store from "./store.js";
import * as git from "./git.js";
import * as desk from "./merge/desk.js";
import { clear } from "./copies.js";
import { clean } from "./bus.js";
import { setGit } from "./roots.js";
import { titled } from "./sources/list.js";

const root = path.join(store.home, "lands");
const LONG = 72;
const kinds = [["fix", /^(?:fix|repair|correct|stop|prevent|handle)\b/i], ["feat", /^(?:add|implement|support|create|build|let|allow|make)\b/i], ["docs", /^(?:document|describe|explain)\b/i], ["test", /^(?:test|cover)\b/i], ["refactor", /^(?:refactor|rename|clean|move|split|simplify|extract)\b/i]];
const styled = /^(?:feat|fix|docs|chore|test|refactor|perf|build|ci|style|revert)(?:\([^)]*\))?!?: /;
const inDocs = /(?:^|\/)docs?\/|\.(?:md|rst|txt|adoc)$/i;
const inTests = /(?:^|\/)(?:tests?|spec|__tests__)\/|(?:^|\/)test_[^/]*$|[._-](?:test|spec)\.[^/]+$|Tests?\.[^/]+$/;
const opening = /^(?:(?:hi|hey|hello|ok|okay|please|so|now)\b[,!. ]*)?(?:(?:can|could|would) (?:you|we)(?: please)?|i(?:'d| would)? (?:want|like|need)(?: you)? to|please|let'?s|go and)\s+/i;

export function boot() {
  if (fs.existsSync(root)) for (const d of fs.readdirSync(root)) clear(path.join(root, d));
}

// title
function short(ask) {
  const first = clean(ask).replace(/^\s*\/\S+\s+/, "").trim().replace(/^(?:@\S+\.\w+[,:]?\s+)+/, "").replace(/(^|\s)@(?=\S+\.\w)/g, "$1").split(/\n|(?<=[^.\s]{2}[.!?])\s/)[0].replace(opening, "").replace(/[.!?:\s]+$/, "");
  if (first.length <= LONG) return first;
  const cut = first.slice(0, LONG + 1);
  return cut.slice(0, cut.lastIndexOf(" ") > 20 ? cut.lastIndexOf(" ") : LONG).replace(/[,;:\s]+$/, "");
}

export function titleFor({ ask = "", issue, files, subjects = [], to = { open: true } }) {
  const plain = (issue && titled(issue, to)) || short(ask);
  const text = plain && plain[0].toUpperCase() + plain.slice(1);
  if (styled.test(plain)) return plain;
  if (!text || subjects.filter((s) => styled.test(s)).length * 2 <= subjects.length) return text;
  const every = (what) => files.length && files.every((f) => what.test(f));
  const kind = every(inTests) ? "test" : every(inDocs) ? "docs" : kinds.find(([, says]) => says.test(text))?.[0] || "chore";
  const rest = kind === "fix" ? text.replace(/^fix (?=\S+ \S)/i, "") : text;
  return `${kind}: ${/^[A-Z][a-z]/.test(rest) ? rest[0].toLowerCase() + rest.slice(1) : rest}`;
}

export const subjects = async (repo, on) => (await git.git(repo, "log", "--no-show-signature", "--no-merges", "--format=%s", "-n", "15", on)).split("\n").filter(Boolean);

// look
const media = /\.(?:png|jpe?g|gif|webp|avif|ico|icns|bmp|woff2?|ttf|otf|mp[34]|webm|wav|ogg|pdf)$/i;

// a database or a key a test run left behind
export const stray = (f) => f.how === "add" && f.binary && !media.test(f.path);

const paths = (text) => text.split("\0").filter(Boolean);

async function changed(repo, a, b) {
  const span = ["diff", "--no-renames", "--no-ext-diff", "--no-textconv", "-z", a, b];
  const [how, nums] = await Promise.all([git.git(repo, ...span, "--name-status"), git.git(repo, ...span, "--numstat")]);
  const count = new Map(paths(nums).map((l) => l.split("\t")).map(([plus, minus, ...name]) => [name.join("\t"), { plus: Number(plus) || 0, minus: Number(minus) || 0, ...(plus === "-" && { binary: true }) }]));
  const all = paths(how);
  return Array.from({ length: all.length / 2 }, (_, i) => ({ path: all[i * 2 + 1], how: { A: "add", D: "gone" }[all[i * 2]] || "edit", ...count.get(all[i * 2 + 1]) }));
}

export async function look(agent, ask) {
  const { repo, base, branch, issue } = agent.git;
  await git.mergeable(agent);
  await git.commit(agent, "last changes");
  await git.whole(agent);
  const { ahead } = await git.info(agent);
  if (!ahead) throw new Error(`${base} already has everything on ${branch}.`);
  const [sha, on] = await Promise.all([git.tip(repo, branch), git.tip(repo, base)]);
  const files = await changed(repo, await git.git(repo, "merge-base", on, sha), sha);
  const one = ahead === 1 && (await git.git(repo, "log", "-1", "--format=%ae%x09%s", sha)).split("\t");
  const own = one && one[0] !== "agent@mun.local" && one.slice(1).join("\t");
  return { sha, base, branch, count: ahead, files: files.map((f) => ({ ...f, stray: stray(f) })), title: own || titleFor({ ask, issue, files: files.map((f) => f.path), subjects: await subjects(repo, on) }), kept: git.keptOut(agent.folder) };
}

// one commit
const nobody = /auto-detect|empty ident|no (name|email) was given/i;

export async function write(repo, tree, on, title, text) {
  const signed = (await git.git(repo, "config", "--type=bool", "commit.gpgsign").catch(() => "")) === "true";
  try {
    return await git.git(repo, "commit-tree", ...(signed ? ["-S"] : []), tree, "-p", on, "-m", title, ...(text ? ["-m", text] : []));
  } catch (err) {
    if (nobody.test(err.text)) throw Object.assign(new Error(`Git doesn't know your name and email in ${repo}, so it can't make a commit. Run git config user.name "Your Name" and git config user.email you@example.com there, then try again.`), { nobody: true });
    throw signed ? new Error(`Git couldn't sign the commit: ${err.message}`) : err;
  }
}

const some = (l) => `${l.slice(0, 3).join(", ")}${l.length > 3 ? ` and ${l.length - 3} more` : ""}`;

export async function land(agent, { how = "all", title = "", text = "", skip = [], sha }) {
  const { repo, base, branch, pr } = agent.git;
  if (sha && (await git.tip(repo, branch)) !== sha) throw new Error(`${branch} changed since you looked. Close this and open it again.`);
  const [was, tip] = [await git.tip(repo, base), await git.tip(repo, branch)];
  const done = async (left) => {
    setGit(agent, agent.extra, { ...agent.git, last: { sha: await git.tip(repo, base), was, tip, left, at: Date.now() } });
    return git.info(agent);
  };
  if (how !== "one") {
    await git.merge(agent);
    return done(await git.tip(repo, branch));
  }
  title = clean(title).trim();
  text = clean(text).trim();
  if (!title) throw new Error("Give the commit a title.");
  const loose = await git.mergeable(agent);
  await git.whole(agent);
  const dir = path.join(root, store.newId());
  try {
    await desk.open(dir, repo, was);
    const { files } = await desk.meet(dir, was, tip);
    if (files.length) throw new Error(`${branch} conflicts with ${base}, so nothing was merged. Press Fix Conflicts, and ${agent.name} sorts it out on a copy first.`);
    const all = (await desk.git(dir, ["write-tree"])).trim();
    const tree = await swap(dir, was, skip);
    if (tree === (await git.git(repo, "rev-parse", `${was}^{tree}`))) throw new Error(skip.length ? `Nothing you ticked changes ${base}.` : `There's nothing left to merge. ${base} has all of it already.`);
    await fetch(repo, dir, tree, was);
    const now = await write(repo, tree, was, title, text);
    await git.forward(agent, now, loose);
    let left = tip;
    if (!pr) left = await follow(agent, dir, now, skip.length ? all : "", skip, tip).catch(() => tip);
    return await done(left);
  } finally {
    clear(dir);
  }
}

async function swap(dir, from, skip) {
  return desk.put(dir, new Map(await Promise.all(skip.map(async (f) => [f, await desk.entry(dir, from, f)]))));
}

// the new files are only in the copy until your repo gets a commit that has them
async function fetch(repo, dir, tree, on) {
  await desk.commit(dir, tree, [on], "mun", { name: "mun", email: "agent@mun.local" });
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

// back
export async function undoable({ git: { repo, base, last } }) {
  if (!last || (await git.tip(repo, base).catch(() => "")) !== last.sha) return false;
  return !(await git.git(repo, "branch", "-r", "--contains", last.sha));
}

export async function back(agent) {
  const { repo, base, branch, last } = agent.git;
  if (!(await undoable(agent))) throw new Error(`${base} has moved on or was pushed since this merge, so mun can't undo it. Use git revert instead.`);
  await git.rewind(agent, last.was);
  if ((await git.tip(repo, branch)) === last.left && last.left !== last.tip) await git.jump(agent, last.left, last.tip);
  setGit(agent, agent.extra, { ...agent.git, last: undefined });
  return git.info(agent);
}
