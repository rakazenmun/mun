import { app, api } from "./state.js";
import { $ } from "./text.js";
import { main, atEnd } from "./draw.js";
import { fit, tray } from "./composer.js";
import { untilRow } from "./pages/agent.js";

const marks = new Map();
let left = [];
const newId = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(36)).join("-");

// a form sent again after a lost answer carries the same mark, so mun does it once
export function mark(key, what) {
  const body = JSON.stringify(what);
  if (marks.get(key)?.body !== body) marks.set(key, { body, id: newId() });
  return marks.get(key).id;
}
export const unmark = (key) => marks.delete(key);

// two messages with the same words can both be meant, so only one that failed keeps its mark
export function markText(view, what) {
  const body = JSON.stringify(what);
  const old = left.filter((x) => x.view === view);
  return { view, body, old, id: old.length === 1 && old[0].body === body ? old[0].id : newId() };
}

const composer = () => $(".composer form", main);

export function fill(form, { text, files, until }) {
  if (until) {
    untilRow(true, true);
    if (until.spot) form.elements.repo.value = until.spot;
    form.elements.command.value = until.command;
    form.elements.tries.value = until.tries;
  }
  form.text.value = text;
  fit(form.text);
  app.tray = files;
  const box = $(".tray", form);
  if (box) box.innerHTML = tray();
}

export function putBack(sent, back) {
  left = left.filter((x) => !sent.old.includes(x)).concat({ ...sent, ...back });
  giveLeft();
}

export function giveLeft() {
  for (const x of left) if (x.view !== app.view) x.shown = false;
  const form = composer();
  const news = form ? left.filter((x) => x.view === app.view && !x.shown) : [];
  if (!news.length) return;
  for (const x of news) x.shown = true;
  fill(form, {
    text: [...news.map((x) => x.text), form.text.value].filter(Boolean).join("\n\n"),
    files: [...news.flatMap((x) => x.files), ...app.tray],
    until: news.find((x) => x.until)?.until,
  });
}

export const arrived = ({ old }) => (left = left.filter((x) => !old.includes(x)));
export const waits = (view) => left.some((x) => x.view === view);

function without(now, text) {
  const parts = `\n\n${now}\n\n`;
  const at = text ? parts.indexOf(`\n\n${text}\n\n`) : -1;
  return at < 0 ? now : (parts.slice(0, at) + parts.slice(at + text.length + 2)).replace(/^\n\n|\n\n$/g, "");
}

// mun may have got a message whose answer never came back
export async function settle() {
  for (const x of [...left]) {
    if (!(await api("GET", `/api/once/${x.id}`, undefined, { wait: 10000 })).done || !left.includes(x)) continue;
    left = left.filter((y) => y !== x);
    const form = composer();
    if (!x.shown || app.view !== x.view || !form) continue;
    fill(form, { text: without(form.text.value, x.text), files: app.tray.filter((t) => !x.files.includes(t)) });
    if (x.until) untilRow(false);
  }
}

const nameOf = (el) => `${el.form?.dataset.form ? `form[data-form="${el.form.dataset.form}"] ` : ""}${el.dataset.search ? `[data-search="${el.dataset.search}"]` : `[name="${CSS.escape(el.name)}"]`}${/checkbox|radio/.test(el.type) ? `[value="${CSS.escape(el.value)}"]` : ""}`;
const on = (el) => (/checkbox|radio/.test(el.type) ? "checked" : "value");
const touched = (el) => (on(el) === "checked" ? el.checked !== el.defaultChecked : el.options ? [...el.options].some((o) => o.selected !== o.defaultSelected) : el.value !== el.defaultValue);

export function look() {
  const form = composer();
  const until = form?.elements.command && !form.elements.until?.disabled && { command: form.elements.command.value, tries: form.elements.tries.value, spot: form.elements.repo?.value };
  return {
    view: app.view,
    top: main.scrollTop,
    end: !!form && atEnd(),
    say: form && { text: form.text.value, files: app.tray, until, to: form.to?.value },
    fields: [...main.querySelectorAll("form [name], [data-search]")].filter((el) => !el.closest(".composer") && touched(el)).map((el) => [nameOf(el), on(el), el[on(el)]]),
    open: [...main.querySelectorAll("#feed > details[open]")].map((el) => el.dataset.n),
  };
}

export const putFields = (fields) => {
  for (const [name, k, v] of fields) {
    const el = $(name, main);
    if (!el) continue;
    el[k] = v;
    if (el.dataset.search) el.dispatchEvent(new Event("input", { bubbles: true }));
  }
};

export function putLook(was) {
  if (was.view !== app.view) return;
  const form = composer();
  if (form && was.say) {
    fill(form, was.say);
    if (form.to && [...form.to.options].some((o) => o.value === was.say.to)) {
      form.to.value = was.say.to;
      form.to.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }
  putFields(was.fields);
  if (was.end) return;
  main.scrollTop = was.top;
  app.place = was;
  const stop = () => (app.place === was && (app.place = null), clearInterval(timer));
  const timer = setInterval(() => {
    if (app.place !== was || app.view !== was.view) return stop();
    main.scrollTop = was.top;
    if (Math.abs(main.scrollTop - was.top) < 2 && !main.querySelector("#feed > .ev-note:only-child")) stop();
  }, 100);
  setTimeout(stop, 4000);
  for (const k of ["touchstart", "wheel", "keydown"]) addEventListener(k, stop, { once: true, passive: true });
}
