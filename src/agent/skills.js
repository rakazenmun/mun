import * as asks from "../asks.js";
import * as skills from "../skills.js";
import { setStatus, log, addEvent, isLocal, members, pid } from "./runners.js";

const how = (r, signal) => ({
  signal,
  wait: () => setStatus(r, "waiting"),
  done: (req, choice, stopped) => log(r, { ...asks.entry(req), n: r.seq + 1, answer: asks.verdict(req, choice, stopped) }),
});

async function held(r, signal, fn) {
  const was = r.status;
  const out = await fn(how(r, signal));
  if (signal.aborted) throw new Error("Stopped.");
  if (r.status !== was) setStatus(r, was);
  return out;
}

const marks = (list) => Object.fromEntries(list.map((s) => [s.key, s.mark]));

const typing = (r) => r.inbox.some((m) => command(r, m));

export const early = (r, signal) => typing(r) || skills.askEarly(r.data, r.told, how(r, signal));

export function listed(r, signal) {
  const later = typing(r);
  return held(r, signal, (h) => skills.ready(r.data, r.told, h, later));
}

export function tell(r, all) {
  const had = JSON.stringify(r.told.skills || {});
  const now = marks(all);
  if (JSON.stringify(now) === had) return "";
  r.told.skills = now;
  return all.length ? skills.list(all, isLocal(r)) : "[skills] You have no skills to use now. The user turned them off, or they went away.";
}

export const hasSkills = (r) => Object.keys(r.told.skills || {}).length > 0;

// the smallest models read the list and forget it, and bigger ones start talking about skills when reminded
const tiny = (r) => isLocal(r) && /[:-][0-4](\.\d+)?b\b/i.test(r.data.model);
export const nudge = (r, ran) => (tiny(r) && hasSkills(r) && ![...ran.values()].some(Boolean) ? "[skills] If a skill above fits this, call use_skill with its name first." : "");

function keep(r, s, text) {
  r.told.used = { key: s.key, path: s.path, at: s.at, sha: s.sha, text };
  return text;
}

function command(r, m) {
  // one it only heard was for someone else
  const ask = m.from === "user" && m.typed && !m.late && skills.typed(m.text, members(pid(r)).map((x) => x.data.name));
  const s = ask && skills.find(r.data, r.told, ask.name);
  return s && !s.hidden && { s, args: ask.args };
}

async function run(r, m, signal) {
  const { s, args } = command(r, m) || {};
  if (!s) return "";
  if (!(await held(r, signal, (h) => skills.allow(r.data, s, h)))) return `[command] The user typed /${s.name}, but doesn't want its text used. Ask them what to do instead.`;
  addEvent(r, { type: "note", text: `Runs /${s.name}.` });
  return keep(r, s, skills.typedText(r.data, s, args, isLocal(r)));
}

// a message can come in while an ask for the one before it is open
export async function typedIn(r, signal) {
  const out = new Map();
  for (let m; (m = r.inbox.find((m) => !out.has(m.id))); ) out.set(m.id, await run(r, m, signal));
  return out;
}

export async function skillTool(r, input, signal, whole) {
  const s = skills.find(r.data, r.told, input.name);
  if (!s) throw new Error(`There is no skill called ${input.name || "that"}. Use a name from the [skills] list, or go on without one.`);
  const ran = r.told.used?.key === s.key && r.told.used.sha === s.sha;
  const file = String(input.file ?? "").trim();
  if (!r.told.skills?.[s.key] && !(ran && file)) throw new Error(`Only the user can start ${s.name}, by typing /${s.name}.`);
  if (!(await held(r, signal, (h) => skills.allow(r.data, s, h)))) throw new Error(`The user said not to use ${s.name}.`);
  if (file) {
    const { rel, text } = await held(r, signal, (h) => skills.part(r.data, s, file, h));
    return { output: `[skill] ${rel}, from ${s.name}:\n${text}`, label: `${s.name}/${rel}` };
  }
  const text = keep(r, s, skills.skillText(r.data, s, String(input.args ?? "").trim(), isLocal(r)));
  return whole ? { output: text, label: s.name } : { output: `Loaded ${s.name}. Its text comes next.`, label: s.name, follow: text };
}

export function again(r, most) {
  const all = skills.look(r.data, r.told).filter((s) => r.told.skills?.[s.key] === s.mark);
  const { used } = r.told;
  r.told.skills = marks(all);
  const mine = used && used.text.length <= most && skills.still(used);
  if (!mine) r.told.used = null;
  return [all.length && skills.list(all, isLocal(r)), mine && used.text].filter(Boolean).join("\n");
}
