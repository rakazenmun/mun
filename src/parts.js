import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const need = "mun needs its packages first. Run npm install in mun's folder, then start mun again.";

const root = fileURLToPath(new URL("..", import.meta.url));

// the terminal says so itself when these are gone, and the rest of mun works without them
const spare = /^(@xterm\/|node-pty$)/;

// a fresh clone, or a git pull that brought something new, starts without its packages
export function short(at = root) {
  if (/app\.asar/.test(at)) return false;
  const { dependencies } = JSON.parse(fs.readFileSync(path.join(at, "package.json"), "utf8"));
  const up = [];
  for (let d = path.resolve(at); up.at(-1) !== d; d = path.dirname(d)) up.push(d);
  return Object.keys(dependencies).some((d) => !spare.test(d) && !up.some((u) => fs.existsSync(path.join(u, "node_modules", d, "package.json"))));
}
