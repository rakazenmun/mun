import path from "node:path";
import * as store from "../store.js";
import { send } from "../bus.js";
import { keep } from "./disk.js";
import { runners, payer } from "./runners.js";

export function notes(r) {
  return store.read(path.join(r.dir, "memory.json"), []);
}

function setNotes(r, list, own) {
  keep(r, "memory.json", list, { sure: true, keep: true });
  if (!own) r.memo = null;
  send({ op: "memory", agentId: r.data.id, notes: list });
  return list;
}

export function remember(id, note, own) {
  const r = runners.get(id);
  const text = String(note || "").trim();
  if (!text) throw new Error("Write the note first.");
  return setNotes(r, [...notes(r), text.slice(0, 500)], own);
}

export function forget(id, n, own) {
  const r = runners.get(id);
  const list = notes(r);
  if (!list[n - 1]) throw new Error(`There is no note ${n}. You have ${list.length}.`);
  list.splice(n - 1, 1);
  return setNotes(r, list, own);
}

// numbers stay as the agent last read them, two forgets in one go took the wrong second note
const seen = (r) => (r.seen ??= [...notes(r)]);

export function memoryTool(r, name, input) {
  const list = seen(r);
  if (name === "remember") {
    const note = String(input.note || "").trim().slice(0, 500);
    if (/^[\x21-\x7e]+$/.test(note)) throw new Error("One word won't make sense later, so nothing was saved. Write the note as a whole sentence, like: The user's cat is called Milo.");
    if (note && notes(r).includes(note) && list.includes(note)) return { output: `You already have this as note ${list.indexOf(note) + 1}.`, label: note };
    remember(r.data.id, note, true);
    return { output: `Saved as note ${list.push(note)}.`, label: note };
  }
  const n = Number(input.n);
  const gone = list[n - 1];
  const at = gone ? notes(r).indexOf(gone) : -1;
  if (at < 0) throw new Error(`There is no note ${input.n}. You have ${notes(r).length}.`);
  forget(r.data.id, at + 1, true);
  list[n - 1] = null;
  return { output: `Removed note ${n}. The others keep their numbers.`, label: gone };
}

// a note saved mid job changed the system prompt and every call after it paid for the whole chat again
export function memo(r) {
  if (r.memo) return r.memo;
  r.seen = [...notes(r)];
  return (r.memo = notesText(r) || "");
}

function notesText(r) {
  const list = notes(payer(r));
  if (r.data.race) return list.length > 0 && `Notes from your memory:\n${list.map((n) => `- ${n}`).join("\n")}`;
  if (!list.length) return "Your memory is empty. Use remember to keep a short note that should outlast this chat, like the user's preferences or where things are.";
  return `Your memory notes, kept even when the chat is cleared. Use remember to add one and forget to drop one by number.\n${list.map((n, i) => `${i + 1}. ${n}`).join("\n")}`;
}
