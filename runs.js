const view = document.querySelector("#view");
const tabs = [...document.querySelectorAll(".rn-tab")];
const groups = [...document.querySelectorAll(".rn-views")];
const asks = [...document.querySelectorAll(".rn-asks")];
const model = document.querySelector(".rn-model");
const open = document.querySelector(".rn-open");
const go = document.querySelector(".go");
const bar = document.querySelector("#step");
const line = document.querySelector("#line");
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

let list = [];
let step = 0;
let timer = null;
const auto = !still;

function stop() {
  clearTimeout(timer);
  timer = null;
  go.textContent = "Play";
}

function show(n) {
  step = Math.max(0, Math.min(list.length - 1, n));
  list.forEach((el, i) => {
    el.hidden = i > step;
    el.style.opacity = i === step ? 1 : .6;
    if (el.tagName === "DETAILS") el.open = i === step;
  });
  const now = list[step];
  const win = view.contentWindow;
  const top = now.getBoundingClientRect().top + win.scrollY;
  win.scrollTo({ top: Math.max(0, Math.min(top - 24, top + now.offsetHeight - win.innerHeight + 60)), behavior: still ? "auto" : "smooth" });
  bar.value = step;
  line.textContent = `${step + 1} / ${list.length}`;
}

function next() {
  if (step >= list.length - 1) {
    const more = document.querySelector('.rn-views:not([hidden]) [aria-pressed="true"]').nextElementSibling;
    return more ? load(more) : stop();
  }
  show(step + 1);
  wait();
}

function wait() {
  timer = setTimeout(next, Math.min(5200, 1300 + list[step].textContent.length * 9));
}

function play() {
  if (timer) return stop();
  if (step === list.length - 1) show(0);
  go.textContent = "Pause";
  wait();
}

function ready() {
  list = [...view.contentDocument.querySelectorAll(".feed > *")];
  if (!list.length) return;
  view.contentDocument.querySelectorAll("a").forEach((l) => (l.target = "_blank"));
  for (const css of view.contentDocument.styleSheets) for (const rule of css.cssRules) if (rule.media?.mediaText === "(prefers-color-scheme: dark)") rule.media.mediaText = "all";
  bar.max = list.length - 1;
  show(0);
  if (auto) play();
}

function load(btn) {
  stop();
  const group = btn.closest(".rn-views");
  for (const b of group.querySelectorAll("button")) b.setAttribute("aria-pressed", b === btn);
  model.textContent = btn.dataset.model;
  open.href = btn.dataset.src;
  view.contentWindow.location.replace(btn.dataset.src);
}

function pick(i) {
  tabs.forEach((t, n) => t.setAttribute("aria-pressed", n === i));
  groups.forEach((g, n) => (g.hidden = n !== i));
  asks.forEach((a, n) => (a.hidden = n !== i || !a.children.length));
  load(groups[i].querySelector("button"));
}

tabs.forEach((t, i) => t.addEventListener("click", () => pick(i)));
groups.forEach((g) => g.addEventListener("click", (e) => e.target.dataset.src && load(e.target)));
go.addEventListener("click", play);
bar.addEventListener("input", () => { stop(); show(+bar.value); });
document.querySelector("#back").addEventListener("click", () => { stop(); show(step - 1); });
document.querySelector("#next").addEventListener("click", () => { stop(); show(step + 1); });
view.addEventListener("load", ready);
if (view.contentDocument?.readyState === "complete" && view.contentDocument.querySelector(".feed")) ready();
