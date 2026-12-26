import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { list, junkIn } from "./copies.js";
import { away, far } from "./into.js";

const dirs = /^(?:tests?|__tests__|specs?|e2e|cypress|__snapshots__|__mocks__)$/i;
const names = /(?:^|[._-])(?:tests?|specs?)(?:[._-]|$)|[a-z0-9](?:Tests?|Spec)\.\w+$/;
const setup = /^(?:(?:jest|vitest|playwright|cypress|karma|ava|mocha|wdio)\.(?:config|conf)\..+|\.mocharc.*|\.?pytest\.(?:ini|toml)|tox\.ini|setup\.cfg|conftest\.py|noxfile\.py|\.npmrc|phpunit\.xml(?:\.dist)?|\.rspec|makefile|justfile)$/i;
const junk = /(?:^|[\\/])(?:__pycache__|\.pytest_cache|\.nyc_output|coverage)(?:[\\/]|$)|\.pyc$|^\.DS_Store$/;
const store = new Set(["node_modules", "site-packages"]);
const parts = ["scripts", "jest", "vitest", "mocha", "ava", "tap", "c8", "nyc"];
const hash = (data) => crypto.createHash("sha256").update(data).digest("hex");

export function pack(folder) {
  const file = path.join(folder, "package.json");
  try {
    return fs.statSync(file).isFile() ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
  } catch {
    return null;
  }
}

const line = (data) => (data ? hash(JSON.stringify(parts.map((k) => data[k]))) : "");

const remote = (folder, p) => process.platform === "win32" && (away.test(p) || far(path.resolve(folder, p, "package.json"), folder));

function shared(folder) {
  const { workspaces } = pack(folder) || {};
  const list = Array.isArray(workspaces) ? workspaces : workspaces?.packages;
  return (Array.isArray(list) ? list : []).flatMap((w) => {
    const [dir, ...rest] = String(w).split("*");
    if (remote(folder, dir)) return [null];
    const at = path.resolve(folder, dir);
    if (!rest.length || !fs.statSync(at, { throwIfNoEntry: false })?.isDirectory()) return [at];
    return fs.readdirSync(at).sort().map((d) => path.join(at, d, rest[0]));
  });
}

export function runs(folder, command) {
  if (!/\b(?:npm|npx|pnpm|yarn|bunx?)\b|--run\b/.test(command)) return undefined;
  const words = [".", ...command.split(/[\s"'=;&|()]+/)];
  const net = words.some((w) => remote(folder, w));
  const list = net ? [] : shared(folder);
  if (net || list.some((p) => !p || remote(folder, path.relative(folder, p)))) return crypto.randomUUID();
  const spots = new Set([...words.map((w) => path.resolve(folder, w)), ...list]);
  return hash([...spots].map((at) => line(pack(at))).join());
}

// node check.js, or an npm script that runs it, makes check.js a test too
function called(folder, command) {
  const { scripts = {} } = pack(folder) || {};
  const used = Object.entries(scripts).filter(([k]) => /^(?:pre|post)?test/.test(k) || command.split(/\s+/).includes(k)).map(([, v]) => v);
  return new Set([command, ...used].join(" ").split(/[\s"'`=;&|()]+/).filter(Boolean).map((w) => path.normalize(w)));
}

function print(folder, p) {
  if (path.basename(p) === "package.json") {
    return path.dirname(p) === "." ? line(pack(folder)) : "";
  }
  const data = fs.readFileSync(path.join(folder, p));
  if (path.basename(p) !== "pyproject.toml") return hash(data);
  return hash((data.toString("utf8").match(/^\[tool\.(?:pytest|tox|nox)[^\n]*\n(?:(?!\[)[^\n]*(?:\n|$))*/gm) || []).join(""));
}

function packOf(bits) {
  const at = bits.findLastIndex((b) => store.has(b));
  if (at < 0) return null;
  const end = at + (/^(?:@|\.bin$)/.test(bits[at + 1]) ? 3 : 2);
  const skip = end > bits.length || (/^\./.test(bits[at + 1]) && bits[at + 1] !== ".bin") || /\.(?:dist|egg)-info$/.test(bits[at + 1]);
  return skip || bits.includes("__pycache__") ? "" : bits.slice(0, end).join("/");
}

export async function scan(folder, command, old) {
  const words = old ? new Set(Object.keys(old)) : called(folder, command);
  const checks = {};
  const all = [];
  const found = {};
  const has = await list(folder, new Set([".git"]));
  const built = [...has.keys()].filter((p) => path.basename(p) === "CACHEDIR.TAG" && path.basename(path.dirname(p)) === "target").map((p) => path.dirname(p) + path.sep);
  for (const [p, x] of has) {
    if (x.kind === "dir" || built.some((d) => p.startsWith(d))) continue;
    const bits = p.split(path.sep);
    const id = packOf(bits);
    if (id) (found[id] ||= []).push([p, x.link ? fs.readlinkSync(path.join(folder, p)) : x.size, x.at, x.set]);
    if (id !== null || x.kind !== "file" || junk.test(p) || junkIn(p)) continue;
    all.push([p, x.size, x.at]);
    const name = bits.pop();
    if (["package.json", "pyproject.toml"].includes(p) || words.has(p) || setup.test(name) || names.test(name) || bits.some((d) => dirs.test(d))) checks[p] = print(folder, p);
  }
  const packs = {};
  for (const [id, files] of Object.entries(found)) {
    files.sort((a, b) => (a[0] < b[0] ? -1 : 1));
    packs[id] = [files.map((f) => f.slice(0, 2)), files.map((f) => f.slice(2))].map((x) => hash(JSON.stringify(x)).slice(0, 12));
  }
  return { checks, packs, mark: hash(JSON.stringify([all, packs])) };
}

export function comparePacks(old, now) {
  const some = Object.keys(old).some((id) => now[id]?.[1] === old[id][1]);
  const out = new Map();
  for (const id of new Set([...Object.keys(old), ...Object.keys(now)])) {
    const how = !old[id] ? "add" : !now[id] ? "gone" : old[id][0] !== now[id][0] || (some && old[id][1] !== now[id][1]) ? "edit" : "";
    const name = id.split(/(?:^|\/)(?:node_modules|site-packages)\/(?:\.bin\/)?/).at(-1);
    if (how && !(how === "add" && out.has(name))) out.set(name, how);
  }
  return [...out].map(([path, how]) => ({ path, how })).sort((a, b) => (a.how === "add") - (b.how === "add") || a.path.localeCompare(b.path));
}

export function compare(old, now) {
  const out = [];
  for (const p of new Set([...Object.keys(old), ...Object.keys(now)])) if (old[p] !== now[p]) out.push({ path: p, how: !(p in old) ? "add" : p in now ? "edit" : "gone" });
  const rank = { gone: 0, edit: 1, add: 2 };
  const runs = (f) => f.path !== "package.json" && !setup.test(path.basename(f.path));
  return out.sort((a, b) => runs(a) - runs(b) || rank[a.how] - rank[b.how] || a.path.localeCompare(b.path));
}
