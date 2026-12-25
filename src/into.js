import fs from "node:fs";
import path from "node:path";

const flat = (p) => p.normalize().toLowerCase();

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
    if (flat(process.cwd()) !== flat(dir)) throw new Error(`${show} changed into a link while mun was using it, so mun stopped.`);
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

export function items(dir) {
  const read = (at) => fs.readdirSync(at, { withFileTypes: true });
  return process.platform === "win32" ? read(dir) : standIn(dir, dir, () => read("."));
}
