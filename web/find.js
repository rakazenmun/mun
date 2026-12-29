import { $ } from "./text.js";
import { main } from "./draw.js";
import { focusPage } from "./focus.js";

const MOST = 2000;
const skip = "button, .sr, svg, textarea, select, .newest, [hidden]";
const marks = globalThis.CSS?.highlights;
let bar = null;
let hits = [];
let at = -1;
let timer = 0;
let back = null;

const chat = () => $("#feed, #room, #shelved", main);
const root = () => chat() || main;
const block = (el) => el.closest("p, li, pre, td, th, h1, h2, h3, h4, h5, h6, blockquote, summary, .who, .bubble, .row, .doc, div");

function letters() {
  const list = [];
  let text = "";
  let was = null;
  const walk = document.createTreeWalker(root(), NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const el = node.parentElement;
    if (!node.data.trim() || (el.closest(skip) && !el.closest(".doc, .older"))) continue;
    const now = block(el);
    if (was && now !== was) text += "\n";
    was = now;
    list.push({ node, from: text.length });
    text += node.data;
  }
  return { list, text };
}

function search(q) {
  const { list, text } = letters();
  const found = [];
  let i = 0;
  for (const m of text.matchAll(new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"), "giu"))) {
    const end = m.index + m[0].length;
    while (list[i + 1]?.from <= m.index) i++;
    let j = i;
    while (list[j + 1]?.from < end) j++;
    const range = document.createRange();
    range.setStart(list[i].node, m.index - list[i].from);
    range.setEnd(list[j].node, Math.min(end - list[j].from, list[j].node.length));
    found.push(range);
    if (found.length === MOST) break;
  }
  return found;
}

function paint() {
  const none = !hits.length;
  const { value } = $("input", bar);
  $(".find-n", bar).textContent = !value.trim() ? "" : none ? "No matches" : `${at + 1} of ${hits.length === MOST ? `${MOST}+` : hits.length}`;
  for (const b of bar.querySelectorAll("[data-by]")) b.disabled = none;
  if (!marks) return;
  marks.set("find", new Highlight(...hits));
  marks.set("find-on", new Highlight(...hits.slice(at, at + 1)));
  marks.get("find-on").priority = 1;
}

function show() {
  const range = hits[at];
  if (!range) return;
  const el = range.startContainer.parentElement;
  for (let d = el.closest("details"); d; d = d.parentElement.closest("details")) if (!el.closest("summary") || el.closest("summary").parentElement !== d) d.open = true;
  const shut = el.closest(".bubble.long:not(.open)");
  if (shut) shut.nextElementSibling.click();
  const box = range.getBoundingClientRect();
  const view = main.getBoundingClientRect();
  if (box.top < view.top + 130 || box.bottom > view.bottom - 110) main.scrollBy(0, box.top - view.top - view.height * 0.4);
  const inner = el.closest("pre");
  if (inner && inner.scrollHeight > inner.clientHeight) inner.scrollTop += range.getBoundingClientRect().top - inner.getBoundingClientRect().top - inner.clientHeight / 2;
}

function again(first) {
  const q = $("input", bar).value.trim();
  hits = q ? search(q) : [];
  const view = first && main.getBoundingClientRect();
  if (first) at = chat() ? hits.findLastIndex((r) => r.getBoundingClientRect().top < view.bottom) : hits.findIndex((r) => r.getBoundingClientRect().top > view.top);
  at = Math.max(0, Math.min(at, hits.length - 1));
  paint();
}

function step(by) {
  if (!hits.length) return;
  at = (at + by + hits.length) % hits.length;
  paint();
  show();
}

const watch = new MutationObserver(() => {
  clearTimeout(timer);
  timer = setTimeout(() => bar && again(), 200);
});

function place() {
  const head = $(".head.sticky", main);
  if (bar) bar.style.top = `${Math.max(0, head && getComputedStyle(head).position === "sticky" ? head.getBoundingClientRect().bottom : main.getBoundingClientRect().top) + 10}px`;
}

export function closeFind(stay) {
  if (!bar) return;
  bar.remove();
  bar = null;
  hits = [];
  watch.disconnect();
  clearTimeout(timer);
  for (const k of ["find", "find-on"]) marks?.delete(k);
  if (stay === true) return;
  back?.isConnected ? back.focus({ preventScroll: true }) : focusPage();
}

export const finding = () => !!bar;

export function openFind() {
  const own = $("[data-search]", main);
  if (own) return own.focus(), own.select();
  if (!bar) {
    back = document.activeElement;
    bar = Object.assign(document.createElement("div"), { className: "find", innerHTML: `<input type="search" placeholder="Find" aria-label="Find on this page" autocomplete="off" spellcheck="false"><span class="find-n" role="status"></span><button data-by="-1" title="Previous" aria-label="Previous"><svg viewBox="0 0 16 16"><path d="M3.5 10L8 5.5l4.5 4.5"/></svg></button><button data-by="1" title="Next" aria-label="Next"><svg viewBox="0 0 16 16"><path d="M3.5 6L8 10.5 12.5 6"/></svg></button><button class="find-x" title="Close" aria-label="Close">×</button>` });
    bar.setAttribute("role", "search");
    document.body.append(bar);
    bar.addEventListener("input", () => {
      again(true);
      show();
    });
    bar.addEventListener("click", (ev) => {
      const b = ev.target.closest("button");
      if (b?.dataset.by) step(Number(b.dataset.by));
      else if (b) closeFind();
    });
    bar.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") closeFind();
      else if (ev.key === "Enter" && !ev.isComposing && ev.target.matches("input")) step(chat() ? (ev.shiftKey ? 1 : -1) : ev.shiftKey ? -1 : 1);
      else return;
      ev.preventDefault();
      ev.stopPropagation();
    });
    watch.observe(main, { childList: true, subtree: true, characterData: true });
    place();
    paint();
  }
  const box = $("input", bar);
  const said = String(getSelection()).trim();
  if (said && said.length < 100 && !said.includes("\n")) {
    box.value = said;
    again(true);
  }
  box.focus();
  box.select();
}

addEventListener("resize", place);
addEventListener("hashchange", () => closeFind(true));
