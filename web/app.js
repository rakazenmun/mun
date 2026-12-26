import * as lines from "./lines.js";
import { headers, api, app, names } from "./state.js";
import { draft, lost, reload } from "./key.js";
import { $, span, since, esc } from "./text.js";
import { toast, main, atEnd, render } from "./draw.js";
import { showRequest } from "./sheet.js";
import { fit, tray } from "./composer.js";
import { loadPlugins } from "./plug.js";
import { loads, pile, onEvent } from "./live.js";
import "./input/click.js";
import "./input/keyboard.js";
import "./input/change.js";
import "./input/submit.js";
import "./input/composer.js";
import "./input/screen.js";
import "./folders.js";

const QUIET = 45000;
const bar = document.getElementById("cut");
let line = null;
let shown = null;

function cut(on) {
  clearTimeout(shown);
  if (on) shown = setTimeout(() => (bar.hidden = false), 1500);
  else bar.hidden = true;
}

// two in one go redrew the page twice before the keyboard was given back
const { port1, port2 } = new MessageChannel();
const turns = [];
port1.onmessage = () => turns.shift()();
const turn = () => new Promise((done) => (turns.push(done), port2.postMessage(0)));

function hear(p, on) {
  try {
    on(p);
  } catch (err) {
    reportError(err);
  }
}

async function connect(on) {
  const stop = new AbortController();
  const src = { at: Date.now(), close: () => stop.abort() };
  const slow = setTimeout(src.close, 15000);
  const res = await fetch("/api/events", { headers: headers(), signal: stop.signal }).catch(() => {
    throw new Error("mun isn't answering.");
  });
  clearTimeout(slow);
  if (res.status === 401) lost();
  if (!res.ok) throw new Error((await res.json()).error);
  line = src;
  const read = async () => {
    const text = new TextDecoder();
    let left = "";
    for (const from = res.body.getReader(); ; ) {
      const { done, value } = await from.read();
      if (done) return;
      src.at = Date.now();
      const all = (left + text.decode(value, { stream: true })).split("\n");
      left = all.pop();
      for (const l of all.filter((l) => l.startsWith("data: "))) {
        hear(JSON.parse(l.slice(6)), on);
        await turn();
      }
    }
  };
  read().catch(() => {}).then(() => {
    if (line !== src) return;
    line = null;
    cut(true);
    again();
  });
  return src;
}

// one failed try after sleep or a restart left the window frozen on old news
async function again() {
  try {
    await boot();
    cut(false);
  } catch {
    setTimeout(again, 2000);
  }
}

// a laptop that slept can keep a dead line open for minutes
setInterval(() => line && Date.now() - line.at > QUIET && line.close(), 5000);

let hid = 0;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return (hid = Date.now());
  const now = line;
  if (!now || Date.now() - hid < 30000) return;
  const at = Date.now();
  api("POST", "/api/alive").catch(() => {});
  setTimeout(() => line === now && now.at < at && now.close(), 4000);
});

async function boot() {
  const early = [];
  let hear = (p) => early.push(p);
  const src = await connect((p) => hear(p));
  const s = await api("GET", "/api/state").catch((err) => {
    line = null;
    src.close();
    throw err;
  });
  if (app.version && s.version !== app.version) return reload();
  Object.assign(app, s);
  app.routing.clear();
  for (const { id } of app.projects) app.seen[id] ??= app.chat.filter((m) => (m.project || "main") === id).length;
  lines.forget();
  Object.assign(names, s.names);
  await loadPlugins();
  const form = $(".composer form", main);
  const was = form && { text: form.text.value, to: form.to?.value, tray: app.tray, top: atEnd() ? null : main.scrollTop };
  render();
  const now = $(".composer form", main);
  if (was && now) {
    now.text.value = was.text;
    fit(now.text);
    if (now.to && [...now.to.options].some((o) => o.value === was.to)) {
      now.to.value = was.to;
      now.to.dispatchEvent(new Event("change", { bubbles: true }));
    }
    app.tray = was.tray;
    const box = $(".tray", now);
    if (box) box.innerHTML = tray();
    if (was.top !== null) main.scrollTop = was.top;
  }
  const text = !was && now && draft();
  if (text) {
    now.text.value = text;
    fit(now.text);
  }
  showRequest();
  hear = (p) => (loads ? pile.push(p) : onEvent(p));
  early.forEach(onEvent);
  if (Object.values(app.clis).some((c) => c.status === "unknown")) api("POST", "/api/clis").catch(() => {});
}

setInterval(() => {
  for (const el of document.querySelectorAll("[data-until]")) {
    const ms = el.dataset.until - Date.now();
    el.textContent = ms > 0 ? span(ms) : "now";
  }
  for (const el of document.querySelectorAll("[data-since]")) el.textContent = span(Date.now() - el.dataset.since);
  for (const el of document.querySelectorAll("[data-at]")) {
    const text = since(Number(el.dataset.at));
    if (el.textContent !== text) el.textContent = text;
  }
}, 1000);

window.addEventListener("hashchange", () => app.settings && render());
boot().catch((e) => (main.innerHTML = `<div class="page"><div class="empty"><h2>mun isn't reachable</h2><div>${esc(e.message)}</div></div></div>`));
