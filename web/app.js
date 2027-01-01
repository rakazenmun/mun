import * as lines from "./lines.js";
import { headers, api, app, names } from "./state.js";
import { draft, lost, reload } from "./key.js";
import { $, span, since, esc } from "./text.js";
import { calm, main, render } from "./draw.js";
import { look, putLook, giveLeft, settle } from "./kept.js";
import { keep as keepDraft, meet as meetDrafts } from "./drafts.js";
import { tick } from "./now.js";
import { showRequest } from "./sheet.js";
import { fit } from "./composer.js";
import { loadPlugins } from "./plug.js";
import { touch } from "./phone.js";
import { keepPush } from "./push.js";
import { here } from "./here.js";
import { away } from "./away.js";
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
        const p = JSON.parse(l.slice(6));
        // a project you just made has to be open before the next request goes out
        if (p.op !== "projects") await calm();
        hear(p, on);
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

let next = null;
let trying = false;

// one failed try after sleep or a restart left the window frozen on old news
async function again() {
  clearTimeout(next);
  if (trying) return;
  trying = true;
  try {
    await boot();
    cut(false);
  } catch {
    next = setTimeout(again, 2000);
  }
  trying = false;
}

// a browser has 6 lines to one address for all its tabs together, and the sixth tab of mun hung every one of them
const tabs = window.mun ? null : navigator.locks;
let keeps = !tabs;
let hid = 0;
const rests = () => !keeps && document.hidden;
const now = () => app.settings && !line && !rests() && again();
// one tab stays on in the background, for its alerts
tabs?.request("mun-line", () => ((keeps = true), now(), new Promise(() => {}))).catch(() => {});
addEventListener("online", now);
addEventListener("pageshow", now);

function rest() {
  const old = line;
  line = null;
  old.close();
}

setInterval(() => {
  if (!line) return;
  // a laptop that slept can keep a dead line open for minutes
  if (Date.now() - line.at > QUIET) line.close();
  else if (rests() && Date.now() - hid > 5000) rest();
}, 5000);

document.addEventListener("visibilitychange", () => {
  if (document.hidden) return (hid = Date.now());
  now();
  const old = line;
  if (!old || Date.now() - hid < (touch.matches ? 3000 : 30000)) return;
  const at = Date.now();
  api("POST", "/api/alive").catch(() => line === old && old.close());
  setTimeout(() => line === old && old.at < at && old.close(), 4000);
});

async function boot() {
  const early = [];
  let hear = (p) => early.push(p);
  const src = await connect((p) => hear(p));
  if (!app.settings && document.hasFocus()) here();
  const s = await api("GET", "/api/state").catch((err) => {
    line = null;
    src.close();
    throw err;
  });
  if (app.version && s.version !== app.version) return reload();
  Object.assign(app, s, { drafts: meetDrafts(s.drafts) });
  for (const { id } of app.projects) app.seen[id] ??= app.chat.filter((m) => (m.project || "main") === id).length;
  app.routing = new Map(s.waiting.filter((p) => p.project === app.project).map((p) => [p.id, p]));
  lines.forget();
  Object.assign(names, s.names);
  await loadPlugins();
  const was = app.view && look();
  const gone = /^#\/agent\/(\w+)/.exec(location.hash)?.[1];
  if (!app.view && window.mun?.back && gone && !app.agents.some((a) => a.id === gone)) history.replaceState(null, "", "#/agents");
  if (!app.view && (!location.hash || window.mun?.back) && away()) history.replaceState(null, "", "#/dashboard");
  render();
  if (was) putLook(was);
  giveLeft();
  settle().catch(() => {});
  keepPush().catch(() => {});
  const form = !was && $(".composer form", main);
  const text = form && draft();
  if (text) {
    form.text.value = text;
    fit(form.text);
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
  tick();
  keepDraft();
  for (const el of document.querySelectorAll("[data-at]")) {
    const text = since(Number(el.dataset.at));
    if (el.textContent !== text) el.textContent = text;
  }
}, 1000);

window.addEventListener("hashchange", () => {
  if (!app.settings) return;
  render();
  giveLeft();
});
boot().catch((e) => (next = setTimeout(again, 2000), main.innerHTML = `<div class="page"><div class="empty"><h2>mun isn't reachable</h2><div>${esc(e.message)}</div></div></div>`));
