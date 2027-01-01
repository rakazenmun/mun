import fs from "node:fs";

const win = process.platform === "win32";

// throwIfNoEntry only covers a missing file, and one path Windows wouldn't show left mun with an empty page
const ask = (get, p) => {
  try {
    return get(p, { throwIfNoEntry: false });
  } catch {}
};

export const stat = (p) => ask(fs.statSync, p);
export const lstat = (p) => ask(fs.lstatSync, p);
export const isDir = (p) => !!stat(p)?.isDirectory();
export const isFile = (p) => !!stat(p)?.isFile();

// apps from the Microsoft Store start from a link that Windows lets nobody look through
export function isProgram(p) {
  try {
    return !!fs.statSync(p, { throwIfNoEntry: false })?.isFile();
  } catch {
    return win && !!lstat(p)?.isSymbolicLink();
  }
}
