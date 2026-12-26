import { app, api } from "./state.js";

let last = 0;

function here() {
  if (Date.now() - last < 20000 || !document.hasFocus() || !app.devices?.some((d) => d.alerts)) return;
  last = Date.now();
  api("POST", "/api/here").catch(() => {});
}

// phones stay quiet while someone moves around in mun
export const track = (doc) => ["pointermove", "pointerdown", "keydown", "wheel", "touchmove"].forEach((ev) => doc.addEventListener(ev, here, { capture: true, passive: true }));

track(document);
