import * as good from "../good.js";
import { called } from "../picks.js";
import { computer } from "../computer.js";
import { capOf } from "../advice.js";
import { provider } from "../providers/index.js";
import { addEvent, log } from "./runners.js";

const SLOW = 90e3;
const seen = new Map();

const jobOf = (r) => good.jobOf(r, r.events.findLast((e) => e.type === "msg" && e.dir !== "out")?.text);
const gb = (n) => `${(n / 1e9).toFixed(1)} GB`;

// one that's here already goes first, nobody wants to wait for a download
async function pick(list, key) {
  const have = list.length ? (await provider(key).models().catch(() => [])).map(good.plain) : [];
  const m = list.find((m) => have.includes(good.plain(m.tag))) || list[0];
  return m && { model: m.tag, name: m.name, ...(!have.includes(good.plain(m.tag)) && { size: gb(m.size) }) };
}

const swap = (m) => (m ? { swap: m } : {});

// a model mun never tried has only its size on disk to go by
async function less(r, key) {
  const model = good.plain(r.data.model);
  const size = good.score(model) ? 0 : (await provider(key).stock().catch(() => [])).find((m) => good.plain(m.tag) === model)?.size;
  return pick(good.smaller(model, jobOf(r), size), key);
}

export const lighter = async (r, key) => swap(await less(r, key));

export async function fitter(r, key, kind) {
  const c = await computer();
  return swap(await pick(good.instead(r.data.model, kind, Math.min(c.spare, capOf(c))), key));
}

// one slow step can be the model loading or a long file, two in a row is this computer
export async function pace(r, key, took) {
  const id = `${r.data.id} ${r.data.model}`;
  if (seen.get(id) === Infinity) return;
  const n = took > SLOW ? (seen.get(id) || 0) + 1 : 0;
  seen.set(id, n > 1 ? Infinity : n);
  if (n < 2) return;
  const m = await less(r, key);
  const [a, b] = [good.score(r.data.model), m && good.score(m.model)];
  const times = a && b ? good.times(a, b) : 0;
  const fast = times >= 1.8 ? `, and was about ${Math.round(times)} times as fast in our tests` : times >= 1.2 ? ", and was faster in our tests" : "";
  const text = `${called(r.data.model)} takes about ${Math.max(2, Math.round(took / 60e3))} minutes a step on this computer.${m ? ` ${m.name} is smaller${fast}.` : ""}`;
  addEvent(r, { type: "note", text, ...swap(m) });
  log(r, { kind: "note", text });
}
