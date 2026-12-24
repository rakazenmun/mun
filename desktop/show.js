import fs from "node:fs";
import path from "node:path";
import * as store from "../src/store.js";

// pointing at something in the folder opens the folder itself, not the one above it
const firstIn = (folder) => (fs.existsSync(folder) && fs.readdirSync(folder).find((f) => !f.startsWith("."))) || "";

export function inside(id, file = "") {
  const folder = store.getAgentData(id)?.folder;
  if (!folder) return "";
  const at = path.resolve(folder, file || firstIn(folder));
  if (!store.within(folder, at) || !fs.lstatSync(at, { throwIfNoEntry: false })) return "";
  return at;
}
