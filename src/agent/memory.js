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

export function memoryTool(r, name, input) {
  if (name === "remember") {
    if (/^[\x21-\x7e]+$/.test(String(input.note || "").trim())) throw new Error("One word won't make sense later, so nothing was saved. Write the note as a whole sentence, like: The user's cat is called Milo.");
    const list = remember(r.data.id, input.note, true);
    return { output: `Saved as note ${list.length}.`, label: list.at(-1) };
  }
  const gone = notes(r)[Number(input.n) - 1];
  forget(r.data.id, Number(input.n), true);
  return { output: `Removed note ${input.n}. The others moved up.`, label: gone };
}

// a note saved mid job changed the system prompt and every call after it paid for the whole chat again
export const memo = (r) => (r.memo ??= notesText(r) || "");

function notesText(r) {
  const list = notes(payer(r));
  if (r.data.race) return list.length > 0 && `Notes from your memory:\n${list.map((n) => `- ${n}`).join("\n")}`;
  if (!list.length) return "Your memory is empty. Use remember to keep a short note that should outlast this chat, like the user's preferences or where things are.";
  return `Your memory notes, kept even when the chat is cleared. Use remember to add one and forget to drop one by number.\n${list.map((n, i) => `${i + 1}. ${n}`).join("\n")}`;
}
