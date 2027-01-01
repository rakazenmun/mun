import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as good from "../good.js";
import * as store from "../store.js";
import * as agents from "../agent.js";
import { short } from "../files.js";
import { roots, nameFor } from "../roots.js";
import { line } from "../trigger.js";
import { pick, models, spot } from "../term/serve.js";
import { isLocal } from "../agent/runners.js";
import { book, busy } from "./book.js";

export const low = (s) => String(s ?? "").trim().toLowerCase();
export const both = (l) => (l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : l[0] || "");
const projectOf = (a) => store.getProject(a.project || "main")?.name || "";

// agents
export function titles() {
  const all = agents.all();
  const twice = (a) => all.some((x) => x !== a && low(x.name) === low(a.name));
  return new Map(all.map((a) => [a.id, line(twice(a) ? `${a.name} in ${projectOf(a)}` : a.name).slice(0, 60)]));
}

export const titleOf = (id) => titles().get(id) || "";

export function agent(name) {
  const all = titles();
  const n = low(name).replace(/^@/, "");
  const hits = agents.all().filter((a) => low(all.get(a.id)) === n || low(a.name) === n || a.id === String(name).trim());
  const one = hits.length > 1 ? hits.filter((a) => low(all.get(a.id)) === n) : hits;
  if (one.length === 1) return one[0];
  if (hits.length) throw new Error(`There's more than one ${hits[0].name}: ${both(hits.map((a) => all.get(a.id)))}. Say which one.`);
  const away = store.shelf().find((a) => low(a.name) === n);
  if (away) throw new Error(`${away.name} is in the archive. Only the user can bring it back, in the Archive.`);
  throw new Error(`No agent is called ${String(name).slice(0, 60)}. ${all.size ? `There's ${both([...all.values()].slice(-20))}.` : "There are no agents yet."}`);
}

// a job keeps the name you gave it here, even when mun had to add a number to it
export function job(name) {
  const n = low(name).replace(/^@/, "");
  const all = titles();
  const j = book.jobs.findLast((j) => j.state !== "dropped" && (j.agentId ? all.has(j.agentId) || busy.includes(j.state) : true) && [j.name, j.asked, all.get(j.agentId)].some((x) => low(x) === n));
  const twins = agents.all().filter((a) => low(a.name) === n);
  return j?.agentId && twins.length > 1 && low(all.get(j.agentId)) !== n ? undefined : j;
}

// folders
export function places() {
  const out = [];
  for (const a of agents.all().toReversed()) for (const x of roots(a)) {
    const folder = x.git?.repo || x.folder;
    if (store.under(store.home, folder) || out.some((p) => store.sameDir(p.folder, folder)) || !fs.existsSync(folder)) continue;
    out.push({ name: nameFor(folder, out.map((p) => p.name)), folder, agent: a });
  }
  return out;
}

export const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const yours = (r, re) => r.events.some((e) => e.type === "msg" && e.dir === "in" && e.from === "user" && re.test(e.text));
const wrote = (r, text) => yours(r, new RegExp(`(?<![\\w./\\\\~-])${esc(text)}[\\\\/]?(?![\\w/\\\\~-]|\\.\\w)`));
const said = (r, name) => yours(r, new RegExp(`(?<!\\w)${esc(name)}(?!\\w)`, "i"));

// the folders your message names in full
const full = (p) => p.replace(/^~(?=$|[\\/])/, os.homedir());
const inAsk = (r) => [...String(r.asked || "").matchAll(/"([^"\n]+)"|'([^'\n]+)'|`([^`\n]+)`|(\S+)/g)].map((m) => full(m[1] || m[2] || m[3] || m[4].replace(/[.,:;!?)]+$/, ""))).filter((p) => path.isAbsolute(p) && path.dirname(p) !== p && fs.statSync(p, { throwIfNoEntry: false })?.isDirectory());

export function place(r, where, follows) {
  const all = places();
  const want = String(where ?? "").trim().replace(/(?<=.)[\\/]+$/, "");
  const names = all.slice(0, 12).map((p) => p.name);
  // without where it got an empty folder, or the one another agent works in
  const own = want ? [] : inAsk(r);
  if (own.length && !(all.length === 1 && own.some((p) => store.under(all[0].folder, p)))) throw new Error(`The user named ${both(own)}. Give ${own.length > 1 ? "the right one" : "that"} as where, or new for an empty folder.`);
  if (!want && all.length === 1) return all[0];
  // a small model takes a new folder for work on something you already have
  if (low(want) === "new" && all.length && isLocal(r) && /\b(?:fix|change|update|rename|refactor|remove|improve)\b/i.test(r.asked || "") && !/\b(?:new|empty)\b/i.test(r.asked)) throw new Error(`The user didn't say where. Ask them in one short line: ${both(names)}?`);
  if (low(want) === "new" || (!want && !all.length)) return {};
  if (!want) throw new Error(`Say where it should work: ${both([...names, "new"])}. If the user didn't say, ask them.`);
  const at = full(want);
  const hit = all.find((p) => low(p.name) === low(want)) || (path.isAbsolute(at) && all.find((p) => store.sameDir(p.folder, at)));
  // a small model picks any folder when you named none
  if (hit && !follows && all.length > 1 && isLocal(r) && ![hit.name, ...agents.all().filter((a) => roots(a).some((x) => store.sameDir(x.git?.repo || x.folder, hit.folder))).map((a) => a.name)].some((n) => said(r, n))) throw new Error(`The user didn't say where. Ask them in one short line: ${both(names)}, or a new folder?`);
  if (hit) return hit;
  // a folder nobody works in yet only counts when you wrote it yourself
  if (!path.isAbsolute(at) || !wrote(r, want)) throw new Error(`mun doesn't know the folder ${want.slice(0, 80)}. ${names.length ? `It knows ${both(names)}. ` : ""}Ask the user for its full path.`);
  if (!fs.existsSync(at)) throw new Error(`There's no folder at ${want}. Ask the user where it is.`);
  return { name: nameFor(at), folder: spot(at) };
}

export const placeLine = () => {
  const all = places();
  if (!all.length) return "";
  return `Folders with agents in them: ${all.slice(0, 20).map((p) => `${line(p.name)} (${line(short(p.folder))})`).join(", ")}.`;
};

// models
const last = (a) => agents.get(a.id).spend.runs.at(-1)?.at || a.added;

const fails = (a, kind) => !!good.why(store.getKey(a.keyId), a.model, kind);

export async function model(r, name, at, kind) {
  const near = at.folder && agents.all().filter((a) => roots(a).some((x) => store.sameDir(x.git?.repo || x.folder, at.folder)));
  const has = (list) => (list || []).filter((a) => store.getKey(a.keyId)).toSorted((a, b) => last(b) - last(a))[0];
  const like = has(near) || has(agents.all()) || r.data;
  // only another model on this computer steps in, since one with a key would cost money you didn't ask for
  const twin = (fails(like, kind) && has([...agents.all(), r.data].filter((a) => store.getKey(a.keyId)?.provider === "ollama" && !fails(a, kind)))) || like;
  // a model you never named could cost more than yours, so it's left out
  const want = low(name).split(/[\s:/-]+/).some((w) => w.length > 2 && said(r, w)) ? low(name) : "";
  if (!want) return twin.keyId ? { keyId: twin.keyId, model: twin.model, ...(twin !== r.data && { think: twin.think }) } : pick({ kind }, null);
  try {
    return await pick({ model: String(name).trim() }, twin);
  } catch {}
  const parts = want.split(/[\s-]+/).filter(Boolean);
  const hits = (await models()).keys.flatMap((k) => k.models.filter((m) => parts.every((p) => low(m).includes(p))).map((m) => ({ key: k.key, model: m })));
  const names = [...new Set(hits.map((h) => h.model))];
  if (names.length === 1) return pick(hits[0], twin);
  throw new Error(names.length ? `More than one model fits ${name}: ${both(names.slice(0, 8))}. Say which one.` : `None of the user's keys has a model called ${String(name).slice(0, 60)}.`);
}
