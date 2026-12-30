import { app, api, agentById, editor, reposOf, short } from "./state.js";
import { esc, fileUrl, isPic, pic, src, getButton, $ } from "./text.js";
import { odd } from "./asks.js";
import { sheet, toast } from "./draw.js";
import { closeSheet, openSheet } from "./sheet.js";
import { inkIn } from "./lines.js";
import { near as local } from "./input/menu.js";
import { isDoc, spotOf } from "./doc.js";

const END = 200000;
const away = "Couldn't reach mun. Try again when it's connected.";

export const urlOf = (f) => (f.id ? src(f.id) : fileUrl(f.of, f.path));

export const fileOf = ({ id, of, get, path = get, name }) => (path ? { of: of || app.live?.id, path, name: name || path.split("/").pop() } : { id, name });

async function there(f) {
  const res = await fetch(urlOf(f), { method: "HEAD" }).catch(() => null);
  if (!res || res.status === 401) throw new Error(away);
  if (!res.ok) toast("That file is gone.");
  return res.ok;
}

export async function download(f) {
  if (!(await there(f))) return;
  const a = document.createElement("a");
  a.href = `${urlOf(f)}&save=1`;
  a.download = f.name;
  a.click();
}

// viewers
const picture = async (box, f) => {
  box.innerHTML = `<img class="full" src="${esc(urlOf(f))}" alt="${esc(f.name)}">`;
  return $("img", box).decode().then(() => true, () => false);
};

async function words(f) {
  if (!f.id) return api("POST", `/api/agents/${f.of}/peek`, { path: f.path });
  const text = await fetch(urlOf(f)).then((r) => r.text());
  return { text: text.includes("\0") || text.includes("\ufffd") ? null : text.slice(0, END), more: text.length > END };
}

const text = async (box, f) => {
  const { text, more, paint } = await words(f);
  if (text === null) return false;
  box.innerHTML = `<pre class="peek whole" tabindex="0">${text ? odd(text) : `<span class="muted">Empty</span>`}</pre>${more ? `<div class="hint">This is the start of it. The file is longer.</div>` : ""}`;
  inkIn($(".peek", box), text, paint);
  return true;
};

const pdf = async (box, f) => {
  const data = await fetch(urlOf(f)).then((r) => r.arrayBuffer());
  const frame = Object.assign(document.createElement("iframe"), { className: "pdf", title: f.name, src: "/pdf/index.html" });
  const said = new Promise((done) => {
    const hear = (ev) => {
      if (!frame.isConnected) return removeEventListener("message", hear);
      if (ev.source !== frame.contentWindow) return;
      if (ev.data === "ready") frame.contentWindow.postMessage(data, "*", [data]);
      else if (ev.data === "close") closeSheet();
      else done(ev.data === "shown");
    };
    addEventListener("message", hear);
  });
  box.replaceChildren(frame);
  return said;
};

const doc = async (box, f) => {
  const got = await (f.id ? api("GET", `/api/uploads/${f.id}/doc`) : api("POST", `/api/agents/${f.of}/doc`, { page: spotOf(f.path) }));
  box.innerHTML = '<mun-doc class="big"></mun-doc>';
  await $("mun-doc", box).show(got, f.name);
  return true;
};

const viewers = [{ fits: isPic, show: picture }, { fits: (f) => /\.pdf$/i.test(f.name), show: pdf }, { fits: (f) => isDoc(f.name), show: doc }, { fits: () => true, show: text }];

export const addViewer = (v) => viewers.unshift(v);

export async function openFile(f) {
  if (!(await there(f))) return;
  const a = f.path && agentById(f.of);
  const where = a ? `<p class="mono">${reposOf(a)[1] ? "" : `${odd(short(a.folder))}/`}${odd(f.path)}</p>` : "";
  openSheet(`<h2>${odd(f.name)}</h2>${where}<div class="look" aria-busy="true"></div><div class="actions">${a && window.mun?.show ? `<button class="btn" data-act="show" data-id="${a.id}" data-path="${esc(f.path)}">Show in Folder</button>` : ""}${a && editor() && local() ? `<button class="btn" data-act="edit-file" data-id="${a.id}" data-edit="${esc(f.path.replace(/^([\w.-]{2,}):\//, "$1:"))}">Open in ${esc(editor())}</button>` : ""}${getButton(f, "Download")}<button class="btn blue" data-act="close">Done</button></div>`);
  const box = $(".look", sheet);
  const ok = await viewers.find((v) => v.fits(f)).show(box, f).catch(() => false);
  if (!ok) {
    box.innerHTML = `<p>mun can't show this file. Download it to open it in another app.</p>`;
    $('[data-act="download"]', sheet)?.classList.add("blue");
    $('[data-act="close"]', sheet)?.classList.remove("blue");
  }
  box.removeAttribute("aria-busy");
}

// links
const known = new Map();
const none = new Set();
const keyOf = (of, name) => `${of}\n${name}`;
const looks = (name) => name.length < 300 && !/[\n\t]/.test(name) && /[^\s/\\.]\.\w{1,8}$/.test(name) && !/^\w[\w+.-]+:\/\//.test(name);

export function newFiles(id) {
  for (const k of none) if (k.startsWith(`${id}\n`)) none.delete(k);
}

function near(of, name) {
  if (app.live?.id !== of) return "";
  const bare = name.replace(/^\.\//, "");
  const hits = app.live.files.filter((f) => !f.endsWith("/") && (f === bare || f.endsWith(`/${bare}`)));
  return hits.length === 1 ? hits[0] : "";
}

function wire(el, of, path, had) {
  const name = path.split("/").pop();
  if (el.matches(".pic-in") && isPic({ name })) {
    const old = had.find((x) => x.dataset.path === path);
    if (old) return el.replaceWith(old);
    return el.outerHTML = pic({ of, path, name }, el.textContent);
  }
  el.classList.add("file-link");
  Object.assign(el, { tabIndex: 0, title: `Open ${name}` });
  el.setAttribute("role", "button");
  Object.assign(el.dataset, { act: "peek-file", path, of });
}

export function linkIn(root, id, had = []) {
  if (!root) return;
  const lost = new Map();
  for (const el of root.querySelectorAll(":not(pre) > code:not(.file-link), [data-to]:not(.file-link)")) {
    if (el.closest("button, a, summary, .file-link")) continue;
    const of = el.closest("[data-of]")?.dataset.of || id;
    if (!agentById(of)) continue;
    const name = el.dataset.to || el.textContent.trim();
    const key = keyOf(of, name);
    const path = near(of, name) || known.get(key);
    if (path) wire(el, of, path, had);
    else if ((el.dataset.to || looks(name)) && !none.has(key)) lost.set(of, (lost.get(of) || new Set()).add(name));
  }
  for (const [of, names] of lost) ask(of, [...names].slice(0, 300)).then((some) => some && root.isConnected && linkIn(root, id, had));
}

async function ask(of, names) {
  for (const n of names) none.add(keyOf(of, n));
  const { files } = await api("POST", `/api/agents/${of}/named`, { names }).catch(() => ({ files: {} }));
  const got = Object.entries(files).filter(([, path]) => path);
  for (const [name, path] of got) known.set(keyOf(of, name), path);
  return got.length;
}
