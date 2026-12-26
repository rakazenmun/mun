import fs from "node:fs";
import path from "node:path";

// pointing at something in the folder opens the folder itself, not the one above it
const firstIn = (folder) => (fs.existsSync(folder) && fs.readdirSync(folder).find((f) => !f.startsWith("."))) || "";

const within = (folder, at) => {
  const rel = path.relative(folder, at);
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

export function inside(places, file = "") {
  if (!places[0]?.folder) return "";
  const named = places.find((r) => r.name && file.startsWith(`${r.name}:`));
  const { folder } = named || places[0];
  const rest = named ? file.slice(named.name.length + 1).replace(/^\//, "") : file;
  const at = path.resolve(folder, rest || firstIn(folder));
  if (!places.some((r) => within(r.folder, at)) || !fs.lstatSync(at, { throwIfNoEntry: false })) return "";
  return at;
}
