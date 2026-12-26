import fs from "node:fs";
import path from "node:path";
import * as store from "../src/store.js";
import { rootOf, roots } from "../src/roots.js";

// pointing at something in the folder opens the folder itself, not the one above it
const firstIn = (folder) => (fs.existsSync(folder) && fs.readdirSync(folder).find((f) => !f.startsWith("."))) || "";

export function inside(id, file = "") {
  const agent = store.getAgentData(id);
  if (!agent?.folder) return "";
  const named = roots(agent).find((r) => r.name && file.startsWith(`${r.name}:`));
  const folder = named?.folder ?? agent.folder;
  const rest = named ? file.slice(named.name.length + 1).replace(/^\//, "") : file;
  const at = path.resolve(folder, rest || firstIn(folder));
  if (!rootOf(agent, at) || !fs.lstatSync(at, { throwIfNoEntry: false })) return "";
  return at;
}
