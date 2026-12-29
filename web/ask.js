import { steady } from "./steady.js";
import { track } from "./here.js";
import { room } from "./phone.js";

const root = document.documentElement;
const box = {
  all: "initial", display: "block", position: "fixed", inset: "0", width: "100%", height: "100%",
};
const page = { zoom: "1", display: "block", "content-visibility": "visible", animation: "none", transition: "none" };
const [own, phone] = document.styleSheets;
const dark = [...own.cssRules].find((r) => /prefers-color-scheme/.test(r.media?.mediaText)).media;
const usual = dark.mediaText;
let open = null;
let off = [];
let away = !document.hasFocus();

const pin = (el, css) => Object.entries(css).forEach(([k, v]) => el.style.setProperty(k, v, "important"));

export function bare(on) {
  for (const s of off) s.disabled = false;
  off = [];
  dark.mediaText = usual;
  root.style.removeProperty("color-scheme");
  if (!on) return;
  const scheme = getComputedStyle(root).colorScheme;
  off = [...document.styleSheets].filter((s) => ![own, phone].includes(s) && !s.disabled);
  for (const s of off) s.disabled = true;
  if (!/^(light|dark)$/.test(scheme)) return;
  dark.mediaText = scheme === "dark" ? "all" : "not all";
  pin(root, { "color-scheme": scheme });
}

export const asking = () => open?.id;
export const askDoc = () => open.frame.contentDocument;

export const rest = () => open.rest();

// the click that brings mun to the front landed on Allow
function watch(win) {
  win.addEventListener("blur", () => setTimeout(() => (away ||= !document.hasFocus())));
  win.addEventListener("focus", () => {
    if (away) open?.rest?.();
    away = false;
  });
}
watch(window);

const fit = () => open && pin(open.frame, { top: `${room.top}px`, height: `calc(100% - ${room.top + room.low}px)` });
addEventListener("resize", fit);

export function openAsk(id, html, hear, take, calm) {
  const frame = document.createElement("iframe");
  const scheme = getComputedStyle(root).colorScheme;
  open = { id, frame };
  frame.id = "ask";
  frame.popover = "manual";
  pin(frame, { ...box, "color-scheme": scheme });
  pin(root, page);
  root.append(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/phone.css" media="${phone.media.mediaText}"></head><body class="ask" style="opacity:0"><div class="veil"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="ask-title" tabindex="-1">${html}</div></div></body></html>`);
  doc.close();
  frame.title = doc.title = doc.querySelector("h2").textContent;
  doc.addEventListener("keydown", (ev) => ev.repeat && ev.key === "Enter" && ev.preventDefault());
  watch(frame.contentWindow);
  frame.contentWindow.onload = () => (doc.body.style.opacity = "");
  track(doc);
  open.rest = steady(doc, doc.querySelector(".sheet"), doc.querySelector(".actions"), calm);
  for (const k in hear) doc.addEventListener(k, hear[k]);
  frame.showPopover();
  fit();
  take ? focusAsk() : late(true);
}

// says how to get here while you're still typing. a line more would move the buttons
const late = (on) => {
  const el = askDoc().getElementById("ask-tab");
  if (!el) return;
  el.dataset.rest ??= el.textContent;
  told(on ? el.dataset.typing : el.dataset.rest, on);
};

function told(text, on = true) {
  const el = askDoc().getElementById("ask-tab");
  if (!el) return;
  el.textContent = text;
  el.classList.toggle("on", on);
}

// what you type while an ask comes up is for the message box
export function toPage(box, text) {
  document.body.inert = false;
  box.focus();
  document.execCommand("insertText", false, text);
  late(true);
}

export function focusAsk(again) {
  document.body.inert = true;
  late(false);
  if (again) told(again);
  open.frame.focus();
  open.frame.contentDocument.querySelector(".sheet").focus();
}

export function pressAsk(c) {
  focusAsk();
  const el = askDoc().querySelector(`.actions [data-c="${c}"]`);
  if (el && !el.parentElement.inert) el.click();
}

export function closeAsk() {
  open.frame.remove();
  open = null;
  document.body.inert = false;
  for (const k in page) root.style.removeProperty(k);
}
