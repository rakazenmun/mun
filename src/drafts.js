import path from "node:path";
import * as store from "./store.js";
import { bus } from "./bus.js";

const MOST = 100;
const file = path.join(store.home, "drafts.json");
let list = store.read(file, {});

export const all = () => list;

// no spare copy, since a key you typed and deleted again would stay in there
function save() {
  if (Object.keys(list).length) store.put(file, JSON.stringify(list), { sure: true });
  else store.drop(file);
}

const text = (t, most = 200) => String(t ?? "").slice(0, most);
const part = (f) => (f.id ? { kind: "file", ...store.getUpload(String(f.id)), file: undefined } : { kind: "paste", text: text(f.text, 2e6), ...(f.name && { name: text(f.name) }), ...(f.lines && { lines: Number(f.lines) }) });

export function keep({ at, text: said, files = [], until, to }) {
  const key = text(at);
  const { [key]: old, ...rest } = list;
  list = rest;
  const parts = files.map(part).filter((f) => f.id || f.text);
  if (said || parts.length || until) list[key] = { text: text(said, 2e6), ...(parts.length && { files: parts }), ...(until && { until: { command: text(until.command, 1000), tries: text(until.tries), spot: text(until.spot) } }), ...(to && { to: text(to) }) };
  else if (!old) return;
  for (const k of Object.keys(list).slice(0, -MOST)) delete list[k];
  save();
}

// mun can end between the message going out and the page saying its box is empty
export function sent(said) {
  const gone = Object.keys(list).filter((k) => list[k].text.trim() === said && !list[k].files);
  for (const k of gone) delete list[k];
  if (gone.length) save();
}

function drop(mine) {
  const gone = Object.keys(list).filter(mine);
  for (const k of gone) delete list[k];
  if (gone.length) save();
}

bus.on("out", (p) => {
  if (p.op === "removed") drop((k) => k === `agent/${p.agentId}`);
  if (p.op === "projects") drop((k) => k.includes(" ") && !p.projects.some((x) => k.startsWith(`${x.id} `)));
});
