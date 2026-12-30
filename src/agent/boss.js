import { closeFor } from "../providers/apps/session.js";
import { isLocal } from "./runners.js";
import { names, acts, prompt, tools } from "../boss/words.js";

// the boss needs all of mun and all of mun needs the run loop, so it signs in here when mun starts
let desk = null;
export const onBoss = (x) => (desk = x);

export const isBoss = (r) => !!r.data.boss;
export const has = (r, name) => isBoss(r) && names.has(name);
export const call = (r, call, ctx) => desk.call(r, call, ctx);
export const news = (r) => desk.news(r);
export { prompt, tools };

// its cards say what happened, so one more model call only to say it again is spared
export const closes = (r, calls) => isBoss(r) && calls.some((c) => acts.has(c.name)) && calls.every((c) => names.has(c.name) && c.name !== "read_agent");

// a small model starts the first of two jobs and forgets what comes after, so it's told once
const second = /\b(?:then|once|after(?:wards)?|when|another)\b/i;
const yours = /\b(?:which|compare|better|best|pick)\b/i;
const asked = new WeakMap();

export function more(r, calls, due) {
  if (isBoss(r)) desk.release();
  if (due || !isBoss(r) || !isLocal(r) || r.asker !== "user" || !calls.every((c) => c.name === "start_agent")) return "";
  if (calls.length > 1 && yours.test(r.asked || "")) return desk.waitFor(r), "";
  const n = r.events.findLast((e) => e.type === "msg" && e.dir === "in")?.n;
  if (asked.get(r) === n || !second.test(r.asked || "") || calls.some((c) => c.input?.after?.length)) return "";
  asked.set(r, n);
  return "[mun] That's started. If the user asked for something that comes after it, start that now too with start_agent and after. If they didn't, answer with one short line.";
}

const gone = "[answer] mun took this out of the chat. Read the agent again if you need it.";
const block = /^ *\[answer\] .*\n(?: *> .*(?:\n|$))+/gm;
const fold = (s) => s.replace(block, (all) => `${gone}${all.endsWith("\n") ? "\n" : ""}`);
// a long answer can lose its middle to a trim, so what a tool gave goes from the first word on
const rest = (s) => s.replace(/^ *\[answer\] [\s\S]*/m, gone);

// every place where a company's chat keeps text that mun gave
function each(history, fn) {
  for (const m of history) {
    if (["assistant", "model"].includes(m.role) || m.type === "function_call") continue;
    if (typeof m.output === "string") m.output = fn(m.output, rest);
    if (typeof m.content === "string") m.content = fn(m.content, m.role === "tool" ? rest : fold);
    for (const x of m.results || []) x.output = fn(x.output, rest);
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (typeof b.text === "string") b.text = fn(b.text, fold);
      if (typeof b.content === "string") b.content = fn(b.content, rest);
      for (const x of Array.isArray(b.content) ? b.content : []) if (typeof x.text === "string") x.text = fn(x.text, rest);
    }
    for (const p of m.parts || []) {
      if (typeof p.text === "string") p.text = fn(p.text, fold);
      const got = p.functionResponse?.response;
      for (const k of ["output", "error"]) if (typeof got?.[k] === "string") got[k] = fn(got[k], rest);
    }
  }
}

// a summary would keep them as if they were yours, so that waits for your next message
export const mayCut = (r) => !isBoss(r) || !heard(r.history);

export function heard(history) {
  let any = false;
  each(history, (s, cut) => {
    any ||= cut(s) !== s;
    return s;
  });
  return any;
}

// an agent's words stay for one turn, so nothing in them is still around when you write the next message
export function forget(r) {
  if (!isBoss(r) || !heard(r.history)) return;
  each(r.history, (s, cut) => cut(s));
  // claude code and the other apps keep a chat of their own with those words in it, so they start a new one
  closeFor(r.data.id);
  for (const m of r.history) delete m.turn;
}
