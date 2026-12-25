import { $ } from "./text.js";
import { main, sheet } from "./draw.js";

let held = null;
let back = null;
let typed = 0;

const has = ["id", "name", "href", "type"];
const keyOf = (el) => el.localName + [...el.attributes].filter((a) => has.includes(a.name) || a.name.startsWith("data-")).map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join("");

export function hold(el) {
  const up = el.parentElement?.closest("[id], [data-n], [data-task]");
  const key = `${up ? keyOf(up) + " " : ""}${keyOf(el)}`;
  return { el, key, at: [...document.querySelectorAll(key)].indexOf(el) };
}

export const keep = (el) => (back = hold(el));

function findHeld({ el, key, at }) {
  if (el.isConnected) return el;
  const all = document.querySelectorAll(key);
  if (all.length) return all[at] || all[all.length - 1];
  const same = ["data-id", "data-task", "data-project", "data-key"].filter((k) => el.hasAttribute(k)).map((k) => `[${k}="${CSS.escape(el.getAttribute(k))}"]`);
  return same.length ? $(same.map((k) => `button${k}, a${k}`).join(), main) : null;
}

export function focusTop() {
  const h = $("h1", main) || main;
  h.tabIndex = -1;
  h.focus({ preventScroll: true });
}

export function focusPage() {
  const box = $(".composer textarea:not(:disabled)", main);
  box ? box.focus({ preventScroll: true }) : focusTop();
}

export function giveBack(was) {
  const el = findHeld(was);
  if (!el?.getClientRects().length) return focusPage();
  el.focus({ preventScroll: true });
  if (el !== was.el && el.matches("textarea, input") && was.el.value !== el.value) {
    el.value = was.el.value;
    if (was.el.selectionStart !== null) el.setSelectionRange(was.el.selectionStart, was.el.selectionEnd);
  }
}

export function handBack() {
  if (!sheet.hidden) return $(".sheet, #pal-q", sheet).focus();
  if (back) giveBack(back);
  back = null;
}

document.addEventListener("focusin", (ev) => (held = hold(ev.target)));
document.addEventListener("focusout", (ev) => {
  if (document.hasFocus()) queueMicrotask(() => held?.el === ev.target && ev.target.isConnected && (held = null));
});
new MutationObserver(() => {
  if (held && !held.el.isConnected && document.activeElement === document.body) sheet.hidden ? giveBack(held) : $(".sheet, #pal-q", sheet).focus();
}).observe(document.body, { childList: true, subtree: true });

// keys
export const typing = () => (typed = Date.now());
export const inText = () => document.activeElement.matches("textarea, input") && (document.activeElement.value || Date.now() - typed < 2000);

export function tab(ev) {
  const all = [...sheet.querySelectorAll("button, input, select, textarea, a[href], summary, iframe, [tabindex='0']")].filter((el) => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length);
  const on = document.activeElement;
  const box = $(".sheet", sheet);
  if (box.contains(on) && !(ev.shiftKey ? on === all[0] || on === box : on === all.at(-1))) return;
  ev.preventDefault();
  if (box.contains(on)) (ev.shiftKey ? all.at(-1) : all[0])?.focus();
  else box.focus();
}
