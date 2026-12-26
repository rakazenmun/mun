import * as asks from "../asks.js";
import * as guide from "../guide.js";
import { setStatus, log, addEvent } from "./runners.js";

export async function guided(r, signal, near) {
  const was = r.status;
  const wait = () => setStatus(r, "waiting");
  const done = (req, choice, stopped) => log(r, { ...asks.entry(req), n: r.seq + 1, answer: asks.verdict(req, choice, stopped) });
  const list = await guide.ready(r.data, r.told, near, { signal, wait, done });
  if (signal.aborted) throw new Error("Stopped.");
  if (r.status !== was) setStatus(r, r.paused ? "paused" : was);
  return list;
}

export function follow(r, news, old = []) {
  if (news.length) addEvent(r, { type: "note", text: `Follows ${news.map((n) => n.key).join(" and ")}.` });
  if (old.length) addEvent(r, { type: "note", text: `No longer follows ${old.join(" and ")}.` });
  return guide.brief(r.told, news, old);
}

export async function nearby(r, calls, signal) {
  const { dirs, own } = guide.near(r.data, calls);
  const news = dirs.filter((d) => !r.told.dirs.includes(d));
  r.told.dirs.push(...news);
  const list = await guided(r, signal, news.filter((d) => !own.has(d)));
  return follow(r, guide.fresh(r.told, list));
}
