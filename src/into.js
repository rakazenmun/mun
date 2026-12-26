import fs from "node:fs";
import path from "node:path";

export class Moved extends Error {}

const flat = (p) => p.normalize().toLowerCase();

export const away = /^[\\/]{2}(?!\?[\\/](?:volume\{|[a-z]:))/i;

export function far(p, base, hops = 0) {
  let at = path.parse(p).root;
  for (const part of p.slice(at.length).split(/[\\/]/).filter(Boolean)) {
    at = path.join(at, part);
    if (!path.relative(at, base).startsWith("..") && !path.isAbsolute(path.relative(at, base))) continue;
    const stat = fs.lstatSync(at, { throwIfNoEntry: false });
    if (!stat) return false;
    if (!stat.isSymbolicLink()) continue;
    const to = fs.readlinkSync(at);
    if (away.test(to)) return true;
    at = path.resolve(path.dirname(at), to);
    if (hops < 40 && far(at, base, hops + 1)) return true;
  }
  return false;
}

export function here() {
  try {
    return process.cwd();
  } catch {
    return "/";
  }
}

function back(dir) {
  try {
    process.chdir(dir);
  } catch {
    process.chdir("/");
  }
}

function standIn(dir, show, fn) {
  const was = here();
  process.chdir(dir);
  try {
    if (flat(process.cwd()) !== flat(dir)) throw new Moved(`${show} changed into a link while mun was using it, so mun stopped.`);
    return fn();
  } finally {
    back(was);
  }
}

export function into({ full, show }, fn) {
  if (process.platform === "win32") return fn(full);
  const name = path.basename(full);
  return standIn(path.dirname(full), show, () => {
    try {
      return fn(name);
    } catch (err) {
      if (err.path === name) err.message = err.message.replace(`'${name}'`, `'${full}'`);
      throw err;
    }
  });
}

// folder
export function inside(dir, fn) {
  if (process.platform !== "win32") return standIn(dir, dir, () => fn((name) => name));
  const own = () => flat(fs.realpathSync(dir)) === flat(dir);
  if (!own()) throw new Moved(`${dir} is a link now.`);
  const got = fn((name) => path.join(dir, name));
  if (!own()) throw new Moved(`${dir} changed into a link while mun was using it, so mun stopped.`);
  return got;
}

export function items(dir) {
  const read = (at) => fs.readdirSync(at, { withFileTypes: true });
  return process.platform === "win32" ? read(dir) : standIn(dir, dir, () => read("."));
}
