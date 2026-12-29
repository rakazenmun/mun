import * as broker from "../broker.js";
import { runners, addEvent, setStatus, due } from "./runners.js";
import { halt } from "./setup.js";

export const busy = (r) => r.running || !!r.until || (due(r) && !["error", "budget", "paused"].includes(r.status));

let shut = false;
export const leaving = () => shut;
export const close = () => (shut = true);

// a red error with the work still in it scared people, and nothing was wrong
export function rest(r, text) {
  r.until = 0;
  if (r.paused) r.again = true;
  else {
    r.cut = true;
    addEvent(r, { type: "note", text, cut: true });
  }
  setStatus(r, r.paused ? "paused" : "idle");
}

const words = (r, how) => `${how} while ${r.data.name} was ${r.running ? "working" : r.until ? "waiting for its limit" : "about to start"}.`;

// unlike stop, what it hasn't read yet stays for when it goes on
export async function cut(id, how, most = 8000) {
  const r = runners.get(id);
  r.leaving = true;
  halt(id);
  broker.dropFor(id);
  if (!busy(r)) return true;
  if (!r.running) return rest(r, words(r, how)), true;
  r.why = words(r, how);
  r.abort.abort();
  r.release?.();
  r.release = null;
  for (const end = Date.now() + most; r.running && Date.now() < end; ) await new Promise((done) => setTimeout(done, 20));
  return !r.running;
}
