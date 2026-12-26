import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MOST = 40;

export function hints(typed) {
  const text = String(typed || "~/");
  const full = text === "~" || /^~[\\/]/.test(text) ? path.join(os.homedir(), text.slice(1)) : text;
  if (!path.isAbsolute(full)) return [];
  const ends = /[\\/]$/.test(text) || text === "~";
  const dir = ends ? full : path.dirname(full);
  const start = ends ? "" : path.basename(full).toLowerCase();
  const shown = ends ? text.replace(/[\\/]?$/, "/") : text.slice(0, text.length - start.length);
  let all = [];
  try {
    all = fs.readdirSync(dir, { withFileTypes: true });
  } catch {}
  return all.filter((f) => f.name.toLowerCase().startsWith(start) && (start.startsWith(".") || !f.name.startsWith(".")) && (f.isDirectory() || (f.isSymbolicLink() && fs.statSync(path.join(dir, f.name), { throwIfNoEntry: false })?.isDirectory())))
    .map((f) => shown + f.name).sort().slice(0, MOST);
}
