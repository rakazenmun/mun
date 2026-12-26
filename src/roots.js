import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "./store.js";

const taken = /^(?:https?|file|data|about|blob|localhost)$/i;
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

// a name of one letter would read as a drive on windows, like c:src
export function nameFor(folder, used = []) {
  let first = path.basename(folder).replace(/[^\w.-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 40) || "repo";
  if (first.length < 2 || taken.test(first)) first += "-repo";
  let name = first;
  for (let n = 2; used.some((u) => same(u, name)); n++) name = `${first}-${n}`;
  return name;
}

const whole = (a) => a.of || a;

export function roots(a) {
  const { folder, git, more } = whole(a);
  if (!more?.length) return [{ name: "", folder, git }];
  return [{ name: nameFor(git?.repo || folder, more.map((m) => m.name)), folder, git }, ...more];
}

export function inRepo(a, name) {
  const all = roots(a);
  if (all.length < 2) return a;
  const at = name ? all.find((r) => same(r.name, String(name))) : all[0];
  if (!at) throw new Error(`There's no repo called ${name}. Use one of these: ${all.map((r) => r.name).join(", ")}.`);
  return { ...whole(a), folder: at.folder, git: at.git, spot: at.name, extra: at === all[0] ? "" : at.name, of: whole(a) };
}

export const eachRepo = (a) => roots(a).map((r) => inRepo(a, r.name));

export const showOf = ({ name }, rel) => (name ? `${name}:${rel === "." ? "" : rel}` : rel);

export const relOf = (a, show) => (roots(a).length > 1 ? show.replace(/^[\w.-]{2,}:/, "") : show);

export const join = (base, name) => (!base || base.endsWith(":") ? base + name : `${base}/${name}`);

export function rootOf(a, full) {
  return roots(a).find((r) => store.within(r.folder, full));
}

export function shown(a, full) {
  const at = rootOf(a, full);
  return at ? showOf(at, path.relative(at.folder, full) || ".") : full;
}

export function setGit(a, name, git) {
  const { id, more } = whole(a);
  store.updateAgent(id, name ? { more: more.map((m) => (m.name === name ? { ...m, git } : m)) } : { git });
}

// pick
export const native = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
};
const over = (a, b) => store.under(a, b) || store.under(b, a);

export function wanted(folder) {
  const full = String(folder || "").trim().replace(/^~(?=$|[\\/])/, os.homedir());
  if (!path.isAbsolute(full)) throw new Error("Pick a full folder path, like ~/work or /Users/you/work.");
  if (!fs.statSync(full, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`There's no folder at ${full}.`);
  return native(full);
}

export function clash(a, full, others) {
  if (path.dirname(full) === full || store.under(full, native(os.homedir()))) throw new Error(`${full} is too much for one agent. Pick a folder inside it.`);
  if (over(native(store.home), full)) throw new Error("mun keeps its own files in there. Pick another folder.");
  const hit = roots(a).slice(others ? 1 : 0).find((r) => [r.folder, r.git?.repo].some((f) => f && over(native(f), full)));
  if (!hit) return;
  const at = hit.git?.repo || hit.folder;
  throw new Error(native(at) === full ? `${a.name} already works in ${full}.` : `${full} and ${at} overlap. Pick folders that don't sit inside each other.`);
}
