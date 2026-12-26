import { app, api } from "./state.js";
import { touch } from "./phone.js";

let last = 0;

export function here() {
  if (Date.now() - last < (app.devices?.some((d) => d.alerts) ? 20000 : 60000) || !document.hasFocus()) return;
  last = Date.now();
  api("POST", "/api/here").catch(() => {});
}

// phones stay quiet while someone moves around in mun
export const track = (doc) => ["pointermove", "pointerdown", "keydown", "wheel", "touchmove"].forEach((ev) => doc.addEventListener(ev, here, { capture: true, passive: true }));

track(document);
document.addEventListener("visibilitychange", () => !document.hidden && touch.matches && here());
