import fs from "node:fs";
import path from "node:path";
import { isUtf8 } from "node:buffer";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { safe, mirror } from "../git.js";
import { tooled } from "../review.js";
import { straight } from "../undo.js";
import * as parts from "./parts.js";

const run = promisify(execFile);
const BIG = 1e6;
const plain = ["100644", "100755"];
const me = { name: "mun", email: "agent@mun.local" };
const setup = ["-c", "core.sparseCheckout=true", "-c", "core.sparseCheckoutCone=false", "-c", "core.autocrlf=false", "-c", "core.eol=lf", "-c", "merge.conflictStyle=diff3", "-c", "merge.directoryRenames=conflict", "-c", "rerere.enabled=false", "-c", "gc.auto=0", "-c", "maintenance.auto=false", "-c", "color.ui=false", "-c", "log.showSignature=false"];

export async function git(dir, args, { text, raw, who = me } = {}) {
  const env = { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_LFS_SKIP_SMUDGE: "1", GIT_AUTHOR_NAME: who.name, GIT_AUTHOR_EMAIL: who.email, GIT_COMMITTER_NAME: who.name, GIT_COMMITTER_EMAIL: who.email };
  const got = run("git", ["--git-dir", path.join(dir, "git"), "--work-tree", path.join(dir, "files"), ...safe(), ...setup, ...args], { cwd: path.join(dir, "files"), env, maxBuffer: 200e6, timeout: 180000, windowsHide: true, encoding: raw ? "buffer" : "utf8" });
  if (text !== undefined) {
    got.child.stdin.on("error", () => {});
    got.child.stdin.end(text);
  }
  try {
    return (await got).stdout;
  } catch (err) {
    throw Object.assign(new Error(String(err.stderr || err.message).trim().split("\n").pop()), { code: err.code, out: String(err.stdout || "") });
  }
}

const list = (text) => text.split("\0").filter(Boolean);
export const blob = (dir, sha) => git(dir, ["cat-file", "blob", sha], { raw: true });
const line = async (dir, ...args) => (await git(dir, args)).trim();

// git puts the commit or HEAD after the name of a file that's a folder on the other side
const aside = /~(?:HEAD|[0-9a-f]{40,64}|refs_heads_.*)(?:_\d+)?$/;
const plainly = (f) => f.replace(aside, "");

// only says which files clash, without an index or a folder, so a repo with thousands of files takes a moment too
export async function quick(dir, repo, mine, theirs) {
  fs.mkdirSync(path.join(dir, "files"), { recursive: true });
  await mirror(repo, path.join(dir, "git"));
  const start = await line(dir, "merge-base", mine, theirs);
  try {
    const out = await git(dir, [`--attr-source=${mine}`, "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", mine, theirs]);
    return { start, tree: list(out)[0].trim(), files: [] };
  } catch (err) {
    if (err.code !== 1) throw err;
    return { start, files: [...new Set(list(err.out).slice(1).map(plainly))] };
  }
}

// what a merge of both would look like, or nothing when it clashes
export const meld = (dir, mine, theirs) => git(dir, [`--attr-source=${mine}`, "merge-tree", "--write-tree", "--no-messages", mine, theirs]).then((out) => out.trim(), (err) => {
  if (err.code === 1) return "";
  throw err;
});

export async function open(dir, repo, mine) {
  fs.mkdirSync(path.join(dir, "files"), { recursive: true });
  const at = await mirror(repo, path.join(dir, "git"));
  for (const [name, text] of [["sparse-checkout", ".gitattributes\n"], ["attributes", `* conflict-marker-size=${parts.WIDE}\n`]]) {
    fs.mkdirSync(path.join(at, "info"), { recursive: true });
    fs.writeFileSync(path.join(at, "info", name), text);
  }
  await run("git", ["--git-dir", at, "config", "core.bare", "false"]);
  await git(dir, ["update-ref", "--no-deref", "HEAD", mine]);
  await git(dir, ["read-tree", "-m", "-u", "HEAD"]);
}

async function unsettled(dir) {
  const out = new Map();
  for (const l of list(await git(dir, ["ls-files", "-u", "-z"]))) {
    const at = l.indexOf("\t");
    const [mode, sha, n] = l.slice(0, at).split(" ");
    const file = l.slice(at + 1);
    if (!out.has(file)) out.set(file, {});
    out.get(file)[{ 1: "start", 2: "mine", 3: "theirs" }[n]] = { mode, sha };
  }
  return out;
}

const has = (s, ...names) => ["start", "mine", "theirs"].every((k) => !!s[k] === names.includes(k));

async function texts(dir, s) {
  const all = Object.values(s);
  if (all.some((e) => !plain.includes(e.mode))) return null;
  const data = await Promise.all(all.map((e) => blob(dir, e.sha)));
  if (data.some((d) => d.length > BIG || d.includes(0) || !isUtf8(d) || d.subarray(0, 40).toString().startsWith("version https://git-lfs"))) return null;
  return data.map(String);
}

const modeOf = ({ start, mine, theirs }) => (start && start.mode === mine.mode ? theirs.mode : mine.mode);

async function text(dir, file, s) {
  if (!s.mine || !s.theirs || tooled(file)) return null;
  const all = await texts(dir, s);
  if (!all) return null;
  let now = fs.readFileSync(path.join(dir, "files", file), "utf8");
  if (!all.some((t) => t.includes("\r"))) now = now.replaceAll("\r\n", "\n");
  const got = parts.read(now);
  // with -merge in .gitattributes git writes no marks and leaves one side in the file
  if (!parts.clashes(got).length) return null;
  if (new RegExp(`^(?:<{${parts.WIDE}}|>{${parts.WIDE}})`, "m").test(got.map((p) => p.same ?? p.mine + p.theirs).join(""))) return null;
  // git adds a line break before its marks, also when the file never ended with one
  return { path: file, kind: "text", mode: modeOf(s), parts: got, bare: all.slice(-2).every((t) => !t.endsWith("\n")) };
}

const kindOf = (file, s) => {
  if (!s.mine || !s.theirs) return "gone";
  const modes = [s.mine.mode, s.theirs.mode];
  if (modes.includes("160000")) return "module";
  if (modes.includes("120000")) return "link";
  return tooled(file) ? "made" : "binary";
};

async function renames(dir, start, sha) {
  if (!start) return new Map();
  const all = list(await git(dir, ["diff", "-M", "--diff-filter=R", "--name-status", "--no-ext-diff", "--no-textconv", "-z", start, sha]));
  return new Map(Array.from({ length: all.length / 3 }, (_, i) => [all[i * 3 + 1], all[i * 3 + 2]]));
}

// git knows where a file went on each side but not which place is right
async function moved(dir, open, { start, mine, theirs }) {
  const [a, b] = [await renames(dir, start, mine), await renames(dir, start, theirs)];
  const out = [];
  for (const [file, s] of [...open]) {
    const to = has(s, "start") && [a.get(file), b.get(file)];
    if (!to || !has(open.get(to[0]) || {}, "mine") || !has(open.get(to[1]) || {}, "theirs")) continue;
    const [x, y] = [open.get(to[0]).mine, open.get(to[1]).theirs];
    if ((await blob(dir, x.sha)).includes("<".repeat(parts.WIDE))) continue;
    out.push({ path: file, kind: "name", to: { mine: to[0], theirs: to[1] }, mine: { [file]: null, [to[0]]: x, [to[1]]: null }, theirs: { [file]: null, [to[0]]: null, [to[1]]: y } });
    for (const f of [file, ...to]) open.delete(f);
  }
  for (const [file, s] of [...open]) {
    const by = has(s, "mine") ? "mine" : has(s, "theirs") ? "theirs" : "";
    const old = by && list(await git(dir, ["ls-tree", "-r", "-z", { mine, theirs }[by]])).find((l) => l.includes(` ${s[by].sha}\t`) && path.posix.basename(l.slice(l.indexOf("\t") + 1)) === path.posix.basename(file));
    const was = old && old.slice(old.indexOf("\t") + 1);
    if (!was || was === file) continue;
    const other = by === "mine" ? "theirs" : "mine";
    out.push({ path: was, kind: "place", by, to: { [by]: was, [other]: file }, [by]: { [file]: null, [was]: s[by] }, [other]: { [file]: s[by], [was]: null } });
    open.delete(file);
  }
  return out;
}

export async function meet(dir, mine, theirs) {
  const start = await line(dir, "merge-base", mine, theirs).catch(() => {
    throw new Error("These two branches have nothing in common, so mun can't put them together.");
  });
  try {
    await git(dir, ["merge", "--no-commit", "--no-ff", "-q", theirs]);
    return { start, files: [] };
  } catch (err) {
    if (!/CONFLICT/.test(err.out)) throw err;
  }
  const all = await unsettled(dir);
  const files = [];
  for (const [file, s] of [...all]) {
    if ((!s.mine || !s.theirs) && !(s.start && (s.mine || s.theirs))) continue;
    files.push((await text(dir, file, s)) || { path: file, kind: kindOf(file, s), mine: { [file]: s.mine || null }, theirs: { [file]: s.theirs || null } });
    all.delete(file);
  }
  files.push(...(await moved(dir, all, { start, mine, theirs })));
  const split = [...all.keys()].find((f) => aside.test(f));
  if (split) throw Object.assign(new Error(`${plainly(split)} is a file on one side and a folder on the other, and mun can't put those together. Merge it yourself in a terminal.`), { stuck: true });
  if (all.size) throw Object.assign(new Error(`mun can't sort out how ${[...all.keys()].slice(0, 3).join(", ")} moved on each side. Merge it yourself in a terminal.`), { stuck: true });
  return { start, files: files.sort((a, b) => (a.path < b.path ? -1 : 1)) };
}

// a squash merge leaves the commits looking new, but main has every change in them
export async function landed(dir, start, mine, theirs, tree) {
  if (tree) return tree === (await line(dir, "rev-parse", `${theirs}^{tree}`));
  const opts = ["--no-ext-diff", "--no-textconv", "--full-index", "--binary"];
  const id = async (text) => (await git(dir, ["patch-id", "--stable"], { text })).split(" ")[0];
  const own = await id(await git(dir, ["diff", ...opts, start, mine]));
  // only permissions changed, or git's colors were in it, and then any commit looked like the same change
  if (!own) return false;
  const all = await git(dir, ["log", "-p", "--no-merges", "-n", "200", "--format=commit %H", ...opts, `${start}..${theirs}`]);
  return (await git(dir, ["patch-id", "--stable"], { text: all })).split("\n").some((l) => l.split(" ")[0] === own);
}

// what goes in the index: text, one side's entry, or nothing
export async function put(dir, puts) {
  const rows = [];
  const none = "0".repeat((await line(dir, "rev-parse", "HEAD")).length);
  for (const [file, x] of puts) {
    rows.push(`0 ${none}\t${file}`);
    if (!x) continue;
    const sha = x.sha || (await git(dir, ["hash-object", "-w", "--no-filters", "--stdin"], { text: x.data })).trim();
    rows.push(`${x.mode} ${sha}\t${file}`);
  }
  if (rows.length) await git(dir, ["update-index", "-z", "--index-info"], { text: rows.join("\0") + "\0" });
  return line(dir, "write-tree");
}

export function puts(files, names) {
  const out = new Map();
  for (const f of files) {
    if (f.kind === "text") {
      const all = parts.compose(f.parts, names);
      out.set(f.path, { mode: f.mode, data: f.bare ? all.replace(/\n$/, "") : all });
    } else for (const [file, x] of Object.entries(f[f.pick || "mine"])) out.set(file, x);
  }
  return out;
}

export async function commit(dir, tree, on, message, who) {
  const sha = (await git(dir, ["commit-tree", tree, ...on.flatMap((p) => ["-p", p]), "-m", message], { who })).trim();
  await git(dir, ["update-ref", "refs/there", sha]);
  return sha;
}

export async function changed(dir, a, b) {
  const all = list(await git(dir, ["diff", "--name-status", "--no-renames", "--no-ext-diff", "--no-textconv", "-z", a, b]));
  return Array.from({ length: all.length / 2 }, (_, i) => ({ path: all[i * 2 + 1], how: { A: "add", D: "gone" }[all[i * 2]] || "edit" }));
}

export async function entry(dir, tree, file) {
  const got = await git(dir, ["ls-tree", "-z", tree, "--", `:(literal)${file}`]);
  const [, mode, sha] = /^(\d+) \w+ ([0-9a-f]+)\t/.exec(got) || [];
  return mode ? { mode, sha } : null;
}

export const empty = async (dir) => (await git(dir, ["hash-object", "-t", "tree", "--stdin"], { text: "" })).trim();

// puts what differs between two trees in a folder
export async function lay(dir, from, tree, to) {
  const env = path.join(dir, "lay");
  fs.rmSync(env, { force: true });
  const all = await changed(dir, from, tree);
  const at = ["--git-dir", path.join(dir, "git"), "--work-tree", to, ...safe(), "-c", "core.sparseCheckout=false"];
  const opts = { cwd: to, env: { ...process.env, GIT_INDEX_FILE: env, GIT_LFS_SKIP_SMUDGE: "1" }, maxBuffer: 50e6, windowsHide: true };
  await run("git", [...at, "read-tree", tree], opts);
  for (const f of all.filter((f) => f.how === "gone")) {
    const full = path.join(to, f.path);
    if (straight(full)) fs.rmSync(full, { recursive: true, force: true });
  }
  const got = run("git", [...at, "checkout-index", "-f", "-z", "--stdin"], opts);
  got.child.stdin.on("error", () => {});
  got.child.stdin.end(all.filter((f) => f.how !== "gone").map((f) => `${f.path}\0`).join(""));
  await got;
  return all;
}

export const subjects = async (dir, on, off, file) => (await git(dir, ["log", "--no-show-signature", "--no-merges", "--format=%s", "-n", "8", on, `^${off}`, "--", `:(literal)${file}`])).split("\n").filter(Boolean);
