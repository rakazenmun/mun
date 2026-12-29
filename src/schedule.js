import * as store from "./store.js";
import { send } from "./bus.js";

export const repeats = ["once", "hour", "day", "weekday", "week"];

export function next(s, now = Date.now()) {
  if (s.repeat === "once") return s.at > now && !s.last ? s.at : null;
  const [h, m] = String(s.time || "09:00").split(":").map(Number);
  const d = new Date(now);
  if (s.repeat === "hour") {
    d.setMinutes(m, 0, 0);
    while (d.getTime() <= now) d.setTime(d.getTime() + 36e5);
    return d.getTime();
  }
  for (let i = 0; i < 9; i++) {
    d.setHours(h, m, 0, 0);
    const day = d.getDay();
    const fits = s.repeat === "day" || (s.repeat === "weekday" && day > 0 && day < 6) || (s.repeat === "week" && day === Number(s.day));
    if (fits && d.getTime() > now) return d.getTime();
    d.setDate(d.getDate() + 1);
  }
  return null;
}

export function forAgent(id) {
  return store.listSchedules().filter((s) => s.agentId === id);
}

function changed(id) {
  send({ op: "schedules", agentId: id, schedules: forAgent(id) });
  return forAgent(id);
}

export function add(id, input) {
  const text = String(input.text || "").trim();
  if (!text) throw new Error("Write what the agent should do.");
  if (!repeats.includes(input.repeat)) throw new Error("Pick how often it runs.");
  const s = { id: store.newId(), agentId: id, text, repeat: input.repeat, time: input.time || "09:00", day: Number(input.day) || 0, at: input.at ? new Date(input.at).getTime() : 0 };
  s.next = next(s);
  if (!s.next) throw new Error("That time has already passed.");
  store.saveSchedules([...store.listSchedules(), s]);
  return changed(id);
}

export function remove(id, sid) {
  store.saveSchedules(store.listSchedules().filter((s) => s.id !== sid));
  return changed(id);
}

const moved = (s, now) => s.next > now && s.repeat !== "once" && next(s, now) !== s.next && !(Math.abs(next(s, now) - s.last) < 300000);

const away = (s) => store.getAgentData(s.agentId)?.archived;

// nothing that came up while it was in the archive runs all at once when it's back
export function wake(id, now = Date.now()) {
  const mine = forAgent(id);
  const missed = mine.filter((s) => s.repeat === "once" && s.at <= now);
  for (const s of mine) s.next = next(s, now);
  if (mine.length) store.saveSchedules(store.listSchedules().filter((s) => s.next));
  return missed.map((s) => `The run set for ${new Date(s.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })} came up while it was archived, so it didn't run.`);
}

export function tick(run, now = Date.now()) {
  const all = store.listSchedules().filter((s) => !away(s));
  const due = all.filter((s) => s.next && s.next <= now);
  const off = all.filter((s) => moved(s, now));
  if (!due.length && !off.length) return;
  for (const s of off) s.next = next(s, now);
  for (const s of due) {
    s.last = now;
    s.next = next(s, now);
  }
  // saved before it runs so a crash right after can't run it twice
  store.saveSchedules(store.listSchedules().filter((s) => s.next));
  let failed;
  for (const s of due) {
    try {
      run(s);
    } catch (err) {
      failed ||= err;
    }
  }
  for (const id of new Set([...due, ...off].map((s) => s.agentId))) changed(id);
  if (failed) throw failed;
}
