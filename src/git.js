import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { home, listAgents, newId, put as keep, read, under, wasHurt, write } from "./store.js";
import { send } from "./bus.js";
import { clear, ignores, junkIn, gitty } from "./copies.js";
import { eachRepo } from "./roots.js";
import * as env from "./env.js";
import { mark, list as changes, held } from "./undo.js";
import { harmless as keys } from "./reads/keys.js";
import { holding } from "./tools.js";
import { clean } from "./wall/repos.js";
import { lstat } from "./look.js";

const run = promisify(execFile);

const hooks = path.join(home, "no-hooks");
export const safe = () => (fs.mkdirSync(hooks, { recursive: true }), ["-c", "core.fsmonitor=false", "-c", `core.hooksPath=${hooks}`]);

function store(dir) {
  let at = path.join(dir, ".git");
  const stat = fs.statSync(at, { throwIfNoEntry: false });
  if (!stat) at = dir;
  else if (stat.isFile()) at = path.resolve(dir, /^gitdir: (.+)$/m.exec(fs.readFileSync(at, "utf8"))?.[1].trim() || "");
  const main = path.join(at, "commondir");
  return fs.existsSync(main) ? path.resolve(at, fs.readFileSync(main, "utf8").trim()) : at;
}

function theirs(dir) {
  const real = (p) => fs.realpathSync(p);
  if (!fs.existsSync(dir) || !fs.existsSync(home)) return false;
  const mun = real(home);
  const at = store(dir);
  return under(mun, fs.existsSync(at) ? real(at) : at) || (under(mun, real(dir)) && !under(path.join(mun, "worktrees"), real(dir)));
}

const plain = /^(?:lfs\.repositoryformatversion|lfs\..+\.(?:locksverify|access)|submodule\..+\.(?:url|active)|advice\..+|remote\.pushdefault)$/;

const partial = /^(?:remote\..+\.(?:promisor|partialclonefilter)|extensions\.partialclone)$/;

async function tame(dir, always) {
  if (!always && !theirs(dir)) return [];
  const { stdout } = await run("git", ["-C", dir, ...safe(), "config", "--list", "--no-includes", "--show-scope", "-z"], { maxBuffer: 5e6 });
  const flags = safe();
  const parts = stdout.split("\0");
  for (let i = 0; i + 1 < parts.length; i += 2) {
    if (!["local", "worktree"].includes(parts[i])) continue;
    const key = parts[i + 1].split("\n")[0];
    const filter = /^filter\.[^=]+\.(clean|smudge|process|required)$/.exec(key);
    if (filter) flags.push("-c", `${key}=${filter[1] === "required" ? "false" : ""}`);
    // git fetches what such a clone left out by itself, from an address the agent picked
    else if (partial.test(key)) flags.push("-c", "protocol.allow=never", "-c", "protocol.file.allow=never");
    else if (!keys.test(key) && !plain.test(key) && !(always && key === "core.worktree")) throw new Odd(`mun won't use the git repo in ${dir}: its settings have ${key.slice(0, 60)}, and that can run a program on your computer.`);
  }
  return flags;
}

class Odd extends Error {}

const mac = process.platform === "darwin";
export const noGit = mac ? "Git isn't on this Mac yet, and mun needs it here. Run xcode-select --install in Terminal, then try again." : "Git isn't on this computer yet, and mun needs it here. Get it at git-scm.com, then close mun and open it again.";

// without git the person was told to run git init. a mac has a git that only says to install one
const missing = (err) => err.code === "ENOENT" || (mac && /^xcode-select: |^xcrun: error: invalid active developer path/m.test(err.stderr || ""));

// git's last line is often only a hint, like how to put -- in a command
function why(text) {
  const lines = text.split("\n");
  return lines.find((l) => l.startsWith("fatal: ")) || lines.at(-1);
}

export async function git(dir, ...args) {
  const env = args[0]?.env && { ...process.env, ...args.shift().env };
  const more = await tame(dir);
  try {
    return (await run("git", ["-C", dir, ...more, ...args], { maxBuffer: 10e6, ...(env && { env }) })).stdout.trim();
  } catch (err) {
    if (missing(err)) throw new Odd(noGit);
    const text = (err.stderr || err.message).trim();
    throw Object.assign(new Error(why(text)), { text });
  }
}

// locks
const opened = Date.now() - process.uptime() * 1000;
const OLD = 5000;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const lockOf = (err) => (err.code === "EEXIST" && err.dest?.endsWith(".lock") ? err.dest : /Unable to create '(.+\.lock)': File exists/i.exec(err.text || err.stderr || "")?.[1]);
const bornAt = (file) => fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs;

// a git that was stopped halfway leaves its lock, and then nothing more got on the branch and nobody heard about it
async function unlock(agent, err) {
  // git writes / on windows too, and mun didn't know its own lock there
  const lock = lockOf(err) && path.normalize(lockOf(err));
  if (!lock || !agent.git || fs.statSync(lock, { throwIfNoEntry: false })?.isDirectory()) return false;
  const at = path.dirname(lock);
  const own = under(path.join(await git(agent.git.repo, "rev-parse", "--path-format=absolute", "--git-common-dir"), "worktrees"), at) || lock.endsWith(path.join("refs", "heads", ...`${agent.git.branch}.lock`.split("/")));
  if (!own) return false;
  for (let n = 0; bornAt(lock) > opened && n < OLD / 200; n++) await pause(200);
  const age = Date.now() - bornAt(lock);
  if (bornAt(lock) > opened && (age < OLD || holding(agent.id))) return false;
  fs.rmSync(lock, { force: true });
  return true;
}

async function sure(agent, fn) {
  try {
    return await fn();
  } catch (err) {
    if (!(await unlock(agent, err))) throw err;
    return fn();
  }
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "agent";

export const branchFor = (name) => `mun/${slug(name)}`;

const device = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

export async function named(text) {
  const name = String(text).normalize("NFC").trim().replace(/^refs\/heads\//, "")
    .replace(/[\s\p{C}~^:?*[\]\\"'`<>|;&$(){}!#%,]+/gu, "-").replace(/@\{/g, "-").replace(/-{2,}/g, "-").replace(/\.{2,}/g, ".")
    .split("/").map((p) => p.replace(/^[.-]+|[.-]+$/g, "").replace(/(\.lock)+$/i, "")).filter(Boolean).map((p) => (device.test(p) ? `branch-${p}` : p)).join("/").slice(0, 100).replace(/[/.-]+$/, "");
  const fits = name && !/^(HEAD|@)$/i.test(name) && (await run("git", ["check-ref-format", "--branch", name]).then(() => true, () => false));
  if (!fits) throw new Error("That can't be a branch name. Use letters, numbers, - and /, like fix/login.");
  return name;
}

// a branch called fix leaves no room for fix/login, and a mac or windows disk takes Fix and fix for the same one
export async function free(top, want, reuse) {
  const heads = (await git(top, "for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads")).split("\n").filter(Boolean);
  const low = heads.map((h) => h.toLowerCase());
  const used = await trees(top);
  if (low.some((h) => want.toLowerCase().startsWith(`${h}/`))) want = want.replaceAll("/", "-");
  const taken = (b, n) => {
    if (used.includes(`branch refs/heads/${b}`) || low.some((h) => h.startsWith(`${b.toLowerCase()}/`))) return true;
    return !(reuse && n === 1 && heads.includes(b)) && low.includes(b.toLowerCase());
  };
  for (let n = 1; ; n++) {
    const b = n > 1 ? `${want}-${n}` : want;
    if (!taken(b, n)) return b;
  }
}

const yes = (dir, ...args) => git(dir, ...args).then(() => true, () => false);
export const has = (repo, branch) => yes(repo, "rev-parse", "--verify", "-q", `refs/heads/${branch}`);
export const holds = (repo, branch, sha) => yes(repo, "merge-base", "--is-ancestor", sha, `refs/heads/${branch}`);

export async function feed(dir, args, text, env) {
  const more = await tame(dir);
  const got = run("git", ["-C", dir, ...more, ...args], { maxBuffer: 50e6, ...(env && { env: { ...process.env, ...env } }) });
  got.child.stdin.on("error", () => {});
  got.child.stdin.end(text);
  return (await got).stdout;
}

export const blob = async (repo, sha) => (await run("git", ["-C", repo, "cat-file", "blob", sha], { encoding: "buffer", maxBuffer: 50e6 })).stdout;

const revs = async (repo, args, list) => (await feed(repo, ["rev-list", "--ignore-missing", "--stdin", ...args], list.join("\n") + "\n")).split("\n").filter(Boolean);

export async function merged(repo, base, shas) {
  try {
    const here = await revs(repo, ["--no-walk"], shas);
    if (!here.length || !(await has(repo, base))) return new Set();
    const out = new Set(await revs(repo, [], [...here, `^refs/heads/${base}`]));
    return new Set(here.filter((s) => !out.has(s)));
  } catch {
    return new Set();
  }
}

export const tip = (repo, branch) => git(repo, "rev-parse", "--verify", `refs/heads/${branch}`);

export const since = async (repo, sha, branch) => Number(await git(repo, "rev-list", "--count", `${sha}..refs/heads/${branch}`));

export async function main(repo) {
  const name = (await git(repo, "symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD").catch(() => "")).replace(/^origin\//, "");
  return name && (await has(repo, name)) ? name : "";
}

export async function lines(repo, { sha, path: file, line }) {
  if (!/^[0-9a-f]{40,64}$/.test(sha)) return "";
  return (await git(repo, "cat-file", "blob", `${sha}:${file}`)).split("\n").slice(Math.max(0, line - 4), line).join("\n");
}

export function find(repo) {
  repo = String(repo).trim().replace(/^~(?=$|[\\/])/, os.homedir());
  return git(repo, "rev-parse", "--show-toplevel").catch((err) => {
    if (err instanceof Odd) throw err;
    throw new Error(`${repo} isn't a git repo. Run git init there first, or pick another folder.`);
  });
}

export async function current(repo) {
  if (!(await yes(repo, "rev-parse", "--verify", "-q", "HEAD"))) throw new Error("This repo has no commits yet, and a branch needs one to start from. Make a first commit, then try again.");
  return head(repo);
}

const steps = [["MERGE_HEAD", "merge"], ["CHERRY_PICK_HEAD", "cherry-pick"], ["REVERT_HEAD", "revert"], ["rebase-merge", "rebase"], ["rebase-apply", "rebase"]];

// a merge here ran git merge --abort on the one you were in the middle of
async function rested(repo) {
  const dot = await git(repo, "rev-parse", "--absolute-git-dir");
  const [, what] = steps.find(([f]) => fs.existsSync(path.join(dot, f))) || [];
  if (what) throw new Error(`Your repo is in the middle of a ${what}. Finish it or run git ${what} --abort, then try again.`);
}

async function head(repo, want) {
  // rev-parse says heads/main when a tag is called main too
  const now = (await git(repo, "symbolic-ref", "-q", "HEAD").catch(() => "HEAD")).replace(/^refs\/heads\//, "");
  if (want || now === "HEAD") await rested(repo);
  if (now === "HEAD") throw new Error(`Your repo has no branch checked out. Switch it to ${want || "one"} first, then try again.`);
  if (want && now !== want) throw new Error(`Your repo is on ${now}, not ${want}. Switch it back to ${want} first.`);
  return now;
}

// what's gone, before git says it in its own words
export async function lacks({ repo, base, branch }) {
  if (!fs.existsSync(repo)) return `${repo} is gone or has a new name, and ${branch} is in there. Put it back, then try again.`;
  for (const b of [branch, base]) if (!(await has(repo, b))) return `There's no ${b} branch in ${repo} anymore. If it has a new name, give it the old one back, then try again.`;
  if (!(await yes(repo, "merge-base", `refs/heads/${branch}`, `refs/heads/${base}`))) return `${branch} and ${base} have no commit in common anymore, so mun can't compare or merge them. That happens when the first commit was written again, like with git commit --amend.`;
  return "";
}

export async function told({ git: at }, fn) {
  try {
    return await fn();
  } catch (err) {
    const gone = at && (await lacks(at).catch(() => ""));
    throw gone ? new Error(gone) : err;
  }
}

// two merges at once in one repo left main's new file deleted in the folder
const waits = new Map();
export function inLine(repo, fn) {
  const mine = (waits.get(repo) || Promise.resolve()).then(fn, fn);
  waits.set(repo, mine);
  const done = () => waits.get(repo) === mine && waits.delete(repo);
  mine.then(done, done);
  return mine;
}

async function trees(top) {
  const list = () => git(top, "worktree", "list", "--porcelain");
  const gone = [...(await list()).matchAll(/^worktree (.+)$/gm)].map(([, dir]) => dir).filter((dir) => !fs.existsSync(dir) && under(path.join(home, "worktrees"), dir));
  for (const dir of gone) await git(top, "worktree", "remove", "--force", dir).catch(() => {});
  return (await list()).split("\n");
}

// a hook of the repo that fails after the checkout, like the one from LFS without git-lfs, left the folder there and no agent
async function grow(repo, dir, ...how) {
  const from = how.pop();
  await git(repo, "worktree", "add", ...how, dir, from).catch(async (err) => {
    if (/^(?:fatal|error): /m.test(err.text || "fatal: ") || !(await yes(dir, "diff", "--cached", "--quiet", "HEAD"))) throw err;
  });
}

export async function setup(agent, repo, from, name, keep) {
  const top = await find(repo);
  const base = from || (await current(top));
  await Promise.all(leaving);
  // on windows git couldn't make three folders of one repo at once
  return inLine(top, async () => {
    const branch = await free(top, name ? await named(name) : keep || branchFor(agent.name), !name);
    const dir = path.join(home, "worktrees", agent.id);
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    const old = (await has(top, branch)) && (await since(top, `refs/heads/${base}`, branch));
    if (old !== false) await grow(top, dir, branch);
    else await grow(top, dir, "--no-track", "-b", branch, `refs/heads/${base}`);
    return { repo: top, base, branch, dir: fs.realpathSync(dir), old: old || 0 };
  });
}

export async function genuine(agent) {
  if (!fs.existsSync(agent.folder)) throw new Error(`${agent.name}'s folder is gone, but ${agent.git.branch} still has its work. Send ${agent.name} a message, and mun makes the folder again.`);
  const dot = path.join(agent.folder, ".git");
  const stat = fs.lstatSync(dot, { throwIfNoEntry: false });
  const to = stat?.isFile() && /^gitdir: (.+)$/m.exec(fs.readFileSync(dot, "utf8"))?.[1].trim();
  const common = await git(agent.git.repo, "rev-parse", "--path-format=absolute", "--git-common-dir");
  const rel = to && fs.existsSync(to) ? path.relative(fs.realpathSync(path.join(common, "worktrees")), fs.realpathSync(to)) : "..";
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || rel.includes(path.sep)) throw new Error(`${agent.name}'s .git file was changed, so mun left it alone. Put the branch back with git worktree repair in your repo.`);
}

async function leave(dir) {
  const own = await git(dir, "config", "--type=path", "core.excludesFile").catch(() => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "git", "ignore"));
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "");
  const file = path.join(home, "git-ignore");
  const text = [read(path.resolve(dir, own)), ...ignores, ""].join("\n");
  if (read(file) !== text) write(file, text);
  return [...safe(), "-c", `core.excludesFile=${file}`];
}

async function save(agent, message, dirty) {
  const changed = dirty ?? await git(agent.folder, ...safe(), "diff", "--cached", "--quiet").then(() => false, () => true);
  if (changed) await git(agent.folder, ...safe(), "-c", `user.name=${agent.name} (mun)`, "-c", "user.email=agent@mun.local", "commit", "-q", "--no-verify", "--no-gpg-sign", "-m", message);
  return changed;
}

export async function tidy(agent) {
  const { folder } = agent;
  await genuine(agent);
  const log = await git(folder, "log", "--author=agent@mun.local", "--diff-filter=A", "--no-renames", "--name-only", "--format=", "-z", `refs/heads/${agent.git.base}..HEAD`).catch(() => "");
  const all = log.split("\0").filter(junkIn);
  const here = all.length && new Set((await git(folder, "ls-files", "-z")).split("\0"));
  const old = all.filter((f) => here.has(f));
  if (!old.length) return false;
  await feed(folder, [...safe(), "update-index", "-z", "--force-remove", "--stdin"], old.join("\0") + "\0");
  return save(agent, `delete ${[...new Set(old.map(junkIn))].join(", ")}`);
}

const print = (full) => JSON.stringify(mark(full));

// what mun or a setup command put there isn't the agent's work
async function own({ folder, ready }) {
  const put = ready?.find((x) => x.folder === folder);
  const made = (put?.made || []).filter(([p, was]) => !was || was === print(path.join(folder, p))).map(([p]) => p);
  const all = [...(put?.files || []), ...made].map((p) => p.replace(/\/$/, ""));
  // git add fails when it's told to skip a file it ignores anyway
  const skip = all.length ? new Set((await feed(folder, ["check-ignore", "-z", "--stdin"], all.join("\0")).catch(() => "")).split("\0")) : new Set();
  return ["--", ".", ...all.filter((p) => !skip.has(p)).map((p) => `:(exclude,literal)${p}`)];
}

export async function made(folder) {
  const out = await git(folder, ...safe(), "status", "--porcelain", "--ignore-submodules=dirty", "--no-renames", "-z").catch(() => "");
  return out.split("\0").filter(Boolean).slice(0, 1000).map((l) => l.trimStart().replace(/^\S+\s+/, "")).map((p) => [p, p.endsWith("/") ? "" : print(path.join(folder, p))]);
}

const kept = new Map();
export const keptOut = (folder) => kept.get(folder) || [];

async function leaks(folder) {
  if (!env.list().length) return [];
  const out = [];
  for (const f of (await git(folder, ...safe(), "diff", "--cached", "--name-only", "--no-renames", "--diff-filter=d", "-z")).split("\0").filter(Boolean)) {
    const show = (at) => run("git", ["-C", folder, "cat-file", "blob", `${at}:${f}`], { encoding: "buffer", maxBuffer: 50e6 }).then((r) => r.stdout, () => Buffer.alloc(0));
    const now = await show("");
    if (env.brought(path.join(folder, f)) || (env.has(now) && env.added(now, await show("HEAD")))) out.push(f);
  }
  return out;
}

function twin(from, to, flag = 0) {
  const { mtimeMs } = fs.statSync(from);
  fs.copyFileSync(from, to, flag);
  fs.utimesSync(to, Math.floor(mtimeMs / 1000), Math.floor(mtimeMs / 1000));
}

// git add looks into a repo inside the folder with the filters of that repo, and an agent can write those
async function stage(agent) {
  const { folder } = agent;
  const index = await git(folder, "rev-parse", "--path-format=absolute", "--git-path", "index");
  const mine = path.join(home, `index-${newId()}`);
  const env = { GIT_INDEX_FILE: mine };
  try {
    if (fs.existsSync(index)) twin(index, mine);
    const inner = (await git(folder, { env }, ...safe(), "ls-files", "-s", "-z")).split("\0").filter((l) => l.startsWith("160000")).map((l) => l.slice(l.indexOf("\t") + 1));
    const [at, what] = [await leave(folder), [...(await own(agent)), ...inner.map((p) => `:(exclude,literal)${p}`)]];
    await git(folder, { env }, ...at, "add", "-A", ...what).catch((err) => {
      if (!/sparse/i.test(err.text)) throw err;
      return git(folder, { env }, ...at, "add", "-A", "--sparse", ...what);
    });
    if (inner.length) await feed(folder, [...safe(), "update-index", "-z", "--add", "--remove", "--stdin"], inner.join("\0") + "\0", env);
    twin(mine, `${index}.lock`, fs.constants.COPYFILE_EXCL);
    try {
      fs.renameSync(`${index}.lock`, index);
    } catch (err) {
      fs.rmSync(`${index}.lock`, { force: true });
      throw err;
    }
  } finally {
    fs.rmSync(mine, { force: true });
  }
}

const fold = (p) => (process.platform === "linux" ? p : p.normalize().toLowerCase());
const blobSha = (data, kind) => crypto.createHash(kind).update(`blob ${data.length}\0`).update(data).digest("hex");
const rows = (text) => new Map(text.split("\0").filter(Boolean).map((l) => [l.slice(l.indexOf("\t") + 1), l.slice(0, l.indexOf("\t")).split(" ")]));

const upTo = new Map();

// what mun saw the agent change since the last commit, and when its commands ran
function did({ id, folder }, head, { files = [], from }) {
  const seen = new Map(files.map((f) => [fold(f), {}]));
  const spans = from ? [[from, Infinity]] : [];
  const last = upTo.get(folder);
  // git's time has no milliseconds, so after a restart a change from that second can be in the commit already
  const since = last ?? head;
  for (const c of changes(id)) {
    if (last ? c.at <= since && !(c.undone > since) : c.at < since && !(c.undone >= since)) continue;
    for (const f of c.files) if (!seen.has(fold(f.path))) seen.set(fold(f.path), c.undone || (!last && c.at < since + 1000) ? {} : { before: f.before });
    if (c.tool === "run_command") spans.push([c.from || c.at, c.at]);
  }
  return { seen, spans };
}

// what you changed yourself in its folder goes in under your name, before the agent's part
async function byHand(agent, step) {
  const { folder } = agent;
  const [raw, half, last] = await Promise.all([
    git(folder, ...safe(), "diff", "--cached", "--raw", "--no-abbrev", "--no-renames", "--ignore-submodules=dirty", "-z"),
    git(folder, "rev-parse", "--path-format=absolute", "--git-path", "MERGE_HEAD"),
    git(folder, "log", "-1", "--no-show-signature", "--format=%H %ct"),
  ]);
  const got = raw.split("\0").filter(Boolean);
  const all = Array.from({ length: got.length / 2 }, (_, i) => {
    const [mode, , sha, , how] = got[i * 2].slice(1).split(" ");
    return { how, mode, sha, path: got[i * 2 + 1] };
  });
  if (!all.length) return { news: false };
  if (fs.existsSync(half)) return {};
  const [head, at] = last.split(" ");
  const { seen, spans } = did(agent, Number(at) * 1000, step);
  const mine = [];
  const mixed = [];
  for (const f of all) {
    const full = path.join(folder, f.path);
    const known = seen.get(fold(full));
    if (known) {
      if (f.how !== "D" && known.before?.length === 64) mixed.push({ ...f, was: known.before, full });
      continue;
    }
    const stat = fs.lstatSync(full, { throwIfNoEntry: false });
    if (stat ? spans.some(([a, b]) => stat.mtimeMs >= a - 1000 && stat.mtimeMs <= b + 1000) : step.from) continue;
    if (f.how === "A" && holding(agent.id)) continue;
    mine.push(f);
  }
  const put = [];
  for (const f of mixed) {
    const [mode, sha] = f.how === "A" ? ["100644"] : [f.mode, f.sha];
    const data = held(agent.id, f.was, f.full);
    if (!data || env.has(data) || !["100644", "100755"].includes(mode) || blobSha(data, head.length > 40 ? "sha256" : "sha1") === sha) continue;
    const now = (await feed(folder, [...safe(), "hash-object", "-w", "--stdin", `--path=${f.path}`], data)).trim();
    if (now !== sha) put.push([f.path, `${mode} ${now} 0`]);
  }
  if (!mine.length && !put.length) return { news: true };
  const index = rows(mine.length ? await git(folder, { env: { GIT_LITERAL_PATHSPECS: "1" } }, "ls-files", "-s", "-z") : "");
  for (const f of mine) put.push([f.path, index.has(f.path) ? index.get(f.path).join(" ") : `0 ${"0".repeat(head.length)}`]);
  const side = { GIT_INDEX_FILE: path.join(home, `index-${newId()}`) };
  try {
    await git(folder, { env: side }, "read-tree", "HEAD");
    await feed(folder, ["update-index", "-z", "--index-info"], put.map(([f, x]) => `${x}\t${f}\0`).join(""), side);
    const tree = await git(folder, { env: side }, "write-tree");
    const [, name = "mun", email = "agent@mun.local"] = /^(.*) <(.*)> \d+ \S+$/.exec(await git(folder, "var", "GIT_AUTHOR_IDENT").catch(() => "")) || [];
    const names = put.map(([f]) => f);
    const who = { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: "mun", GIT_COMMITTER_EMAIL: "agent@mun.local" };
    const now = await git(folder, { env: who }, "commit-tree", tree, "-p", head, "-m", `edit ${some(names)} by hand`);
    await git(folder, "update-ref", "-m", "by hand", "HEAD", now, head);
  } finally {
    fs.rmSync(side.GIT_INDEX_FILE, { force: true });
  }
  return { yours: true };
}

export const commit = (agent, message, step) => sure(agent, () => put(agent, message, step));

async function put(agent, message, step = {}) {
  const { folder } = agent;
  await genuine(agent);
  if ((await halfway(folder)).length) return false;
  await tidy(agent);
  await stage(agent);
  const left = await leaks(folder);
  if (left.length) await feed(folder, ["--literal-pathspecs", ...safe(), "reset", "-q", "--pathspec-from-file=-", "--pathspec-file-nul"], left.join("\0"));
  kept.set(folder, left);
  const now = changes(agent.id).at(-1)?.at;
  const { yours = false, news: dirty } = await byHand(agent, step);
  const news = await save(agent, message, dirty);
  if (now) upTo.set(folder, now);
  return news || yours;
}

export async function undone(files, how = "undo") {
  for (const a of listAgents().flatMap(eachRepo)) if (a.git && files.some((f) => under(a.folder, f.path)) && (await commit(a, how, { files: files.map((f) => f.path) }).catch(() => false))) send({ op: "git", agentId: a.id });
}

export async function loose(agent) {
  await genuine(agent);
  const out = await git(agent.folder, ...(await leave(agent.folder)), "status", "--porcelain", "--ignore-submodules=dirty", ...(await own(agent)));
  return out ? out.split("\n").length : 0;
}

export async function mine(agent) {
  await genuine(agent);
  const out = await git(agent.folder, ...(await leave(agent.folder)), "status", "--porcelain", "-z", "-uall", "--no-renames", "--ignore-submodules=dirty", ...(await own(agent)));
  const kept = new Set(keptOut(agent.folder));
  return out.split("\0").filter(Boolean).map((l) => /^\s*(\S+)\s([^]+)$/.exec(l)).map(([, how, file]) => ({ path: file, how: how.includes("D") ? "gone" : /[?A]/.test(how) ? "add" : "edit" })).filter((f) => !kept.has(f.path));
}

// git turns some files into something else when it saves them, and LFS only keeps a pointer there
export const filter = async (dir, file) => /: filter: (.+)$/.exec(await git(dir, ...safe(), "check-attr", "filter", "--", file))[1].replace(/^(?:unspecified|unset|set)$/, "");
export const asSaved = (dir, file) => git(dir, ...safe(), "hash-object", `--path=${file}`, "--", file).catch(() => "");

// cat-file --filters hands the kept form back with some versions of git, so git writes the file out instead
export async function unpacked(dir, file, sha) {
  const at = path.join(home, `index-${newId()}`);
  const env = { GIT_INDEX_FILE: at };
  const to = `${at}-files`;
  try {
    await git(dir, { env }, "update-index", "--add", "--cacheinfo", `100644,${sha},${file}`);
    await git(dir, { env }, ...safe(), "checkout-index", `--prefix=${to.replaceAll("\\", "/")}/`, "--", file);
    return fs.readFileSync(path.join(to, file));
  } finally {
    for (const f of [at, to]) fs.rmSync(f, { recursive: true, force: true });
  }
}

export async function ignored({ folder }, files) {
  if (!files.length) return new Set();
  return new Set((await feed(folder, [...(await leave(folder)), "check-ignore", "-z", "--stdin"], files.join("\0")).catch(() => "")).split("\0").filter(Boolean));
}

export async function info(agent) {
  const { repo, base, branch, pr, issue, up } = agent.git;
  const own = [`${base}..${branch}`, ...(up ? [`^${up}`] : [])];
  const log = await git(repo, "log", "--format=%h%x09%ct%x09%s", ...own, "-n", "20");
  const ahead = Number(await git(repo, "rev-list", "--count", ...own));
  const behind = Number(await git(repo, "rev-list", "--count", `${branch}..${base}`));
  return { repo, base, branch, pr, issue, ahead, behind, commits: log ? log.split("\n").map((l) => l.split("\t")).map(([sha, at, ...text]) => ({ sha, text: text.join("\t"), at: Number(at) * 1000 })) : [] };
}

const touches = new Map();

export async function touched({ repo, base, branch, up }) {
  const key = (await git(repo, "rev-parse", `refs/heads/${base}`, `refs/heads/${branch}`)).replace("\n", " ");
  if (!touches.has(key)) {
    if (touches.size > 200) touches.clear();
    const start = await git(repo, "merge-base", `refs/heads/${branch}`, `refs/heads/${base}`, ...(up ? [up] : []));
    touches.set(key, (await git(repo, "diff", "--name-only", "-z", "--no-renames", "--no-ext-diff", start, `refs/heads/${branch}`, "--")).split("\0").filter(Boolean));
  }
  return touches.get(key);
}

// a clean copy of the setup, so nothing in the repo's own git config can run a program or send the code elsewhere
export async function mirror(repo, dir) {
  const ask = async (...args) => (await run("git", ["-C", repo, "rev-parse", ...args])).stdout.trim();
  const at = (name) => ask("--path-format=absolute", "--git-path", name);
  await run("git", ["init", "-q", "--bare", "--template=", `--object-format=${await ask("--show-object-format")}`, dir]);
  fs.mkdirSync(path.join(dir, "objects", "info"), { recursive: true });
  fs.writeFileSync(path.join(dir, "objects", "info", "alternates"), (await at("objects")).replaceAll("\\", "/") + "\n");
  const cut = await at("shallow");
  if (fs.existsSync(cut)) fs.copyFileSync(cut, path.join(dir, "shallow"));
  return dir;
}

const signs = /^(?:<{7}|>{7})(?: |\r?$)/gm;
const torn = (text) => new Set((text.match(signs) || []).map((m) => m[0])).size > 1;
const some = (l) => `${l.slice(0, 3).join(", ")}${l.length > 3 ? ` and ${l.length - 3} more` : ""}`;

// an agent told to fix a clash runs git merge itself, and mun saved the file with git's marks still in it
async function halfway(folder) {
  if (!fs.existsSync(await git(folder, "rev-parse", "--path-format=absolute", "--git-path", "MERGE_HEAD"))) return [];
  const all = new Map();
  for (const l of (await git(folder, ...safe(), "ls-files", "-u", "-z")).split("\0").filter(Boolean)) {
    const [head, file] = [l.slice(0, l.indexOf("\t")).split(" "), l.slice(l.indexOf("\t") + 1)];
    all.set(file, [...(all.get(file) || []), head[2]]);
  }
  return [...all].filter(([file, kinds]) => {
    const full = path.join(folder, file);
    const stat = fs.lstatSync(full, { throwIfNoEntry: false });
    if (!stat?.isFile() || !kinds.includes("2") || !kinds.includes("3")) return true;
    const data = fs.readFileSync(full);
    return data.includes(0) || torn(data.toString("latin1"));
  }).map(([file]) => file);
}

export async function marks(repo, from, sha) {
  const names = (await git(repo, ...safe(), "diff", "--name-only", "--no-renames", "--no-ext-diff", "--no-textconv", "--diff-filter=d", "-G^(<<<<<<<|>>>>>>>)", "-z", `${from}...${sha}`)).split("\0").filter(Boolean);
  const out = [];
  for (const f of names) {
    const read = (at) => git(repo, "cat-file", "blob", `${at}:${f}`).catch(() => "");
    if (torn(await read(sha)) && !torn(await read(await git(repo, "merge-base", from, sha)))) out.push(f);
  }
  return out;
}

export async function calm(agent) {
  const open = await genuine(agent).then(() => halfway(agent.folder), () => []);
  if (open.length) throw new Error(`${agent.name} is in the middle of a merge, and ${some(open)} still ${open.length > 1 ? "have" : "has"} conflicts. Ask ${agent.name} to finish it or to run git merge --abort.`);
}

export async function whole(agent) {
  const { repo, base, branch } = agent.git;
  await calm(agent);
  const bad = await marks(repo, `refs/heads/${base}`, `refs/heads/${branch}`);
  if (bad.length) throw new Error(`${some(bad)} on ${branch} still ${bad.length > 1 ? "have" : "has"} conflict marks like <<<<<<< in ${bad.length > 1 ? "them" : "it"}. Ask ${agent.name} to finish ${bad.length > 1 ? "them" : "it"} first.`);
}

// moves an agent's branch and folder, or stops when something there would be lost
export async function jump(agent, from, to) {
  await genuine(agent);
  if ((await git(agent.folder, "rev-parse", "HEAD")) !== from) throw new Error(`${agent.name}'s branch moved.`);
  await git(agent.folder, ...safe(), "reset", "-q", "--keep", to);
}

export async function rewind(agent, to) {
  const { repo, base } = agent.git;
  await head(repo, base);
  const loose = (await git(repo, ...safe(), "diff", "--name-only", "--no-renames", "-z", "HEAD")).split("\0").filter(Boolean);
  const yours = await covered(repo, to);
  if (yours.length) throw new Error(`${some(yours)} in ${repo} ${yours.length > 1 ? "aren't" : "isn't"} saved in git, and ${yours.length > 1 ? "they'd" : "it'd"} be lost, so ${base} stays as it is. Move ${yours.length > 1 ? "them" : "it"} first.`);
  await noted(agent, { to, loose }, () => git(repo, ...safe(), "reset", "-q", "--keep", to)).catch((err) => {
    if (err.lock) throw err;
    throw new Error(`Files from this merge have changes in ${repo} that aren't committed, so ${base} stays as it is. Commit or stash them first.`);
  });
}

export async function forward(agent, to, loose) {
  const { repo, base } = agent.git;
  const same = (l) => `${some(l)} in your repo ${l.length > 1 ? "aren't" : "isn't"} saved in git, and the merge has ${l.length > 1 ? "files" : "a file"} with the same name, so nothing was merged. Commit or move yours first.`;
  const mine = await covered(repo, to);
  if (mine.length) throw new Error(same(mine));
  await noted(agent, { to, loose }, () => git(repo, { env: { LC_ALL: "C" } }, "merge", "-q", "--ff-only", to)).catch((err) => {
    if (err.lock) throw err;
    const yours = inWay(err);
    if (/Not possible to fast-forward/.test(err.text)) throw new Error(`${base} got a new commit while mun was merging, so nothing was merged. Try again.`);
    throw new Error(yours.length ? same(yours) : `Git couldn't add the commit to ${base}, so nothing was merged: ${err.message}`);
  });
}

const inWay = (err) => (/overwritten by merge|would lose untracked files/.test(err.text) ? [...err.text.matchAll(/^\t(.+)$/gm)].map((m) => m[1]) : []);

// git writes over a file it ignores and says nothing
async function covered(repo, to, only) {
  const added = (await git(repo, "diff", "--name-only", "-z", "--no-renames", "--no-ext-diff", "--diff-filter=A", "HEAD", to)).split("\0").filter((f) => f && (!only || only.has(f)));
  const near = new Set();
  for (const f of added) {
    const parts = f.split("/");
    for (let n = 1; n <= parts.length; n++) {
      const at = parts.slice(0, n).join("/");
      const stat = lstat(path.join(repo, at));
      if (!stat) break;
      if (stat.isDirectory() && n < parts.length) continue;
      near.add(at);
      break;
    }
  }
  if (!near.size) return [];
  const tracked = (await git(repo, "ls-files", "-z")).split("\0").map(fold);
  const files = new Set(tracked);
  const out = [];
  for (const f of near) {
    if (lstat(path.join(repo, f)).isDirectory()) {
      if (await git(repo, "--literal-pathspecs", "ls-files", "--others", "-z", "--", f)) out.push(f);
    } else if (!files.has(fold(f)) && !(await twins(repo, f, to))) out.push(f);
  }
  return out;
}

const twins = async (repo, f, to) => {
  const [mine, theirs] = await Promise.all([git(repo, ...safe(), "hash-object", "--", f), git(repo, "rev-parse", "-q", "--verify", `${to}:${f}`)].map((x) => x.catch(() => "")));
  return !!mine && mine === theirs;
};

// your own loose changes can stay when the branch doesn't touch those files
export async function mergeable({ git: { repo, base, branch, up } }) {
  await head(repo, base);
  const loose = (await git(repo, "status", "--porcelain=v2", "-z", "--no-renames", "--ignore-submodules=dirty", "--untracked-files=no")).split("\0").filter(Boolean);
  if (!loose.length) return [];
  if (loose.some((l) => !l.startsWith("1 ."))) throw new Error(`${base} has changes that aren't committed. Commit or stash them first.`);
  const theirs = new Set(await touched({ repo, base, branch, up }));
  const yours = loose.map((l) => l.split(" ").slice(8).join(" "));
  const both = yours.filter((f) => theirs.has(f));
  if (both.length) throw new Error(`${some(both)} in your repo ${both.length > 1 ? "have" : "has"} changes that aren't committed, and ${branch} changes ${both.length > 1 ? "them" : "it"} too. Commit or stash yours first.`);
  return yours;
}

export async function merge(agent) {
  const { repo, base, branch } = agent.git;
  await commit(agent, "last changes").catch((err) => {
    throw new Error(`mun couldn't put ${agent.name}'s newest changes on ${branch}, so nothing was merged. ${err.message}`);
  });
  const loose = await mergeable(agent);
  await whole(agent);
  const inYours = (l) => `${some(l)} in your repo ${l.length > 1 ? "aren't" : "isn't"} saved in git, and ${branch} has ${l.length > 1 ? "files" : "a file"} with the same name, so nothing was merged. Commit or move yours first.`;
  const from = `refs/heads/${branch}`;
  const mine = await covered(repo, from, new Set(await touched(agent.git)));
  if (mine.length) throw new Error(inYours(mine));
  try {
    await noted(agent, { loose }, () => git(repo, { env: { LC_ALL: "C" } }, "merge", "--no-ff", "-m", `Merge ${branch}`, from));
  } catch (err) {
    if (err.lock) throw err;
    const own = await halfOf(repo, from);
    const clash = own && (await git(repo, "diff", "--name-only", "--diff-filter=U").catch(() => ""));
    if (own) await git(repo, "merge", "--abort").catch(() => {});
    if (/auto-detect|empty ident|no (name|email) was given/i.test(err.message)) throw new Error(`Git doesn't know your name and email in ${repo}, so nothing was merged. Run git config user.name "Your Name" and git config user.email you@example.com there, then try again.`);
    const yours = inWay(err);
    if (yours.length) throw new Error(inYours(yours));
    if (!clash) throw new Error(`Git couldn't merge ${branch} into ${base}, so nothing was merged: ${err.message}`);
    throw new Error(`${branch} conflicts with ${base}, so nothing was merged. Press Fix Conflicts, and ${agent.name} sorts it out on a copy first.`);
  }
  return info(agent);
}

const halfOf = async (repo, to) => {
  const [a, b] = await Promise.all(["MERGE_HEAD", `${to}^{commit}`].map((x) => git(repo, "rev-parse", "-q", "--verify", x).catch(() => "")));
  return !!a && a === b;
};

// merges mun closed in the middle of
const halves = path.join(home, "merging.json");

function begin(x) {
  const one = { ...x, at: Date.now() };
  const rest = () => read(halves, []).filter((o) => o.repo !== x.repo);
  keep(halves, JSON.stringify([...rest(), one]));
  return () => keep(halves, JSON.stringify(rest()));
}

async function noted({ git: { repo, base, branch } }, more, fn) {
  const lock = path.join(await git(repo, "rev-parse", "--absolute-git-dir"), "index.lock");
  for (let n = 0; Date.now() - bornAt(lock) < OLD && n < 10; n++) await pause(200);
  if (fs.existsSync(lock)) throw Object.assign(new Error(`Git is busy in ${repo}, or a Git command was stopped halfway there, so nothing was merged. If nothing else is using it, delete ${lock} and merge again.`), { lock });
  const note = begin({ repo, base, branch, head: await git(repo, "rev-parse", "HEAD"), ...more });
  try {
    return await fn();
  } finally {
    note();
  }
}

async function back({ repo, head, branch, to = `refs/heads/${branch}`, loose = [] }) {
  const dot = await git(repo, "rev-parse", "--absolute-git-dir");
  const lock = path.join(dot, "index.lock");
  for (let n = 0; bornAt(lock) > opened && n < OLD / 200; n++) await pause(200);
  fs.rmSync(lock, { force: true });
  if ((await git(repo, "rev-parse", "HEAD")) !== head) return "";
  if (fs.existsSync(path.join(dot, "MERGE_HEAD"))) return (await halfOf(repo, to)) ? git(repo, "merge", "--abort") : "";
  const changed = (await git(repo, ...safe(), "diff", "--name-only", "--no-renames", "-z", "HEAD")).split("\0").filter((f) => f && !loose.includes(f));
  for (const f of changed) {
    const now = fs.existsSync(path.join(repo, f)) ? await git(repo, "hash-object", "--", f) : "";
    if (now !== (await git(repo, "rev-parse", "-q", "--verify", `${to}:${f}`).catch(() => ""))) throw new Error(`${f} is not what either side has`);
  }
  if (changed.length && !loose.length) await git(repo, "reset", "--hard", "-q", "HEAD");
  else for (const f of changed) await git(repo, "--literal-pathspecs", "restore", "--source=HEAD", "--staged", "--worktree", "--", f);
  const added = (await git(repo, ...safe(), "diff", "--name-only", "--no-renames", "--diff-filter=A", "-z", "HEAD", to)).split("\0").filter((f) => f && fs.existsSync(path.join(repo, f)));
  for (const f of added) if ((await git(repo, "hash-object", "--", f)) === (await git(repo, "rev-parse", `${to}:${f}`))) fs.rmSync(path.join(repo, f));
}

export async function mend(tell) {
  for (const x of read(halves, [])) await back(x).then(() => "", () => `mun closed while it merged ${x.branch} into ${x.base}. Look at git status in ${x.repo} before you go on.`).then((t) => t && tell(t));
  if (fs.existsSync(halves)) fs.rmSync(halves);
  await strays();
}

// an agent you deleted right before a crash still had its last changes only in its folder
async function strays() {
  const all = path.join(home, "worktrees");
  if (!fs.existsSync(all) || wasHurt(path.join(home, "agents.json"))) return;
  const used = new Set(listAgents().flatMap(eachRepo).filter((a) => a.git).map((a) => path.basename(a.folder)));
  for (const d of fs.readdirSync(all).filter((d) => !used.has(d))) {
    const folder = path.join(all, d);
    const at = await git(folder, "rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir", "--abbrev-ref", "HEAD").catch(() => "");
    const [dir, common, branch] = at.split("\n");
    // a copy that was cut off while git made it would be saved as if every missing file was deleted
    if (!branch || !fs.existsSync(path.join(dir, "index")) || fs.existsSync(path.join(dir, "index.lock"))) continue;
    await away({ id: d, name: "mun", folder, git: { repo: common, base: branch, branch } }).catch(() => {});
  }
}

export async function join(agent, from, sha, there) {
  const { folder, name } = agent;
  const { branch } = agent.git;
  await genuine(agent);
  const at = [...safe(), "-c", `user.name=${name} (mun)`, "-c", "user.email=agent@mun.local"];
  await git(folder, ...at, "-c", "protocol.file.allow=always", "fetch", "-q", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", from, "refs/there");
  try {
    await sure(agent, () => git(folder, { env: { LC_ALL: "C" } }, ...at, "merge", "-q", "--ff", "--no-verify", "--no-gpg-sign", "-m", `Merge ${branch} from ${there}`, sha));
  } catch (err) {
    const loose = inWay(err);
    if (loose.length) throw new Error(`${some(loose)} in ${name}'s folder ${loose.length > 1 ? "have" : "has"} changes that aren't on ${branch} yet, so nothing changed here. Ask ${name} to look at ${loose.length > 1 ? "them" : "it"} first.`);
    const clash = (await git(folder, ...at, "diff", "--name-only", "--diff-filter=U").catch(() => "")).split("\n").join(", ");
    await git(folder, ...at, "merge", "--abort").catch(() => {});
    throw Object.assign(new Error(clash ? `The commits on ${there} clash with ${name}'s work in ${clash}, so nothing changed here.` : `Git couldn't add them, so nothing changed here: ${err.message}`), { clash: !!clash });
  }
}

const caught = new Set();

function sweep(folder) {
  const file = path.join(folder, ".git", "commondir");
  if (!fs.lstatSync(path.dirname(file), { throwIfNoEntry: false })?.isDirectory() || !fs.lstatSync(file, { throwIfNoEntry: false })) return false;
  fs.rmSync(file, { recursive: true, force: true, maxRetries: 3 });
  return true;
}

// a program left running in a box can put it back after its command ends. an open watch on windows would stop you from moving the folder
export function lookout(folder, found) {
  const dot = path.join(folder, ".git");
  if (process.platform === "win32" || !fs.lstatSync(dot, { throwIfNoEntry: false })?.isDirectory()) return null;
  const check = () => {
    try {
      if (!sweep(folder)) return;
      caught.add(folder);
      found();
    } catch {}
  };
  try {
    const eye = fs.watch(dot, check);
    eye.on("error", () => {});
    return eye.unref();
  } catch {
    return null;
  }
}

export function swept(folder) {
  const cut = clean(folder);
  if (!sweep(folder) && !caught.has(folder)) return cut;
  caught.delete(folder);
  return cut + "\n[mun] mun removed .git/commondir, because a repo in your folder doesn't need it.";
}

// a full copy with no way back, because a worktree or a remote would let a racing agent change your real repo
export async function fork(from, to, agent) {
  const dot = path.join(from, ".git");
  if (agent) await genuine(agent);
  else if (!fs.lstatSync(dot, { throwIfNoEntry: false })?.isDirectory() || ["commondir", "objects/info/alternates"].some((f) => fs.existsSync(path.join(dot, f)))) return false;
  const repo = path.join(to, ".git");
  try {
    fs.mkdirSync(to, { recursive: true });
    await git(to, ...safe(), "clone", "-q", "--bare", "--no-hardlinks", "--template=", from, repo);
    const at = ["--git-dir", repo];
    await git(to, ...at, "rev-parse", "--verify", "HEAD");
    for (const r of (await git(to, ...at, "remote")).split("\n").filter(Boolean)) await git(to, ...at, "remote", "remove", r);
    await git(to, ...at, "config", "core.bare", "false");
    return repo;
  } catch {
    fs.rmSync(repo, { recursive: true, force: true });
    return false;
  }
}

export async function index(dir) {
  await git(dir, ...safe(), "reset", "-q");
}

const leaving = new Set();

export function drop(agent, left) {
  const end = away(agent, left).finally(() => leaving.delete(end));
  leaving.add(end);
  return end;
}

// archive
const ours = (dir) => under(path.join(home, "worktrees"), dir);

async function inner(folder) {
  const links = (await git(folder, ...safe(), "ls-files", "-z", "--stage")).split("\0").filter((l) => l.startsWith("160000 ")).map((l) => l.slice(l.indexOf("\t") + 1));
  const known = links.length ? await git(folder, ...safe(), "config", "-z", "--file", ".gitmodules", "--get-regexp", "\\.path$").then((t) => t.split("\0").map((l) => l.slice(l.indexOf("\n") + 1)), () => []) : [];
  return { own: links.filter((f) => !known.includes(f)), subs: links.filter((f) => known.includes(f)) };
}

// what an agent writes in a submodule is on no branch of yours
export async function apart({ folder }, subs) {
  const out = [];
  if (!fs.existsSync(path.join(folder, ".gitmodules"))) return out;
  for (const sub of subs || (await inner(folder)).subs) {
    const at = path.join(folder, sub);
    if (!lstat(at)?.isDirectory()) continue;
    // its settings are the agent's to write, wherever its .git points
    const changed = async () => (await git(at, ...(await tame(at, true)), "status", "--porcelain", "-z", "-uall", "--no-renames", "--ignore-submodules=all")).split("\0").filter(Boolean).map((l) => l.trimStart().replace(/^\S+\s+/, ""));
    const names = fs.existsSync(path.join(at, ".git")) ? await changed().catch(() => []) : fs.readdirSync(at);
    for (const f of names) out.push(`${sub}/${f}`);
  }
  return out;
}

export async function unsaved(agent) {
  if (!fs.existsSync(agent.folder)) return [];
  const list = async (...args) => (await git(agent.folder, ...(await leave(agent.folder)), "ls-files", "-z", "--others", "--directory", "--no-empty-directory", ...args)).split("\0").filter(Boolean);
  const { own, subs } = await inner(agent.folder);
  return [...own.filter((f) => fs.existsSync(path.join(agent.folder, f, ".git"))).map((f) => `${f}/`), ...(await apart(agent, subs)), ...(await list("--exclude-standard")), ...(await list("--ignored", "--exclude-standard"))];
}

export async function unseat({ folder, git: { repo } }) {
  if (!ours(folder)) return;
  await git(repo, "worktree", "remove", "--force", folder).catch(() => {});
  await clear(folder);
}

export async function seat({ name, folder, git: { repo, base, branch } }) {
  if (!fs.existsSync(repo)) throw new Error(`${repo} is gone, and ${name}'s branch was in there. Put the repo back first.`);
  if (fs.existsSync(path.join(folder, ".git"))) return "";
  await git(repo, "worktree", "prune");
  if (await has(repo, branch)) {
    if ((await trees(repo)).includes(`branch refs/heads/${branch}`)) throw new Error(`${branch} is open in another folder. Switch that one to another branch first.`);
    await grow(repo, folder, branch);
    return "";
  }
  await grow(repo, folder, "--no-track", "-b", branch, `refs/heads/${base}`);
  return `${branch} was gone from the repo, so ${name} starts again from ${base}.`;
}

async function away(agent, left) {
  await left;
  if (fs.existsSync(agent.folder) && !(await commit(agent, "last changes").then(() => true, () => false))) return;
  const { repo, base, branch } = agent.git;
  await git(repo, "worktree", "remove", "--force", agent.folder).catch(() => {});
  // you named the others yourself, and one left over from a crash has no base to compare with
  if (base !== branch && branch.startsWith("mun/") && (await holds(repo, base, `refs/heads/${branch}`).catch(() => false))) await git(repo, "branch", "-D", branch).catch(() => {});
}
