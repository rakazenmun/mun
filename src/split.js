import fs from "node:fs";
import path from "node:path";
import { home, newId } from "./store.js";
import { git, feed, blob, tip } from "./git.js";
import * as leftover from "./leftover.js";

const MUN = "agent@mun.local";
const zero = (sha) => "0".repeat(sha.length);
const span = ["--no-renames", "--no-ext-diff", "--no-textconv", "--ignore-submodules=dirty"];

export const start = async (repo, base, sha) => git(repo, "merge-base", `refs/heads/${base}`, sha);
const treeIn = (repo, sha) => git(repo, "rev-parse", `${sha}^{tree}`);

// files
async function texts(repo, from, to) {
  const all = await git(repo, "diff", ...span, "--no-color", "-U1", from, to).catch(() => "");
  return `\n${all}`.split(/\n(?=diff --git )/).slice(1);
}

async function heads(repo, files) {
  for (const f of files.filter((f) => f.how === "add" && f.binary && f.size < 3e7).slice(0, 30)) f.head = (await blob(repo, f.sha)).subarray(0, 16);
}

export async function read(repo, from, to) {
  const [raw, nums, diffs] = await Promise.all([git(repo, "diff", ...span, "--raw", "--no-abbrev", "-z", from, to), git(repo, "diff", ...span, "--numstat", "-z", from, to), texts(repo, from, to)]);
  const count = new Map(nums.split("\0").filter(Boolean).map((l) => l.split("\t")).map(([plus, minus, ...name]) => [name.join("\t"), { plus: Number(plus) || 0, minus: Number(minus) || 0, ...(plus === "-" && { binary: true }) }]));
  const parts = raw.split("\0").filter(Boolean);
  const files = Array.from({ length: parts.length / 2 }, (_, i) => {
    const [, mode, , sha, how] = parts[i * 2].split(" ");
    return { path: parts[i * 2 + 1], how: { A: "add", D: "gone" }[how] || "edit", mode, sha, ...count.get(parts[i * 2 + 1]) };
  });
  const here = files.filter((f) => f.how !== "gone" && f.mode !== "160000");
  const sizes = here.length ? (await feed(repo, ["cat-file", "--batch-check=%(objectsize)"], here.map((f) => `${f.sha}\n`).join(""))).split("\n") : [];
  here.forEach((f, i) => (f.size = Number(sizes[i]) || 0));
  await heads(repo, files);
  if (diffs.length === files.length) files.forEach((f, i) => (f.text = diffs[i]));
  for (const f of files) f.keyed = f.how !== "gone" && leftover.keyed((f.text || "").split("\n").filter((l) => l[0] === "+").join("\n"));
  return files;
}

// jobs
const fields = ["%H", "%P", "%ae", "%ce", "%an", "%ad", "%ct", "%T", "%B"];

async function log(repo, from, to) {
  const all = await git(repo, "log", "--reverse", "--topo-order", "--no-show-signature", "--date=raw", `--format=${fields.join("%x00")}%x01`, `${from}..${to}`);
  return all.split("\x01").map((l) => l.replace(/^\n/, "").split("\0")).filter((l) => l.length === fields.length).map(([sha, on, ae, ce, an, ad, ct, tree, body]) => ({ sha, on: on.split(" "), mail: ae, by: ce, name: an, date: ad, at: Number(ct) * 1000, tree, body: body.trim() }));
}

// one commit for each thing you asked, and what was undone again leaves no trace
export async function jobs(repo, from, to, asks = []) {
  const all = await log(repo, from, to);
  if (all.some((c, i) => c.on.length !== 1 || c.on[0] !== (i ? all[i - 1].sha : from))) return null;
  const out = [];
  for (const c of all) {
    const auto = c.by === MUN;
    const hand = auto && c.mail !== MUN;
    const job = auto ? asks.findLastIndex((a) => Math.floor(a.at / 1000) * 1000 <= c.at) : c.sha;
    const [last, before] = [out.at(-1), out.at(-2)];
    const more = { sha: c.sha, tree: c.tree };
    if (last?.hand && !hand && before?.job === job) Object.assign(before, more), out.pop();
    else if (last && last.job === job && !!last.hand === hand) Object.assign(last, more);
    else out.push({ job, hand, ...more, ...(auto ? { ask: asks[job]?.text || "" } : { own: { name: c.name, mail: c.mail, date: c.date }, title: c.body.split("\n")[0], text: c.body.split("\n").slice(1).join("\n").trim() }) });
  }
  let was = await treeIn(repo, from);
  const kept = [];
  for (const g of out) {
    if (g.tree === was) continue;
    g.files = (await git(repo, "diff", ...span, "--name-only", "-z", was, g.tree)).split("\0").filter(Boolean);
    was = g.tree;
    kept.push(g);
  }
  return kept;
}

// look
export async function look(agent, { from, asks = [] } = {}) {
  const { repo, base, branch, ticks = {} } = agent.git;
  const sha = await tip(repo, branch);
  from ||= await start(repo, base, sha);
  const [files, parts, names] = await Promise.all([read(repo, from, sha), jobs(repo, from, sha, asks), git(repo, "ls-tree", "-r", "--name-only", "-z", from)]);
  const tree = leftover.treeOf(names.split("\0").filter(Boolean));
  const own = leftover.wrote(agent.of?.id || agent.id, agent.folder);
  const said = asks.map((a) => a.text).join("\n");
  for (const f of files) {
    f.why = leftover.why(f, { tree, all: files, own, said });
    const kept = ticks[f.path]?.sha === f.sha && ticks[f.path];
    if (kept && !kept.on) f.why ||= "you left it out before";
    f.on = kept ? kept.on : !f.why;
  }
  return { from, sha, files, jobs: parts };
}

export const shown = (f) => ({ path: f.path, how: f.how, plus: f.plus, minus: f.minus, ...(f.binary && { binary: true }), on: f.on, why: f.why });

// what you ticked by hand stays that way for the next merge or pull request
export function ticksOf(files, skip) {
  const out = new Set(skip);
  return Object.fromEntries(files.filter((f) => f.why || out.has(f.path)).map((f) => [f.path, { sha: f.sha, on: !out.has(f.path) }]));
}

// build
export async function without(repo, tree, from, skip) {
  if (!skip.length) return tree;
  const env = { GIT_INDEX_FILE: path.join(home, `index-${newId()}`) };
  const put = skip.length > 50 ? [] : ["--", ...skip];
  try {
    await git(repo, { env }, "read-tree", tree);
    const was = new Map((await git(repo, "ls-tree", "-r", "-z", from, ...put)).split("\0").filter(Boolean).map((l) => [l.slice(l.indexOf("\t") + 1), l.slice(0, l.indexOf("\t"))]));
    await feed(repo, ["update-index", "-z", "--index-info"], skip.map((f) => `${was.get(f)?.replace(/ \w+ /, " ") ?? `0 ${zero(tree)}`}\t${f}\0`).join(""), env);
    return await git(repo, { env }, "write-tree");
  } finally {
    fs.rmSync(env.GIT_INDEX_FILE, { force: true });
  }
}

const nobody = /auto-detect|empty ident|no (name|email) was given/i;

export async function write(repo, tree, on, title, text, own) {
  const signed = (await git(repo, "config", "--type=bool", "commit.gpgsign").catch(() => "")) === "true";
  const env = own ? { GIT_AUTHOR_NAME: own.name, GIT_AUTHOR_EMAIL: own.mail, GIT_AUTHOR_DATE: own.date } : {};
  try {
    return await git(repo, { env }, "commit-tree", ...(signed ? ["-S"] : []), tree, "-p", on, "-m", title, ...(text ? ["-m", text] : []));
  } catch (err) {
    if (nobody.test(err.text)) throw Object.assign(new Error(`Git doesn't know your name and email in ${repo}, so it can't make a commit. Run git config user.name "Your Name" and git config user.email you@example.com there, then try again.`), { nobody: true });
    throw signed ? new Error(`Git couldn't sign the commit: ${err.message}`) : err;
  }
}

export const NONE = "Tick at least one file.";

// commits on top of `on`, one for each step that still changes something
export async function chain(repo, on, steps) {
  let [now, was] = [on, await treeIn(repo, on)];
  for (const s of steps) {
    if (s.tree === was) continue;
    now = await write(repo, s.tree, now, s.title, s.text, s.own);
    was = s.tree;
  }
  if (now === on) throw new Error(NONE);
  return now;
}

export function steps(jobs, titles = []) {
  return jobs.map((g, i) => {
    const title = String(titles[i] ?? g.title ?? "").trim();
    if (!title) throw new Error("Give each commit a title.");
    return { ...g, title };
  });
}
