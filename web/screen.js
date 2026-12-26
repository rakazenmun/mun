import { app, agentById } from "./state.js";
import { esc, $ } from "./text.js";
import { main } from "./draw.js";
import { boxReport, setting, boxBar, reportBtn } from "./box.js";

export const shown = (a) => app.box.screens?.[a.id]?.stage === "live";

export function screenCtl(a) {
  return a.held ? `<button class="btn small blue" data-act="screen" data-on="0">Hand Back</button>` : `<button class="btn small" data-act="screen" data-on="1">Take Control</button>`;
}

export function screenState(a) {
  const b = app.box;
  const s = b.screens?.[a.id] || {};
  const wait = (text) => `<div class="meter busy"><span style="width:30%"></span></div><div>${esc(text)}</div>`;
  if (b.status === "error") return `<div class="danger">${esc(b.error)}</div><button class="btn small" data-act="box-setup">Try Again</button>${boxReport(b)}`;
  if (setting(b)) return boxBar(b);
  if (s.stage === "error") return `<div class="danger">${esc(s.error)}</div><a class="btn small" href="#/boxlog">Show Log</a>${reportBtn}`;
  if (s.stage === "starting") return wait(`Starting ${a.name}'s desktop…`);
  if (s.stage === "ready" || s.stage === "connecting") return wait("Connecting to the screen…");
  if (s.stage === "live") return "";
  return `<div>${esc(a.name)}'s screen starts the first time it uses it.</div>`;
}

export function paintScreen() {
  for (const el of main.querySelectorAll(".screen[data-id]")) {
    const a = agentById(el.dataset.id);
    if (!a) continue;
    el.classList.toggle("on", shown(a));
    $(".screen-state", el).innerHTML = screenState(a);
  }
}

export const screenNote = (a) => (a.held ? `You have control. ${esc(a.name)} waits until you hand it back. Shift+Esc moves the keyboard out.` : `${esc(a.name)}'s own desktop in its box. Not your screen.`);

export async function leaveFull() {
  await window.mun?.fullDone();
  if (document.fullscreenElement) await document.exitFullscreen();
}

export function retryScreen(started) {
  for (const img of document.querySelectorAll(".screen.off img[src]")) {
    if (started && !app.box.screens?.[img.closest(".screen").dataset.id]) continue;
    img.closest(".screen").classList.remove("off");
    img.src = img.src.replace(/&t=\d+$/, "") + `&t=${Date.now()}`;
  }
}

document.addEventListener("error", (ev) => {
  if (!ev.target.matches?.(".screen img")) return;
  ev.target.closest(".screen").classList.add("off");
  ev.target.closest(".screen").classList.remove("on");
}, true);
document.addEventListener("load", (ev) => ev.target.matches?.(".screen img") && ev.target.closest(".screen").classList.add("on"), true);

// nobody sees it in a hidden window
const REST = 15000;
let away = 0;

export function rest() {
  if (document.hidden) away ||= Date.now();
  else away = 0;
  const off = away && Date.now() - away > REST;
  for (const img of document.querySelectorAll(".screen img")) {
    if (off && img.src) {
      img.dataset.src = img.src;
      img.removeAttribute("src");
    } else if (!off && img.dataset.src) {
      img.src = `${img.dataset.src.replace(/&t=\d+$/, "")}&t=${Date.now()}`;
      delete img.dataset.src;
    }
  }
}

document.addEventListener("visibilitychange", rest);
setInterval(() => {
  rest();
  if (!document.hidden) retryScreen(true);
}, 5000);
