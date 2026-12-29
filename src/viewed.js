import path from "node:path";
import * as store from "./store.js";

const MOST = 300;
const fileOf = (id) => path.join(store.agentDir(id), "viewed.json");
const read = (id) => ({ files: {}, parts: {}, ...store.read(fileOf(id), {}) });
const save = (id, all) => store.put(fileOf(id), JSON.stringify(all));

export function seen(id) {
  const { files, parts } = read(id);
  return { file: (key, mark) => files[key] === mark, part: (file, key) => !!parts[file]?.includes(key) };
}

export function mark(id, key, what) {
  const all = read(id);
  if (what) all.files[key] = what;
  else delete all.files[key];
  save(id, all);
}

export function accept(id, file, key, on) {
  const all = read(id);
  const mine = (all.parts[file] || []).filter((k) => k !== key);
  all.parts[file] = on ? [...mine, key].slice(-MOST) : mine;
  if (!all.parts[file].length) delete all.parts[file];
  save(id, all);
  return all.parts[file] || [];
}

export function trim(id, at, keys, files) {
  const all = read(id);
  const old = Object.keys(all.files).filter((k) => k.startsWith(at) && !keys.has(k));
  const gone = files ? Object.keys(all.parts).filter((f) => f.startsWith(files.at) && !files.has.has(f)) : [];
  if (!old.length && !gone.length) return;
  for (const k of old) delete all.files[k];
  for (const f of gone) delete all.parts[f];
  save(id, all);
}
