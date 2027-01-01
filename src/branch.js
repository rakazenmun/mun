import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as store from "./store.js";
import * as agents from "./agent.js";
import * as comments from "./comments.js";
import * as undo from "./undo.js";
import * as viewed from "./viewed.js";
import { git, changes } from "./pr.js";
import { asSaved, commit, filter, ignored, loose, mine, told, undone, unpacked } from "./git.js";
import { hold } from "./paint.js";
import { tooled } from "./review.js";
import { inRepo, rootOf } from "./roots.js";

const run = promisify(execFile);
const KEEP = 20;
const LISTED = 300;
const looks = new Map();
const none = Buffer.alloc(0);
const zero = /^0+$/;
const bot = "agent@mun.local";
const keyOf = (spot, file) => (spot ? `${spot}:${file}` : file);

function repoOf(id, name) {
  const data = agents.get(id)?.data;
  const agent = data && inRepo(data, name);
  if (!agent?.git) throw new Error("This agent doesn't use a git branch.");
  return agent;
}

// files
async function raw(dir, from, to) {
  const out = (await git(dir, ["diff", "--raw", "--no-abbrev", "--no-renames", "--no-ext-diff", "--no-textconv", "-z", from, to])).split("\0");
  const all = new Map();
  for (let i = 0; i + 1 < out.length; i += 2) {
    const [was, now, a, b] = out[i].slice(1).split(" ");
    all.set(out[i + 1], { was, now, a, b });
  }
  return all;
}

async function hands(dir, range) {
  const out = await git(dir, ["log", "--no-show-signature", "--no-merges", "--no-renames", "--no-ext-diff", "--format=%x01%H %ce %ae", "--name-only", "-z", ...range]);
  const me = await git(dir, ["config", "user.email"]).catch(() => "");
  const commits = new Set();
  const files = new Map();
  for (const one of out.split("\x01").slice(1)) {
    const [head, ...names] = one.split("\0");
    const [sha, put, ...by] = head.trim().split(" ");
    const who = by.join(" ");
    const mine = who !== bot && (put === bot || who === me);
    if (mine) commits.add(sha);
    for (const f of names.map((f) => f.replace(/^\n/, "")).filter(Boolean)) files.set(f, files.has(f) && files.get(f) !== mine ? "part" : mine);
  }
  return { commits, files };
}

async function yours(p, f, rows) {
  if (!f.you || f.how === "gone") return;
  const out = await git(p.dir, ["blame", "-s", "-l", "--root", `${p.start}..${p.sha}`, "--", f.path]).catch(() => "");
  const at = out.split("\n").map((l) => p.by.has(l.slice(0, 40)));
  for (const l of rows) if (l.t === "+" && at[l.b - 1]) l.you = true;
}

async function ends(agent) {
  const { repo, base, branch, up } = agent.git;
  const dir = (await run("git", ["-C", repo, "rev-parse", "--path-format=absolute", "--git-common-dir"])).stdout.trim();
  const sha = await git(dir, ["rev-parse", "--verify", `refs/heads/${branch}`]);
  const start = await git(dir, ["merge-base", sha, `refs/heads/${base}`, ...(up ? [up] : [])]);
  return { dir, sha, start };
}

async function whole(agent) {
  const { base, up } = agent.git;
  const { dir, sha, start } = await ends(agent);
  const [files, ids, by] = await Promise.all([changes(dir, start, sha), raw(dir, start, sha), hands(dir, [sha, "--not", `refs/heads/${base}`, ...(up ? [up] : [])])]);
  return { dir, sha, start, by: by.commits, files: files.map((f) => ({ ...f, ...ids.get(f.path), ...(by.files.get(f.path) && { you: by.files.get(f.path) }), mark: `${ids.get(f.path).a} ${ids.get(f.path).b} ${ids.get(f.path).now}` })) };
}

async function last(agent) {
  const job = agents.lastJob(agent.id);
  if (!job) return { files: [], job: "" };
  const { at } = undo.list(agent.id).find((c) => c.id === job.change);
  const mine = new Set(undo.list(agent.id).filter((c) => c.at >= at && !["back", "part"].includes(c.tool)).flatMap((c) => c.files.map((f) => f.path)));
  const all = undo.joined(agent.id, at).filter((f) => mine.has(f.path) && rootOf(agent, f.path)?.name === (agent.spot || "")).map((f) => ({ f, path: path.relative(agent.folder, f.path).split(path.sep).join("/") }));
  const skip = await ignored(agent, all.map((x) => x.path));
  const files = [];
  for (const { f, path: file } of all.filter((x) => !skip.has(x.path))) {
    const one = { path: file, how: !f.before ? "add" : !f.after ? "gone" : "edit", before: f.before, after: f.after, mode: f.mode, now: f.now, mark: `${f.before} ${f.after}` };
    const { lines } = compare(sidesOf(agent.id, one, f.path), 0);
    files.push({ ...one, plus: 0, minus: 0, ...(lines && { plus: lines.filter((l) => l.t === "+").length, minus: lines.filter((l) => l.t === "-").length }) });
    await new Promise((go) => setImmediate(go));
  }
  return { files: files.sort((a, b) => (a.path < b.path ? -1 : 1)), job: job.text };
}

function sidesOf(id, f, full) {
  if (f.before === f.after) return { note: "Only its permissions changed." };
  if ([f.before, f.after].some(undo.isLink)) return { note: "This is a link." };
  if ([f.before, f.after].includes("big")) return { note: "This file is too big for mun to keep a copy." };
  const [a, b] = [f.before, f.after].map((s) => undo.held(id, s, full));
  return a === null || b === null ? { note: "mun didn't keep a copy of this version." } : { a: Buffer.from(a), b: Buffer.from(b) };
}

const lf = (data) => (data.includes("\r\n") ? Buffer.from(data.toString("latin1").replaceAll("\r\n", "\n"), "latin1") : data);

async function own(p, f) {
  const full = path.join(p.folder, f.path);
  const sha = undo.look(full);
  if (sha === "big") return { note: "This file is too big to show here." };
  if (undo.isLink(sha) || sha === "dir") return { note: undo.isLink(sha) ? "This is a link." : "This is a folder." };
  const a = f.how === "add" ? none : await git(p.dir, ["cat-file", "blob", `refs/heads/${p.branch}:${f.path}`], { raw: true }).catch(() => none);
  const b = undo.held(p.agent, sha, full);
  if (b === null) return { note: "This file changed while you looked. Open the page again." };
  return { a, b: a.includes("\r\n") || !a.length ? Buffer.from(b) : lf(Buffer.from(b)) };
}

async function sides(p, f) {
  if (f.mine) return own(p, f);
  if (p.kind === "last") return sidesOf(p.agent, f, path.join(p.folder, f.path));
  if (f.a === f.b) return { note: "Only its permissions changed." };
  if ([f.was, f.now].includes("160000")) return { note: "This is a repo of its own." };
  const blob = (sha) => (zero.test(sha) ? none : git(p.dir, ["cat-file", "blob", sha], { raw: true }));
  return Promise.all([blob(f.a), blob(f.b)]).then(([a, b]) => ({ a, b }), () => ({ note: "This file is too big to show here." }));
}

const pointer = (data) => data.subarray(0, 42).toString("latin1").startsWith("version https://git-lfs.github.com/spec/v1");

function compare({ a, b, note }, near) {
  if (note) return { note };
  if (pointer(a) || pointer(b)) return { note: "Git LFS keeps this file, so its lines aren't here." };
  if (a.length && b.length && !a.equals(b) && lf(a).equals(lf(b))) return { note: "Only its line ends changed." };
  return undo.text(a, b, near);
}

export const look = (id, name, kind) => {
  const agent = repoOf(id, name);
  return told(agent, () => list(id, agent, kind));
};

async function list(id, agent, kind = "branch") {
  const { base, branch } = agent.git;
  await undo.late(agent);
  const all = await whole(agent);
  const { files, job } = kind === "last" ? await last(agent) : all;
  const busy = !!agents.get(id).running;
  const edits = busy ? [] : await mine(agent);
  const p = { id: store.newId(), agent: id, kind, dir: all.dir, sha: all.sha, start: all.start, by: all.by, branch, folder: agent.folder, spot: agent.spot || "", files: [...files, ...edits.slice(0, LISTED).map((f) => ({ ...f, mine: true }))] };
  looks.set(p.id, p);
  if (looks.size > KEEP) looks.delete(looks.keys().next().value);
  const at = `${kind} ${p.spot}:`;
  viewed.trim(id, at, new Set(files.map((f) => at + f.path)), kind === "branch" && { at: keyOf(p.spot, ""), has: new Set(files.map((f) => keyOf(p.spot, f.path))) });
  const seen = viewed.seen(id);
  return {
    id: p.id, repo: agent.spot, base, branch, job,
    files: files.map((f) => ({ path: f.path, how: f.how, plus: f.plus, minus: f.minus, ...(f.binary && { binary: true }), mark: f.mark, ...(seen.file(at + f.path, f.mark) && { viewed: true }), ...(tooled(f.path) && { made: true }), ...(f.you && { you: f.you }) })),
    mine: edits.slice(0, LISTED), more: Math.max(0, edits.length - LISTED),
    loose: busy ? await loose(agent) : 0,
    undid: back(agent),
  };
}

export async function patch(id, name) {
  const agent = repoOf(id, name);
  const { base, branch } = agent.git;
  const { dir, sha, start } = await ends(agent);
  const files = await changes(dir, start, sha);
  const text = await git(dir, ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--binary", start, sha], { raw: true });
  return { repo: agent.spot || "", base, branch, files, bytes: text.toString("latin1"), loose: await loose(agent) };
}

function find(id, look, n) {
  const p = looks.get(look);
  if (!p || p.agent !== id) throw new Error("This list is old. Open the page again.");
  const f = p.files[n];
  if (!f) throw new Error("That file isn't in this list.");
  return { p, f };
}

// parts
function partsOf(rows) {
  const times = new Map();
  return undo.runs(rows).map((at) => {
    let end = at;
    while ("+-".includes(rows[end]?.t ?? "gap")) end++;
    const sha = crypto.createHash("sha256").update(rows.slice(at, end).map((l) => l.t + l.text).join("\n")).digest("hex").slice(0, 16);
    const n = (times.get(sha) || 0) + 1;
    times.set(sha, n);
    return { at, key: n > 1 ? `${sha}-${n}` : sha };
  });
}

export async function lines(id, look, n, near) {
  const { p, f } = find(id, look, n);
  const out = compare(await sides(p, f), near);
  if (!out.lines) return out;
  if (f.mine) return hold(f.path, out);
  if (p.kind === "branch") await yours(p, f, out.lines);
  const key = keyOf(p.spot, f.path);
  const seen = viewed.seen(id);
  const parts = partsOf(out.lines).map((x) => ({ ...x, ...(seen.part(key, x.key) && { ok: true }) }));
  return { ...comments.shown(id, path.join(p.folder, f.path), `branch/${key}`, out), parts, n: [look, n] };
}

export function shown(id, { file, repo, ...out }) {
  const { folder, spot } = inRepo(agents.get(id).data, repo);
  return file ? comments.shown(id, path.join(folder, file), `branch/${keyOf(spot, file)}`, out) : out;
}

export async function view(id, look, n, { part, on }) {
  const { p, f } = find(id, look, n);
  const key = `${p.kind} ${p.spot}:${f.path}`;
  if (part === undefined) {
    viewed.mark(id, key, on && f.mark);
    return { viewed: !!on };
  }
  const { lines } = compare(await sides(p, f));
  const all = partsOf(lines || []).map((x) => x.key);
  if (!all.includes(part)) throw new Error("That part is gone.");
  const ok = viewed.accept(id, keyOf(p.spot, f.path), part, on);
  const done = all.every((k) => ok.includes(k));
  viewed.mark(id, key, done && f.mark);
  return { viewed: done };
}

// undo
const isFile = (mode) => /^100/.test(mode);

function above(folder, file) {
  const parts = file.split("/").slice(0, -1);
  for (let n = 1; n <= parts.length; n++) {
    const at = parts.slice(0, n).join("/");
    const stat = fs.lstatSync(path.join(folder, at), { throwIfNoEntry: false });
    if (!stat) return "";
    if (!stat.isDirectory()) return at;
  }
  return "";
}

const same = (a, b) => a.equals(b) || lf(a).equals(lf(b));

export async function cut(id, look, n, part) {
  const { p, f } = find(id, look, n);
  if (f.mine) throw new Error("That's your own edit, so mun leaves it alone.");
  const spot = { path: path.join(p.folder, f.path), show: keyOf(p.spot, f.path) };
  const both = await sides(p, f);
  const { lines = [] } = part === undefined ? {} : compare(both);
  const at = partsOf(lines).find((x) => x.key === part)?.at;
  if (part !== undefined && at === undefined) throw new Error("That part is gone.");
  // a new file with its only part undone stayed on the branch as an empty one
  if (part !== undefined && (f.how === "edit" || lines.some((l) => !/[+-]/.test(l.t)))) {
    await commit(repoOf(id, p.spot || undefined), "last changes").catch(() => {});
    return done(undo.takeOut(id, spot, lines, at, both.b.toString("utf8"), ["branch", 0, at]));
  }
  if (f.now === "160000" || f.was === "160000") throw new Error("That's a repo of its own, so mun leaves it alone.");
  let now = undo.look(spot.path, id);
  const moved = new Error(`${spot.show} has edits that aren't in this list, so mun left it alone.`);
  if (p.kind === "last") {
    if (now !== f.after) throw moved;
    return done(undo.putBack(id, { ...spot, before: f.before, after: now, mode: f.mode, now: f.now }));
  }
  const up = above(p.folder, f.path);
  if (up) throw new Error(`${up} is a file now, so there's no room for ${spot.show}. Undo ${up} first.`);
  if (f.how === "gone" && now === "dir") {
    if (fs.readdirSync(spot.path).length) throw new Error(`${spot.show} is a folder now. Undo what's in it first.`);
    fs.rmdirSync(spot.path);
    now = null;
  }
  const [a, b] = both.note ? await Promise.all([f.a, f.b].map((sha) => (zero.test(sha) ? none : git(p.dir, ["cat-file", "blob", sha], { raw: true }).catch(() => null)))) : [both.a, both.b];
  const mode = (f.how === "gone" || f.was !== f.now) && { mode: f.was === "100755" ? 0o755 : 0o644, ...(f.how === "edit" && isFile(f.was) && isFile(f.now) && process.platform !== "win32" && { now: undo.peek(spot.path)?.mode }) };
  const kept = isFile(f.how === "gone" ? f.was : f.now) && (await filter(p.folder, f.path));
  const held = now && (undo.isLink(now) ? Buffer.from(now.slice(5)) : undo.held(id, now, spot.path));
  // a big file you changed since was taken for the one in the list, and with LFS git only has a pointer
  const as = async () => (now === "big" || kept ? (await asSaved(p.folder, f.path)) === f.b : b && held && same(b, Buffer.from(held)));
  if (f.how === "gone" ? now : !now || now === "dir" || !(await as())) throw moved;
  if (kept && f.how !== "add" && isFile(f.was)) {
    const old = await unpacked(p.folder, f.path, f.a).catch(() => null);
    if (!old || (pointer(old) && !pointer(Buffer.from(held || "")))) throw new Error(`How ${spot.show} was isn't on this computer, so mun left it alone. Run git ${kept === "lfs" ? "lfs fetch --all" : "fetch"} in your repo first.`);
    return done(undo.putBack(id, { ...spot, before: undo.stash(id, old), after: now, ...mode }));
  }
  if (f.how !== "add" && !a) throw new Error(`${spot.show} is too big for mun to put back.`);
  const old = f.how === "add" ? null : f.was === "120000" ? `link:${a}` : undo.stash(id, held && held.includes("\r\n") && !b?.includes("\r\n") && !a.includes("\r\n") && !a.includes(0) ? Buffer.from(a.toString("latin1").replaceAll("\n", "\r\n"), "latin1") : a);
  return done(undo.putBack(id, { ...spot, before: old, after: now, ...mode }));
}

async function done({ id, files }) {
  await undone(files);
  return { change: id };
}

function back(agent) {
  const since = agent.git.last?.at || 0;
  return undo.list(agent.id).filter((c) => c.tool === "part" && !c.undone && c.at > since && rootOf(agent, c.files[0]?.path || "")?.name === (agent.spot || "") && c.files.every((f) => undo.look(f.path) === f.after && f.before !== "big")).slice(-5).map((c) => ({ id: c.id, path: c.label, whole: c.of[2] === null })).reverse();
}
