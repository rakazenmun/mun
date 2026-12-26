import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { diff } from "./diff.js";

export const MANY = 20000;
const SMALL = 200000;
const own = new Set([".git", "node_modules"]);
const junk = new Set([".npm", "npm-cache", ".cache", ".local", "__pycache__", ".DS_Store", ".bash_history", ".python_history", ".node_repl_history"]);
const kits = ["go/pkg/mod", "go/pkg/sumdb", ".cargo/registry", ".cargo/git", ".rustup", ".gradle/caches", ".gradle/wrapper", ".m2/repository", ".nuget/packages", ".pub-cache", ".dotnet/corefx", ".aspnet", "Library/Caches", "Library/Application Support/go"];
// an old chat can hold private things, and a branch ends up in the repo and on GitHub
export const ignores = [...junk, ...kits.map((k) => `/${k}/`), "/attachments*/old-chat-*.md"];
export const junkIn = (p) => {
  const at = p.replaceAll("\\", "/");
  return kits.find((k) => at === k || at.startsWith(`${k}/`)) || at.split("/").find((n) => junk.has(n));
};
const hidden = /[\u200b-\u200f\u202a-\u202e\u206a-\u206f\ufeff]|[. ]+$/g;
export const gitty = (name) => /^(\.git|git~\d+)$/i.test(name.replace(hidden, ""));
const pause = () => new Promise((done) => setImmediate(done));

export async function list(root, skip = own, most = Infinity) {
  const out = new Map();
  let n = 0;
  const walk = async (dir, deps, at) => {
    for (const it of await fs.promises.readdir(dir, { withFileTypes: true })) {
      if (skip.has(it.name) || gitty(it.name)) continue;
      const full = path.join(dir, it.name);
      const stat = fs.lstatSync(full, { throwIfNoEntry: false });
      if (!stat) continue;
      const dep = deps || it.name === "node_modules";
      if (!dep && ++n > most) throw Object.assign(new Error("too many files"), { code: "MANY" });
      const kind = stat.isDirectory() ? "dir" : stat.isFile() ? "file" : "other";
      out.set(at + it.name, { kind, size: stat.size, at: stat.mtimeMs, mode: stat.mode, link: stat.isSymbolicLink(), set: stat.nlink > 1 || process.platform === "win32" ? 0 : stat.ctimeMs });
      if (out.size % 500 === 0) await pause();
      if (kind === "dir") await walk(full, dep, at + it.name + path.sep);
    }
  };
  await walk(root, false, "");
  return out;
}

export async function copy(from, to, { skip = new Set([".git"]), items, stop = () => false } = {}) {
  items ||= await list(from, skip);
  await fs.promises.mkdir(to, { recursive: true });
  const files = [];
  for (const [p, x] of items) {
    if (x.kind === "dir") await fs.promises.mkdir(path.join(to, p), { recursive: true });
    else if (x.kind === "file") files.push([p, x]);
    else if (x.link) {
      try {
        fs.symlinkSync(fs.readlinkSync(path.join(from, p)), path.join(to, p));
      } catch (err) {
        if (process.platform !== "win32") throw err;
      }
    }
  }
  for (let i = 0; i < files.length; i += 64) {
    if (stop()) return;
    await Promise.all(files.slice(i, i + 64).map(async ([p, x]) => {
      const file = path.join(to, p);
      await fs.promises.copyFile(path.join(from, p), file, fs.constants.COPYFILE_FICLONE);
      if (!(x.mode & 0o200)) await fs.promises.chmod(file, x.mode | 0o200);
      await fs.promises.utimes(file, x.at / 1000, x.at / 1000);
      if (!(x.mode & 0o200)) await fs.promises.chmod(file, x.mode);
    }));
  }
}

const exec = (x) => (process.platform === "win32" ? 0 : x.mode & 0o111);

export function same(a, b) {
  const x = fs.lstatSync(a, { throwIfNoEntry: false });
  const y = fs.lstatSync(b, { throwIfNoEntry: false });
  if (!x?.isFile() || !y?.isFile() || x.size !== y.size) return false;
  return fs.readFileSync(a).equals(fs.readFileSync(b));
}

function count(a, b) {
  const text = [a, b].map((f) => {
    if (!f) return "";
    if (fs.statSync(f).size > SMALL) return null;
    const data = fs.readFileSync(f);
    return data.includes(0) ? null : data.toString("utf8");
  });
  const lines = text.includes(null) ? null : diff(...text, 0);
  return lines && { plus: lines.filter((l) => l.t === "+").length, minus: lines.filter((l) => l.t === "-").length };
}

function ignored(repo, root, paths) {
  if (!repo || !paths.length) return Promise.resolve(new Set());
  return new Promise((done) => {
    const git = spawn("git", ["-C", root, `--git-dir=${repo}`, `--work-tree=${root}`, "-c", "core.fsmonitor=false", "check-ignore", "-z", "--stdin"], { windowsHide: true });
    let out = "";
    git.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    git.on("error", () => done(new Set()));
    git.on("close", () => done(new Set(out.split("\0").filter(Boolean).map((p) => path.normalize(p)))));
    git.stdin.on("error", () => {});
    git.stdin.end(paths.map((p) => p.split(path.sep).join("/") + "\0").join(""));
  });
}

export async function compare(start, mine, repo) {
  const a = await list(start);
  const b = await list(mine);
  const files = [];
  const dirs = [];
  const left = [];
  const out = new Set();
  const under = (p) => {
    for (let d = path.dirname(p); d !== "."; d = path.dirname(d)) if (out.has(d)) return true;
    return false;
  };
  const drop = (p, why) => {
    out.add(p);
    left.push({ path: p, why });
  };
  for (const p of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const x = a.get(p);
    const y = b.get(p);
    if (under(p) || (!x && junkIn(p))) continue;
    if (x?.kind === "other" || y?.kind === "other") {
      if (!(x?.link && y?.link && fs.readlinkSync(path.join(start, p)) === fs.readlinkSync(path.join(mine, p)))) drop(p, "link");
    } else if (x && y && x.kind !== y.kind) drop(p, "swap");
    else if ((x || y).kind === "dir") {
      if (!x || !y) dirs.push({ path: p, how: x ? "gone" : "add" });
    } else if (!x || !y) files.push({ path: p, how: x ? "gone" : "add" });
    else if (exec(x) !== exec(y) || x.size !== y.size || (Math.abs(x.at - y.at) >= 2 && !same(path.join(start, p), path.join(mine, p)))) files.push({ path: p, how: "edit" });
  }
  const no = await ignored(repo, mine, [...files, ...dirs].filter((f) => f.how === "add").map((f) => f.path));
  for (const p of no) left.push({ path: p, why: "ignored" });
  const kept = files.filter((f) => !no.has(f.path));
  for (const f of kept.slice(0, 200)) Object.assign(f, count(f.how !== "add" && path.join(start, f.path), f.how !== "gone" && path.join(mine, f.path)));
  return { files: kept, dirs: dirs.filter((d) => !no.has(d.path) && !kits.some((k) => k.startsWith(`${d.path.replaceAll("\\", "/")}/`))), left };
}

export async function clear(dir) {
  const rm = () => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  await rm().catch(async () => {
    for (const [p, x] of await list(dir, new Set())) if (x.kind === "dir") await fs.promises.chmod(path.join(dir, p), 0o700);
    await rm();
  }).catch(() => {});
}
