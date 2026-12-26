import * as store from "./store.js";

const MOST = 1000;
const done = new Map();

const sentAs = (id) => store.chatLog().findLast((m) => m.once === id);

export const read = (id) => (/^[\w-]{8,64}$/.test(id || "") ? id : "");
export const landed = async (id) => !!(sentAs(id) || (await done.get(id)?.out.then(() => true, () => false)));

// a phone that loses its line can't tell if a message went out, so it sends the same one again with the same id
export function once(id, what, run) {
  if (!id) return run();
  const old = done.get(id);
  if (old) {
    if (old.what !== what) throw new Error("That was already used for something else.");
    return old.out;
  }
  const chat = sentAs(id);
  if (chat) return chat;
  const out = new Promise((ok) => ok(run()));
  done.set(id, { what, out });
  out.catch(() => done.delete(id));
  if (done.size > MOST) done.delete(done.keys().next().value);
  return out;
}
