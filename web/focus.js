import { app } from "./state.js";
import { $ } from "./text.js";
import { main, sheet } from "./draw.js";
import { touch } from "./phone.js";

let held = null;
let back = null;
let typed = 0;
let tabbed = false;

const talk = "#feed, #room, .composer";
const has = ["id", "name", "href", "type"];
const place = () => `${app.project} ${app.view}`;
const stops = "a[href], button, input, select, textarea, summary, [tabindex='0']";
const keyOf = (el) => el.localName + [...el.attributes].filter((a) => has.includes(a.name) || a.name.startsWith("data-")).map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join("");

export function hold(el) {
  const up = el.parentElement?.closest("[id], [data-n], [data-task]");
  const key = `${up ? keyOf(up) + " " : ""}${keyOf(el)}`;
  const all = [...main.querySelectorAll(stops)];
  const spot = el.closest(talk) ? -1 : all.indexOf(el);
  const act = `:is(a, button)[data-act="${el.dataset.act}"]`;
  return { el, key, place: place(), at: [...document.querySelectorAll(key)].indexOf(el), before: all.slice(0, Math.max(0, spot)), act, nth: [...main.querySelectorAll(act)].indexOf(el) };
}

export const keep = (el) => (back = hold(el));

function findHeld({ el, key, at, before, act, nth }) {
  if (el.isConnected) return el;
  const all = document.querySelectorAll(key);
  if (all.length) return all[at] || all[all.length - 1];
  const same = ["data-id", "data-task", "data-project", "data-key", "data-dir"].filter((k) => el.hasAttribute(k)).map((k) => `[${k}="${CSS.escape(el.getAttribute(k))}"]`);
  const mine = same.length && $(same.map((k) => `button${k}, a${k}`).join(), main);
  if (mine) return mine;
  if (!before.length) return null;
  const next = main.querySelectorAll(act);
  if (next.length) return next[nth] || next[next.length - 1];
  const seen = (list) => list.findLast((x) => !x.disabled && x.getClientRects().length);
  return seen(before) || seen([...main.querySelectorAll(stops)].slice(0, before.length));
}

export function focusTop() {
  const h = [...main.querySelectorAll("h1")].find((x) => x.getClientRects().length) || main;
  h.tabIndex = -1;
  h.focus({ preventScroll: true });
}

export function focusPage() {
  const box = !touch.matches && $(".composer textarea:not(:disabled)", main);
  box ? box.focus({ preventScroll: true }) : focusTop();
}

export function giveBack(was) {
  const el = findHeld(was);
  if (!el?.getClientRects().length) return focusPage();
  el.focus({ preventScroll: true });
  if (document.activeElement !== el) return focusTop();
  // Chat in another project has the same box
  if (el !== was.el && was.place === place() && keyOf(el) === keyOf(was.el) && el.matches("textarea, input")) {
    if (was.el.value !== el.value) el.value = was.el.value;
    if (was.el.selectionStart !== null) el.setSelectionRange(was.el.selectionStart, was.el.selectionEnd);
  }
}

const writes = "textarea, input:not([type=checkbox], [type=radio], [type=range], [type=file])";

// the field you were in when something came up over the page
export const wasIn = () => back?.el.isConnected && back.el.matches(writes) && main.contains(back.el) && back.el;

export function handBack() {
  if (!sheet.hidden) return $(".sheet, #pal-q", sheet).focus();
  if (back) giveBack(back);
  back = null;
}

document.addEventListener("keydown", (ev) => (tabbed = ev.key === "Tab"), true);
document.addEventListener("focusin", (ev) => {
  held = hold(ev.target);
  if (tabbed && !ev.target.closest(".composer")) uncover(ev.target);
});
document.addEventListener("focusout", ({ target }) => {
  if (document.hasFocus()) queueMicrotask(() => held?.el === target && target.isConnected && !target.disabled && (held = null));
});
new MutationObserver(() => {
  if (!held || document.activeElement !== document.body || (held.el.isConnected && held.el.disabled)) return;
  sheet.hidden || held.el.isConnected ? giveBack(held) : $(".sheet, #pal-q", sheet).focus();
}).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });

function uncover(el) {
  const head = $(".head.sticky", main);
  const foot = $(".composer, .notes-bar:not(:empty)", main);
  main.style.scrollPadding = `${head && getComputedStyle(head).position === "sticky" ? head.offsetHeight : 0}px 0 ${foot ? foot.offsetHeight + ($(".newest", main) ? 50 : 16) : 0}px`;
  el.closest(".bubble.long:not(.open)")?.nextElementSibling.click();
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
}

// keys
export const typing = () => (typed = Date.now());
export const inText = () => document.activeElement.matches("mun-term iframe") || (document.activeElement.matches("textarea, input") && (document.activeElement.value || Date.now() - typed < 2000));

// words you say go in the box too
export const writing = () => inText() || !!$("form.hears", main);

export function tab(ev) {
  const all = [...sheet.querySelectorAll("button, input, select, textarea, a[href], summary, iframe, [tabindex='0']")].filter((el) => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length);
  const on = document.activeElement;
  const box = $(".sheet", sheet);
  if (box.contains(on) && !(ev.shiftKey ? on === all[0] || on === box : on === all.at(-1))) return;
  ev.preventDefault();
  if (box.contains(on)) (ev.shiftKey ? all.at(-1) : all[0])?.focus();
  else box.focus();
}
