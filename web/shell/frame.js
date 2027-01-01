import { Terminal } from "./xterm.js";
import { FitAddon } from "./fit.js";
import { WebLinksAddon } from "./links.js";
import { answer, clean, odd, together } from "./text.js";

const mac = /^Mac/.test(navigator.platform);
const win = /^Win/.test(navigator.platform);
const own = location.protocol === "mun-shell:";
const from = new URLSearchParams(location.search).get("from");
const up = own && /^http:\/\/127\.0\.0\.1:\d+$/.test(from) ? from : location.origin;
const el = (id) => document.getElementById(id);
const tell = (x) => parent.postMessage(x, up);

let agent = "";
let key = own ? "app" : "";
let terms = [];
let folders = [""];
let now = null;
let line = null;
let quiet = false;
let queue = "";
let sending = false;
let sized = "";
let taken = false;
let seen = {};
let waits = [];

const dark = { black: "#3a3a3c", red: "#ff6961", green: "#32d74b", yellow: "#ffd60a", blue: "#5aa9ff", magenta: "#da8fff", cyan: "#5ac8f5", white: "#d1d1d6", brightBlack: "#8e8e93", brightRed: "#ff8a84", brightGreen: "#66e07a", brightYellow: "#ffe45c", brightBlue: "#8ac2ff", brightMagenta: "#e6b3ff", brightCyan: "#8adcff", brightWhite: "#ffffff" };
const light = { black: "#1d1d1f", red: "#c41a16", green: "#1f7a33", yellow: "#8a6100", blue: "#0058b0", magenta: "#93319b", cyan: "#0b6e85", white: "#6e6e73", brightBlack: "#636366", brightRed: "#d7302b", brightGreen: "#258a3c", brightYellow: "#9a6c00", brightBlue: "#0071e3", brightMagenta: "#a63fb0", brightCyan: "#0e7f99", brightWhite: "#48484a" };

const term = new Terminal({
  cursorBlink: true,
  scrollback: 5000,
  minimumContrastRatio: 4.5,
  macOptionClickForcesSelection: true,
  fontSize: 12.5,
  linkHandler: { activate: (ev, uri) => link(uri), allowNonHttpProtocols: false },
  ...(win && { windowsPty: { backend: "conpty" } }),
});
const fitter = new FitAddon();
term.loadAddon(fitter);
term.loadAddon(new WebLinksAddon((ev, uri) => link(uri)));

// one short code can ask for two billion lines, and xterm would freeze doing them
for (const final of "@ABCDEFGILMPSTXZ`abde") term.parser.registerCsiHandler({ final }, (nums) => nums.some((n) => n > 9999));

// server
async function call(method, url, data) {
  const res = await fetch(`/shell/run/${agent}${url}`, { method, headers: { "x-mun-shell": key, "content-type": "application/json" }, body: data && JSON.stringify(data) }).catch(() => {
    throw Object.assign(new Error("Couldn't reach mun. Try again when it's connected."), { retry: true });
  });
  const out = await res.json().catch(() => ({}));
  if (res.status === 401 && !own) {
    await renew();
    return call(method, url, data);
  }
  if (!res.ok) throw Object.assign(new Error(out.error || "Something went wrong."), { gone: out.gone });
  return out;
}

let renewing = null;
const renew = () => (renewing ||= new Promise((done, fail) => {
  waits.push({ done, fail });
  tell({ op: "key" });
}).finally(() => (renewing = null)));

async function send() {
  if (sending || !now) return;
  sending = true;
  // PowerShell prints an error when a key comes in together with a new size
  if (taken) await fit(), await new Promise((done) => setTimeout(done, 80));
  if (!now) return void (sending = false);
  const { id } = now;
  while (queue && now?.id === id) {
    const text = queue.slice(0, 200000);
    queue = queue.slice(text.length);
    await call("POST", `/${id}/type`, { text, view: seen.view }).catch((err) => err.gone || (err.retry ? cut() : ended(err.message)));
  }
  sending = false;
  if (queue) send();
}

// one lost key press ended the terminal, and its only button closed what ran in it
function cut() {
  queue = "";
  empty("Not connected. Trying again.");
  follow();
}

function type(text) {
  if (quiet || !now || now.end) return;
  if (taken && answer.test(text)) return;
  queue += text;
  send();
}

function fit(redraw) {
  if (!el("term").clientWidth || !now) return;
  fitter.fit();
  const { cols, rows } = term;
  if (!redraw && !taken && sized === `${now.id} ${cols} ${rows}`) return;
  taken = false;
  sized = `${now.id} ${cols} ${rows}`;
  return call("POST", `/${now.id}/size`, { cols, rows, redraw }).catch(() => {});
}

const write = (text) => new Promise((done) => term.write(text, done));

async function heard(x) {
  if (x.past !== undefined) {
    seen = { view: x.view, n: 0, told: 0 };
    empty();
    term.reset();
    if (!x.fresh) term.resize(x.cols, x.rows);
    quiet = !x.fresh;
    await write(x.past);
    quiet = false;
    fit(term.buffer.active.type === "alternate" && !x.fresh);
  }
  // another window with this terminal open has its own size now
  else if (x.cols) taken = x.cols !== term.cols || x.rows !== term.rows;
  if (x.out) {
    const s = seen;
    term.write(x.out, () => {
      s.n += x.out.length;
      if (s.n - s.told < 1e5 || s !== seen || !now) return;
      s.told = s.n;
      call("POST", `/${now.id}/saw`, { view: s.view, n: s.n }).catch(() => {});
    });
  }
  if (x.name) {
    now.name = x.name;
    tabs();
  }
  if (x.end) x.stays ? ended("This terminal ended.") : drop(now.id);
}

async function read(res, off) {
  const from = res.body.pipeThrough(new TextDecoderStream()).getReader();
  for (let left = ""; ; ) {
    const { done, value } = await from.read();
    if (done || off()) return;
    const all = (left + value).split("\n");
    left = all.pop();
    for (const l of all) if (l && !off()) await heard(JSON.parse(l));
  }
}

async function follow() {
  line?.abort();
  const mine = (line = new AbortController());
  const { id } = now;
  const off = () => line !== mine || now?.id !== id;
  while (!off() && !now.end) {
    const res = await fetch(`/shell/run/${agent}/${id}/live`, { headers: { "x-mun-shell": key }, signal: mine.signal }).catch(() => null);
    if (off()) return;
    if (res?.status === 404) return drop(id);
    if (res?.status === 401 && !own) {
      const no = await renew().catch((err) => err);
      if (no && !off()) return ended(no.message);
    }
    if (res?.ok) await read(res, off).catch(() => {});
    if (!off()) await new Promise((done) => setTimeout(done, 700));
  }
}

// tabs
function tabs() {
  const box = el("tabs");
  const held = document.activeElement?.dataset?.id;
  box.replaceChildren(...terms.map((t) => {
    const tab = document.createElement("div");
    const go = document.createElement("button");
    const x = document.createElement("button");
    tab.className = `tab${t === now ? " on" : ""}`;
    const name = `${t.place === "box" ? "Box" : t.name}${folders.length > 1 && t.folder ? ` · ${t.folder}` : ""}`;
    Object.assign(go, { type: "button", textContent: name, title: name, onclick: () => pick(t) });
    go.dataset.id = t.id;
    go.setAttribute("aria-pressed", t === now);
    Object.assign(x, { type: "button", className: "x", textContent: "×", title: "End this terminal", onclick: () => shut(t) });
    x.setAttribute("aria-label", `End ${name}`);
    tab.append(go, x);
    return tab;
  }));
  if (held) box.querySelector(`[data-id="${CSS.escape(held)}"]`)?.focus();
  box.querySelector(".on")?.scrollIntoView({ inline: "nearest", block: "nearest" });
}

el("tabs").addEventListener("keydown", (ev) => {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
  if (!step || !ev.target.dataset.id) return;
  const t = terms[(terms.indexOf(now) + step + terms.length) % terms.length];
  pick(t, true);
  el("tabs").querySelector(`[data-id="${CSS.escape(t.id)}"]`).focus();
});

function place() {
  const box = el("place");
  const boxed = now.place === "box";
  box.className = `place ${boxed ? "" : "own"}`;
  box.textContent = boxed ? `You're in ${who}'s box, which only has its folder. ${who} can see what you do in here.` : "This is your own shell. It can do anything on this computer that you can.";
}

function pick(t, stay) {
  quit();
  empty();
  now = t;
  queue = "";
  tell({ op: "at", id: t.id });
  tabs();
  place();
  el("term").hidden = el("place").hidden = false;
  term.reset();
  follow();
  if (!stay) term.focus();
}

let who = "";

async function start(folder = "") {
  empty();
  const put = fitter.proposeDimensions() || {};
  try {
    const t = await call("POST", "", { cols: put.cols, rows: put.rows, folder });
    terms.push(t);
    pick(t);
  } catch (err) {
    empty(err.message, "Try Again", () => start(folder));
  }
}

async function shut(t) {
  await call("DELETE", `/${t.id}`).catch(() => {});
  drop(t.id);
}

function drop(id) {
  const at = terms.findIndex((t) => t.id === id);
  if (at < 0) return;
  terms.splice(at, 1);
  if (now?.id !== id) return tabs();
  line?.abort();
  line = now = null;
  quit();
  const next = terms[at] || terms[at - 1];
  if (next) return pick(next);
  tabs();
  el("term").hidden = el("place").hidden = true;
  tell({ op: "hide" });
}

function ended(text) {
  if (now) now.end = true;
  empty(text, "New Terminal", async () => {
    const old = now;
    await start(old?.folder);
    if (old && now !== old) shut(old);
  });
}

function empty(text, button, go) {
  const box = el("empty");
  box.hidden = !text;
  if (!text) return;
  box.classList.toggle("whole", !now);
  el("term").hidden = el("place").hidden = !now;
  el("empty-text").textContent = text;
  el("again").hidden = !button;
  Object.assign(el("again"), { textContent: button || "", onclick: go });
}

async function begin(want) {
  try {
    const got = await call("GET", "");
    ({ terms, folders, agent: who } = { ...got, agent: got.agent });
    tabs();
    const t = terms.find((x) => x.id === want) || terms[0];
    t ? pick(t, true) : await start();
  } catch (err) {
    empty(err.message, own || err.retry ? "Try Again" : "", () => begin(want));
  }
}

el("new").onclick = () => {
  if (folders.length < 2) return start();
  const menu = el("menu");
  menu.replaceChildren(...folders.map((f) => {
    const b = document.createElement("button");
    b.setAttribute("role", "menuitem");
    b.textContent = f;
    b.onclick = () => (close(), start(f));
    return b;
  }));
  menu.hidden = false;
  menu.style.left = `${Math.min(el("new").offsetLeft, innerWidth - menu.offsetWidth - 8)}px`;
  menu.firstChild.focus();
};
const close = () => (el("menu").hidden = true);
document.addEventListener("pointerdown", (ev) => !el("menu").hidden && !ev.target.closest("#menu, #new") && close());
el("menu").addEventListener("keydown", (ev) => {
  const all = [...el("menu").children];
  const step = { ArrowDown: 1, ArrowUp: -1 }[ev.key];
  if (step) all[(all.indexOf(document.activeElement) + step + all.length) % all.length].focus();
  if (ev.key === "Escape") close(), el("new").focus();
});
el("hide").onclick = () => tell({ op: "hide" });

// ask
let closing = null;

function ask(text, more, acts) {
  quit();
  el("note-text").textContent = text;
  const pre = el("note-more");
  pre.hidden = more === undefined;
  pre.replaceChildren(...(more === undefined ? [] : odd(more).map(({ text, hid }) => {
    if (!hid) return text;
    return Object.assign(document.createElement("span"), { className: "odd", textContent: text, title: "Hidden character" });
  })));
  el("acts").replaceChildren(...acts.map(([name, go, main]) => Object.assign(document.createElement("button"), { type: "button", className: main ? "b on" : "b", textContent: name, onclick: () => (quit(), go?.(), term.focus()) })));
  el("note").hidden = false;
  closing = () => (el("note").hidden = true, closing = null);
  el("acts").firstChild.focus();
}

const quit = () => closing?.();
el("note").addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape") return;
  quit();
  term.focus();
});

function link(uri) {
  if (!/^https?:\/\//i.test(uri) || !URL.canParse(uri)) return;
  const at = new URL(uri);
  ask(at.username || at.password ? `This link goes to ${at.host}. Open it?` : "Open this link in your browser?", at.href, [["Cancel"], ["Copy", () => copy(at.href)], ["Open", () => window.open(at.href, "_blank", "noopener"), true]]);
}

// paste
function paste(raw) {
  const text = clean(raw);
  if (!text || !now || now.end) return;
  const lines = text.split("\n");
  if (lines.length === 1) return term.paste(text);
  ask(`Paste ${lines.length} lines? The shell can run each one as it comes in.`, text.slice(0, 20000), [["Cancel"], ["Paste", () => term.paste(text), true]]);
}

for (const [kind, data] of [["paste", "clipboardData"], ["drop", "dataTransfer"]]) document.addEventListener(kind, (ev) => {
  ev.preventDefault();
  ev.stopImmediatePropagation();
  paste(ev[data].getData("text/plain"));
}, true);
document.addEventListener("dragover", (ev) => ev.preventDefault());

// copy
const picked = () => together(term.getSelection());

function copy(text) {
  const put = (ev) => {
    ev.preventDefault();
    ev.stopImmediatePropagation();
    ev.clipboardData.setData("text/plain", text);
  };
  addEventListener("copy", put, { capture: true, once: true });
  document.execCommand("copy");
  removeEventListener("copy", put, { capture: true });
}

term.onSelectionChange(() => (el("add").hidden = el("copy").hidden = !term.hasSelection()));
el("copy").onclick = () => {
  copy(term.getSelection());
  term.focus();
};
el("add").onclick = () => {
  tell({ op: "add", text: picked() });
  term.clearSelection();
};

// keys
const passes = (ev) => {
  if (ev.ctrlKey && ev.code === "Backquote" && !ev.metaKey && !ev.altKey) return true;
  if (mac) return ev.metaKey && !ev.ctrlKey && !ev.altKey && /^(Key[JKLNPDM]|Digit[1-9]|Slash)$/.test(ev.code);
  return ev.ctrlKey && ev.shiftKey && !ev.altKey && /^Key[PDM]$/.test(ev.code);
};

term.attachCustomKeyEventHandler((ev) => {
  if (ev.isComposing) return true;
  if (passes(ev)) {
    ev.preventDefault();
    if (ev.type === "keydown") tell({ op: "press", key: { key: ev.key, code: ev.code, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey, shiftKey: ev.shiftKey, repeat: ev.repeat } });
    return false;
  }
  if (asked && ev.key === "Tab" && !ev.ctrlKey && !ev.altKey) {
    ev.preventDefault();
    if (ev.type === "keydown") tell({ op: "answer" });
    return false;
  }
  if (mac || !ev.ctrlKey || ev.altKey || ev.metaKey) return true;
  const c = ev.code === "KeyC";
  const v = ev.code === "KeyV";
  if (c && (ev.shiftKey || win) && term.hasSelection()) {
    ev.preventDefault();
    if (ev.type === "keydown") {
      copy(term.getSelection());
      term.clearSelection();
    }
    return false;
  }
  if (c && ev.shiftKey) return ev.preventDefault(), false;
  return !(v && (ev.shiftKey || win));
});
document.addEventListener("keydown", (ev) => !ev.target.closest(".term") && passes(ev) && (ev.preventDefault(), tell({ op: "press", key: { key: ev.key, code: ev.code, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey, shiftKey: ev.shiftKey, repeat: ev.repeat } })));

// look
let asked = false;

function paint({ vars, isDark, size }) {
  for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v);
  document.documentElement.style.colorScheme = isDark ? "dark" : "light";
  const { card, ink, blue } = Object.fromEntries(["card", "ink", "blue"].map((n) => [n, solid(vars[`--${n}`])]));
  Object.assign(term.options, {
    theme: { ...(isDark ? dark : light), background: card, foreground: ink, cursor: ink, cursorAccent: card, selectionBackground: `${blue}55` },
    fontFamily: `${vars["--mono"]}, "DejaVu Sans Mono", monospace`,
    fontSize: size,
  });
  if (now) fit();
}

const pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
function solid(color) {
  pen.clearRect(0, 0, 1, 1);
  pen.fillStyle = color;
  pen.fillRect(0, 0, 1, 1);
  return `#${[...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

addEventListener("message", ({ source, origin, data }) => {
  if (source !== parent || origin !== up || !data) return;
  if (data.op === "look") paint(data);
  if (data.op === "focus") term.focus();
  if (data.op === "ask") asked = data.on === true;
  if (data.op === "key") {
    if (own) return;
    key = data.key || "";
    for (const w of waits.splice(0)) data.key ? w.done() : w.fail(new Error(data.error));
  }
  if (data.op === "open" && !agent && /^\w+$/.test(data.agent)) {
    agent = data.agent;
    paint(data.look);
    if (!own) key = data.key || "";
    term.open(el("term"));
    term.onData(type);
    term.onBinary(type);
    new ResizeObserver(() => fit()).observe(el("term"));
    addEventListener("focusin", () => taken && fit());
    addEventListener("focus", () => taken && fit());
    if (!own && !key) return empty(data.error || "Something went wrong.");
    begin(data.at).then(() => data.focus && term.focus());
  }
});
tell({ op: "ready" });
