import { app } from "./state.js";
import { esc } from "./text.js";

export const setting = (b) => ["starting", "downloading", "pulling", "building"].includes(b.status);

function boxStep(b) {
  return {
    off: "Starting…",
    starting: app.box.system === "darwin" ? "Starting the Linux VM. The first time, this downloads about 1 GB…" : "Starting the box engine…",
    downloading: `Downloading Lima${b.pct == null ? "" : ` ${b.pct}%`}…`,
    pulling: "Downloading the box image…",
    building: "Building the screen. The first time takes a few minutes…",
  }[b.status];
}

export function boxBar(b) {
  return `<div class="meter ${b.pct == null ? "busy" : ""}"><span style="width:${b.pct ?? 30}%"></span></div><div class="muted">${esc(boxStep(b) || "")}</div>`;
}

export function boxHtml() {
  const b = app.box;
  if (!app.settings.boxes) return `<span class="muted">Off. Commands run on this computer and need your OK each time.</span>`;
  if (setting(b)) return `<div class="grow">${boxBar(b)}</div><button class="btn small" data-act="box-cancel">Cancel</button>`;
  const line = b.status === "ready" ? `Ready. ${b.boxes.length} box${b.boxes.length === 1 ? "" : "es"} running. Commands run without asking.` : b.status === "error" ? b.error : boxStep(b);
  return `<span class="grow ${b.status === "error" ? "danger" : ""}">${esc(line || "")}</span>${b.status === "error" ? `<button class="btn small" data-act="box-setup">Try Again</button>${boxReport(b)}` : ""}<a class="btn small" href="#/boxlog" aria-label="Log of the boxes">Log</a>`;
}

export function wallHtml() {
  const w = app.wall;
  const more = w.holdsNet ? "" : " Windows can't hold back the internet, so they can always go online.";
  if (!w.on) return `<span class="muted">Off. Commands run with your access and can reach outside the folder.</span>`;
  if (w.status === "error") return `<span class="grow danger">${esc(w.why)}${w.fix ? ` ${esc(w.fix)}` : ""}</span><button class="btn small" data-act="wall-check">Try Again</button>`;
  return `<span class="muted">${w.status === "ready" ? `On.${more} Agents with full access aren't walled in.` : "Checking…"}</span>`;
}

export const reportBtn = `<button class="btn small" data-report>Report a Problem</button>`;
export const boxReport = (b) => (b.error.startsWith("You cancelled") ? "" : reportBtn);
