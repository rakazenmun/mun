import { $ } from "./text.js";

export const main = document.getElementById("main");
export const sheet = document.getElementById("sheet");

// toasts
export function say(text, now) {
  const line = document.createElement("div");
  line.textContent = text;
  document.getElementById(now ? "say-now" : "say").append(line);
  setTimeout(() => line.remove(), 8000);
}

export function toast(text, act) {
  const t = document.getElementById("toast");
  say(text);
  t.textContent = text;
  if (act) {
    const b = document.createElement("button");
    Object.assign(b, { className: "link", textContent: act.text, onclick: () => {
      t.hidden = true;
      Promise.resolve(act.run()).catch((err) => toast(err.message));
    } });
    t.append(" ", b);
  }
  const box = $(".composer", main);
  t.style.bottom = box ? box.offsetHeight + "px" : "";
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), act ? 8000 : Math.max(2600, text.length * 60));
}

// scroll
let low = true;

function endTop() {
  const feed = $("#feed", main);
  const panel = $(".split > .panel", main);
  let end = main.scrollHeight;
  if (feed && panel && panel.offsetTop >= feed.offsetTop + feed.parentElement.offsetHeight) end = feed.parentElement.getBoundingClientRect().bottom - main.getBoundingClientRect().top + main.scrollTop + $(".composer", main).offsetHeight + 16;
  return Math.max(0, Math.min(end, main.scrollHeight) - main.clientHeight);
}

export const atEnd = () => Math.abs(endTop() - main.scrollTop) < 240;

// a chat that only just scrolled moved away from the button the keyboard was on
function spare() {
  const el = document.activeElement;
  if (!main.contains(el) || el === main || el.closest(".composer, .head.sticky") || !el.matches("a, button, summary, input, select") || !el.matches(":focus-visible")) return Infinity;
  const top = $(".head.sticky", main)?.getBoundingClientRect().bottom || main.getBoundingClientRect().top;
  return Math.max(0, el.getBoundingClientRect().top - top - 8);
}

export const newest = `<button type="button" class="newest" data-act="newest" title="Jump to newest" aria-label="Jump to newest" hidden><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3.5 8.5L8 13l4.5-4.5"/></svg></button>`;

function paintNewest() {
  const b = $(".newest", main);
  if (b) b.hidden = atEnd();
}

export let jumped = 0;

export function scrollEnd(force) {
  if (!force && !atEnd()) return paintNewest();
  const was = main.scrollTop;
  main.scrollTop = Math.min(endTop(), was + spare());
  if (main.scrollTop !== was) jumped = Date.now();
  low = true;
  paintNewest();
}

main.addEventListener("scroll", () => {
  low = atEnd();
  paintNewest();
});
main.addEventListener("load", (ev) => low && ev.target.closest("#feed, #room") && scrollEnd(true), true);
addEventListener("resize", () => (low && $(".composer", main) ? scrollEnd(true) : paintNewest()));

// a redraw between the press and the release took the button away, and the click was lost
let held = null;
let free = () => {};
let soon = 0;
export const calm = () => held;

function hold(ms) {
  held ||= new Promise((done) => (free = () => ((held = null), done())));
  clearTimeout(soon);
  soon = setTimeout(() => free(), ms);
}

addEventListener("pointerdown", () => hold(1000), true);
for (const k of ["pointerup", "pointercancel"]) addEventListener(k, () => held && hold(50), true);
addEventListener("click", () => held && hold(0), true);

// redraw
const due = new Map();
let drawing = 0;
let took = 0;

// every new word drew the whole thought again, and a long one froze the window for seconds
export function drawSoon(key, draw) {
  due.set(key, draw);
  drawing ||= setTimeout(async () => {
    await held;
    const start = performance.now();
    drawing = 0;
    for (const [k, f] of [...due]) {
      due.delete(k);
      f();
      took = performance.now() - start;
      if (took > 30) break;
    }
    const next = [...due][0];
    if (next) drawSoon(...next);
  }, Math.min(1000, Math.max(16, took * 5)));
}

// later
const set = {};
export const later = (tools) => Object.assign(set, tools);
export const render = () => set.render();
export const rerender = () => set.rerender();
export const palKey = (ev) => set.palKey(ev);
export const nextKey = (ev) => set.nextKey(ev);
export const shortcut = (ev) => set.shortcut(ev);
