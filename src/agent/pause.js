import { send } from "../bus.js";
import * as box from "../box.js";
import * as broker from "../broker.js";
import { setStatus, runners, summary, addEvent, log, due, wake } from "./runners.js";

export function halt(r) {
  if (!r.paused) return;
  setStatus(r, "paused");
  return new Promise((done) => (r.release = done));
}

export function control(id, on) {
  const r = runners.get(id);
  box.hold(id, on);
  send({ op: "agent", agent: summary(r) });
  addEvent(r, { type: "note", text: on ? "You took control of the screen. Its next screen action waits for you." : "You handed the screen back." });
  log(r, { kind: "note", text: on ? "The user took control of the screen." : "The user handed the screen back." });
}

export function pause(id) {
  const r = runners.get(id);
  if (r.paused) return;
  r.paused = true;
  if (r.cut) Object.assign(r, { cut: false, again: true });
  addEvent(r, { type: "note", text: r.running ? "Pausing. It stops at its next step." : "Paused." });
  log(r, { kind: "note", text: "Paused by the user." });
  setStatus(r, "paused");
}

export function resume(id) {
  const r = runners.get(id);
  if (!r.paused && !r.cut) return;
  if (r.cut) Object.assign(r, { again: true, waits: 0 });
  r.paused = false;
  addEvent(r, { type: "note", text: "Resumed." });
  log(r, { kind: "note", text: "Resumed by the user." });
  const go = r.release;
  r.release = null;
  if (go) {
    setStatus(r, "working");
    go();
  } else if (r.running) setStatus(r, broker.list().some((q) => q.agentId === id) ? "waiting" : "working");
  else if (due(r) || r.again) wake(r);
  else setStatus(r, "idle");
}
