import { runners, addEvent, wake } from "./runners.js";

export const AGAIN = (process.env.MUN_RETRY_SECONDS || "5,20,60").split(",").map(Number);

const LOOK = Number(process.env.MUN_LOOK_MS) || 30000;
const holds = new Map();

export function held(key, model) {
  const at = holds.get(`${key.id}/${model}`) || 0;
  return at > Date.now() ? at : 0;
}

export function hold(key, model, until) {
  const id = `${key.id}/${model}`;
  if (holds.get(id) >= until) return;
  holds.set(id, until);
  const wait = () => setTimeout(check, Math.min(until - Date.now(), LOOK)).unref();
  const check = () => {
    if (holds.get(id) !== until) return;
    if (until > Date.now()) return wait();
    holds.delete(id);
    for (const r of runners.values()) {
      if (!r.until || r.data.keyId !== key.id || r.data.model !== model) continue;
      r.until = 0;
      addEvent(r, { type: "note", text: "The limit has reset, so it's trying again." });
      wake(r);
    }
  };
  wait();
}
