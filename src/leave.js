import * as agents from "./agent.js";
import * as fix from "./merge/fix.js";
import * as goal from "./goal.js";
import * as race from "./race.js";
import { bus, send } from "./bus.js";
import { landed } from "./store.js";

const on = ["working", "waiting", "limit"];

export const busy = () => [...(race.busy() ? ["The race"] : []), ...(fix.working() ? ["A merge"] : []), ...agents.all().filter((a) => on.includes(a.status) || goal.checking(a.id)).map((a) => a.name)];

// work that's cut off with no word left a red error, and the model never heard what ran
export async function leave() {
  agents.close();
  const ids = [...agents.runners.keys()];
  for (const id of ids) goal.shelve(id, "mun closed before it was done.");
  await Promise.all(ids.map((id) => agents.cut(id, "mun closed")));
  await landed(10000);
}

// quit when they're done
let next = null;
let timer = null;

export const quitting = () => !!next;

function set(go) {
  clearTimeout(timer);
  timer = null;
  next = go;
  send({ op: "quitting", on: !!go });
  look();
}

// one agent hands work to the next a moment after it's done itself
function look() {
  if (!next || timer || busy().length) return;
  timer = setTimeout(() => {
    timer = null;
    if (next && !busy().length) next();
  }, 1500);
}

export const later = (go) => set(go);
export const cancel = () => next && set(null);
bus.on("out", (p) => ["agent", "goal", "race", "merge", "routing", "removed"].includes(p.op) && look());
