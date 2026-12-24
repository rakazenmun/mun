import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { list } from "./copies.js";

const dirs = /^(?:tests?|__tests__|specs?|e2e|cypress|__snapshots__|__mocks__)$/i;
const names = /(?:^|[._-])(?:tests?|specs?)(?:[._-]|$)|[a-z0-9](?:Tests?|Spec)\.\w+$/;
const setup = /^(?:(?:jest|vitest|playwright|cypress|karma|ava|mocha|wdio)\.(?:config|conf)\..+|\.mocharc.*|\.?pytest\.(?:ini|toml)|tox\.ini|setup\.cfg|conftest\.py|noxfile\.py|\.npmrc|phpunit\.xml(?:\.dist)?|\.rspec|makefile|justfile)$/i;
const junk = /(?:^|[\\/])(?:__pycache__|\.pytest_cache|\.nyc_output|coverage)(?:[\\/]|$)|\.pyc$|^\.DS_Store$/;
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

// node check.js, or an npm script that runs it, makes check.js a test too
function called(folder, command) {
  const { scripts = {} } = pack(folder) || {};
  const used = Object.entries(scripts).filter(([k]) => /^(?:pre|post)?test/.test(k) || command.split(/\s+/).includes(k)).map(([, v]) => v);
  return new Set([command, ...used].join(" ").split(/[\s"'`=;&|()]+/).filter(Boolean).map((w) => path.normalize(w)));
}

function print(folder, p) {
  if (path.basename(p) === "package.json") {
    const data = path.dirname(p) === "." && pack(folder);
    return data ? hash(JSON.stringify(parts.map((k) => data[k]))) : "";
  }
  const data = fs.readFileSync(path.join(folder, p));
  if (path.basename(p) !== "pyproject.toml") return hash(data);
  return hash((data.toString("utf8").match(/^\[tool\.(?:pytest|tox|nox)[^\n]*\n(?:(?!\[)[^\n]*(?:\n|$))*/gm) || []).join(""));
}

export async function scan(folder, command, old) {
  const words = old ? new Set(Object.keys(old)) : called(folder, command);
  const checks = {};
  const all = [];
  for (const [p, x] of await list(folder)) {
    if (x.kind !== "file" || junk.test(p)) continue;
    all.push([p, x.size, x.at]);
    const bits = p.split(path.sep);
    const name = bits.pop();
    if (["package.json", "pyproject.toml"].includes(p) || words.has(p) || setup.test(name) || names.test(name) || bits.some((d) => dirs.test(d))) checks[p] = print(folder, p);
  }
  return { checks, mark: hash(JSON.stringify(all)) };
}

export function compare(old, now) {
  const out = [];
  for (const p of new Set([...Object.keys(old), ...Object.keys(now)])) if (old[p] !== now[p]) out.push({ path: p, how: !(p in old) ? "add" : p in now ? "edit" : "gone" });
  const rank = { gone: 0, edit: 1, add: 2 };
  const runs = (f) => f.path !== "package.json" && !setup.test(path.basename(f.path));
  return out.sort((a, b) => runs(a) - runs(b) || rank[a.how] - rank[b.how] || a.path.localeCompare(b.path));
}
