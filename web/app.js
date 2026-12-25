import { md as mark, shade, mentionAt, mentionList, putMention } from "./md.js";
import { makeGif } from "./reel.js";
import { asking, openAsk, closeAsk, focusAsk, bare } from "./ask.js";
import { askLine, askHtml, freeLine, guideNotes, unhide, odd } from "./asks.js";
import { scoresHtml, shortScore, find as scoreOf } from "./scores.js";
import * as lines from "./lines.js";
import { testOn, goalButton, goalLine, testNote, goalEvent, goalBox, goalNote } from "./goal.js";
import { listen } from "./report.js";
import { shelfHtml, needsHtml, accessHtml } from "./shelf.js";
import { bringHtml, pickRow, picksOf, broughtText } from "./bring.js";
const token = document.querySelector('meta[name="mun-token"]').content;
const main = document.getElementById("main");
const sheet = document.getElementById("sheet");

// drawing a chat of 2000 messages took over a second
const PAGE = 300;
const LOGS = 3000;
const app = { rows: PAGE, providers: [], keys: [], agents: [], teams: [], chat: [], requests: [], goals: [], rules: [], offers: [], tasks: [], projects: [], project: "main", view: null, live: null, seen: {}, asked: new Set(), pulls: {}, routes: null, open: new Set(), tray: [], diffs: new Map(), files: new Map(), mcp: [], bridge: {}, plugins: [], clis: {}, routing: new Set() };
const names = { anthropic: "Anthropic", openai: "OpenAI", gemini: "Gemini", ollama: "Ollama", chatgpt: "ChatGPT", claudecode: "Claude Code", codex: "Codex", openrouter: "OpenRouter", lmstudio: "LM Studio", custom: "Custom", test: "Test" };
const isFree = (x) => ["ollama", "lmstudio"].includes(x.provider) || !!x.free;
const thinks = { off: "Off", low: "Low", medium: "Medium", high: "High" };

function money(n) {
  if (!n) return "$0";
  return n < 0.01 ? "<$0.01" : "$" + n.toFixed(n < 10 ? 2 : 0);
}

const spentText = (u) => (u.priced !== false ? money(u.cost) : u.cost ? `~${money(u.cost)}` : "Price unknown");

const total = (list) => {
  const on = list.map((a) => a.spent).filter(Boolean);
  return spentText({ cost: on.reduce((n, s) => n + (s.cost || 0), 0) || 0, priced: on.every((s) => s.priced !== false || !s.cost) });
};

function kilo(n) {
  return n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(n);
}

const planned = (p, spent) => p === "chatgpt" || (!!app.clis[p] && app.clis[p].plan !== false && !spent?.cost);
const keyName = (k) => (k.app || k.label === names[k.provider] ? esc(k.label) : `${esc(k.label)} · ${names[k.provider]}`);

function spentLine(a) {
  const s = a.spent;
  if (!s || !(s.input + s.output)) return "Nothing spent yet";
  const free = isFree(a);
  return `${planned(a.provider, s) ? "In your plan" : free ? "Free" : spentText(s) + (a.cap ? ` of ${money(a.cap)}` : "")} · ${kilo(s.input + s.output)} tokens`;
}
const words = { idle: "Idle", working: "Working", waiting: "Waiting on you", paused: "Paused", error: "Error", limit: "Waiting", budget: "Over budget", testing: "Testing" };

// helpers
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const $ = (sel, root = document) => root.querySelector(sel);
const aria = (text) => `aria-label="${esc(text)}"`;

async function api(method, url, data) {
  const res = await fetch(url, {
    method,
    headers: { "x-mun-token": token, "content-type": "application/json" },
    body: data ? JSON.stringify(data) : undefined,
  });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error || "Something went wrong.");
  return out;
}

function say(text, now) {
  const line = document.createElement("div");
  line.textContent = text;
  document.getElementById(now ? "say-now" : "say").append(line);
  setTimeout(() => line.remove(), 8000);
}

function toast(text) {
  const t = document.getElementById("toast");
  say(text);
  t.textContent = text;
  const box = $(".composer", main);
  t.style.bottom = box ? box.offsetHeight + "px" : "";
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), Math.max(2600, text.length * 60));
}

function span(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : m ? `${m}m ${s % 60}s` : `${s}s`;
}

const left = (until) => `<span data-until="${until}">${span(until - Date.now())}</span>`;

function since(at) {
  const s = Math.round((Date.now() - at) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return new Date(at).toLocaleDateString();
}

const ago = (at) => `<span data-at="${at}">${since(at)}</span>`;

const agentById = (id) => app.agents.find((a) => a.id === id);
const goalOf = (id) => app.goals.find((g) => g.agentId === id);
const doing = (a) => (a.status !== "idle" ? a.status : testOn(goalOf(a.id)) ? "testing" : goalOf(a.id)?.state === "ask" ? "waiting" : a.status);
const inHere = (x) => (x.project || "main") === app.project;
const here = (list) => app[list].filter(inHere);
const projectName = () => app.projects.find((p) => p.id === app.project)?.name || "";
function controls(a, small) {
  const now = doing(a);
  const busy = ["working", "waiting", "paused", "testing"].includes(now) || a.paused;
  const cls = small ? "btn small" : "btn";
  if (a.status === "limit") return `<button class="${cls}" data-act="stop" data-id="${a.id}" ${aria(`Stop Waiting ${a.name}`)}>Stop Waiting</button>`;
  if (!busy) return "";
  return `${a.status === "idle" && !a.paused ? "" : a.paused ? `<button class="${cls}" data-act="resume" data-id="${a.id}" ${aria(`Resume ${a.name}`)}>Resume</button>` : `<button class="${cls}" data-act="pause" data-id="${a.id}" ${aria(`Pause ${a.name}`)}>Pause</button>`}<button class="${cls}" data-act="stop" data-id="${a.id}" ${aria(`Stop ${a.name}`)}>Stop</button>`;
}

function allControls(list) {
  const busy = list.filter((a) => ["working", "waiting", "paused", "limit", "testing"].includes(doing(a)) || a.paused);
  if (!busy.length) return "";
  const paused = busy.every((a) => a.paused);
  return `<button class="btn" data-act="all" data-do="${paused ? "resume" : "pause"}">${paused ? "Resume All" : "Pause All"}</button><button class="btn" data-act="all" data-do="stop">Stop All</button>`;
}

const pill = (s, until) => `<span class="pill ${s}"><span class="dot ${s}"></span>${words[s] || s}${s === "limit" && until ? ` · ${left(until)}` : ""}</span>`;
const md = (text) => mark(text, here("agents").map((a) => a.name));
const plain = (text) => String(text || "")
  .replace(/```[\w-]*\n?/g, "")
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
  .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
  .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, "")
  .replace(/\|/g, " ")
  .replace(/(\*\*|__|~~|`)/g, "")
  .replace(/(^|\W)[*_]([^*_\n]+)[*_](?=\W|$)/g, "$1$2")
  .replace(/\s+/g, " ")
  .trim();
const tint = (n) => (here("agents").some((a) => a.name === n) ? shade(n) : "");
const short = (p) => (app.home && String(p).startsWith(app.home) ? "~" + String(p).slice(app.home.length) : p);
const long = (t) => String(t).split("\n").length > 12 || String(t).length > 1400;

function bubble(text, k) {
  if (!long(text)) return `<div class="bubble md">${md(text)}</div>`;
  const open = app.open.has(k);
  return `<div class="bubble md long ${open ? "open" : ""}">${md(text)}</div><button class="link more" data-act="more" data-k="${esc(k)}" aria-expanded="${open}">${open ? "Show less" : "Show more"}</button>`;
}

const src = (id) => `/api/uploads/${id}?token=${token}`;
const bytes = (n) => (n < 1e3 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1e3)} KB` : `${(n / 1e6).toFixed(1)} MB`);
const x = (i, name) => `<button type="button" class="x" data-act="unpaste" data-i="${i}" title="Remove" ${aria(`Remove ${name}`)}>×</button>`;

function tray() {
  return app.tray.map((t, i) => {
    if (t.kind === "paste") return `<span class="paste"><button type="button" class="link" data-act="peek" data-i="${i}">Pasted text · ${t.text.split("\n").length} lines</button>${x(i, "pasted text")}</span>`;
    if (!t.id) return `<span class="paste muted">Adding ${esc(t.name)}…</span>`;
    if (t.image) return `<span class="thumb"><img src="${src(t.id)}" alt="${esc(t.name)}">${x(i, t.name)}</span>`;
    return `<span class="paste"><span>${esc(t.name)} <span class="muted">${bytes(t.size)}</span></span>${x(i, t.name)}</span>`;
  }).join("");
}

function filesOf(list = []) {
  if (!list.length) return "";
  return `<div class="atts">${list.map((f) => (f.image ? `<button class="shot" data-act="view" data-id="${f.id}" data-name="${esc(f.name)}"><img class="pic" src="${src(f.id)}" alt="${esc(f.name)}"></button>` : `<span class="doc" title="${esc(f.path || "")}">${esc(f.name)} <span class="muted">${bytes(f.size)}</span></span>`)).join("")}</div>`;
}

const clip = `<button type="button" class="clip" data-act="attach" title="Attach files" aria-label="Attach files"><svg viewBox="0 0 20 20"><path d="M15.5 9.5l-5.8 5.8a3.6 3.6 0 0 1-5.1-5.1l6.4-6.4a2.4 2.4 0 0 1 3.4 3.4l-6.2 6.2a1.2 1.2 0 0 1-1.7-1.7l5.6-5.6"/></svg></button><input type="file" multiple hidden>`;

async function attach(form, files) {
  for (const f of files) {
    const limit = ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(f.type) ? 5e6 : 20e6;
    if (f.size > limit) {
      toast(`${f.name} is ${bytes(f.size)}. ${limit === 5e6 ? "Images can be up to 5 MB." : "Files can be up to 20 MB."}`);
      continue;
    }
    const t = { kind: "file", name: f.name };
    app.tray.push(t);
    $(".tray", form).innerHTML = tray();
    try {
      const data = await new Promise((done, fail) => {
        const r = new FileReader();
        r.onload = () => done(r.result.split(",")[1]);
        r.onerror = fail;
        r.readAsDataURL(f);
      });
      Object.assign(t, await api("POST", "/api/uploads", { name: f.name, type: f.type, data }));
    } catch (err) {
      app.tray.splice(app.tray.indexOf(t), 1);
      toast(err.message);
    }
    $(".tray", form).innerHTML = tray();
  }
}

const nick = (n) => (n === "user" ? "You" : n === "everyone" ? "everyone" : n);

// sidebar
const current = (a, on) => (on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));

function count(id, n, what) {
  document.getElementById(id).innerHTML = n ? `<span class="sr">, </span>${n}<span class="sr"> ${what}</span>` : "";
}

function side() {
  document.getElementById("version").textContent = app.version ? `mun ${app.version}` : "";
  document.getElementById("sudden").hidden = !app.sudden;
  const hash = location.hash;
  for (const a of document.querySelectorAll("[data-nav]")) {
    a.classList.toggle("on", hash.startsWith("#/" + a.dataset.nav) || (!hash && a.dataset.nav === "agents"));
    current(a, a.classList.contains("on"));
  }
  document.getElementById("side-project").textContent = projectName();
  const box = document.getElementById("side-agents");
  const list = here("agents");
  box.innerHTML = list.length
    ? list.map((a) => `<a href="#/agent/${a.id}" data-agent="${a.id}" ${hash.split("/")[2] === a.id ? `class="on" aria-current="page"` : ""}><span>${esc(a.name)}</span>${a.status === "limit" && a.until ? `<span class="wait">${left(a.until)}</span>` : ""}<span class="dot ${doing(a)}"></span><span class="sr">${words[doing(a)] || a.status}</span></a>`).join("")
    : `<div class="none">None yet</div>`;
  const chat = here("chat").length;
  app.seen[app.project] ??= chat;
  const unread = chat - app.seen[app.project];
  count("chat-count", unread > 0 && !hash.startsWith("#/chat") ? unread : 0, "new");
  const open = here("tasks").filter((t) => t.status !== "done").length;
  count("task-count", open, "open");
  const need = app.requests.length + here("agents").filter((a) => ["error", "budget"].includes(a.status)).length + unanswered().length + (raceWaits() ? 1 : 0) + offersHere().filter((o) => o.state === "open").length;
  count("need-count", hash.startsWith("#/dashboard") ? 0 : need, "waiting on you");
  const pillBtn = document.getElementById("req-pill");
  pillBtn.hidden = !app.requests.length;
  pillBtn.textContent = `${app.requests.length} request${app.requests.length === 1 ? "" : "s"} waiting`;
}

// agents page
function agentsPage() {
  const req = app.requests[0];
  const list = here("agents");
  return `<div class="page">
    <div class="head"><div><h1>Agents</h1><div class="sub">${list.length} agent${list.length === 1 ? "" : "s"} in ${esc(projectName())}</div></div>
    <div class="tools">${allControls(list)}${list.length ? `<button class="btn" data-act="export-team">Export Team</button>` : ""}<button class="btn" data-act="import-team">Import Team</button><button class="btn" data-act="issue">Fix an Issue</button><button class="btn blue" data-act="add-agent">New Agent</button></div></div>
    <div id="granite"></div>
    ${req ? `<div class="banner"><span><b>${esc(req.agent)}</b> ${esc(askLine(req))}</span><button class="btn blue small" data-act="review" ${aria(`Review ${req.agent}'s request`)}>Review</button></div>` : ""}
    ${list.length
      ? `<div class="grid">${list.map((a) => `<div class="card go" data-agent="${a.id}">
          <div class="top"><b><a class="open" href="#/agent/${a.id}">${esc(a.name)}</a></b><span class="right">${pill(doing(a), a.until)}<button class="more" data-act="menu" data-id="${a.id}" title="More" aria-haspopup="menu" ${aria(`More for ${a.name}`)}>···</button></span></div>
          ${a.lead || a.full ? `<div class="meta tags">${a.lead ? `<span class="tag">Lead</span>` : ""}${a.full ? `<span class="tag danger">Full access</span>` : ""}</div>` : ""}
          <div class="meta mono">${esc(a.model)}</div>
          <div class="meta">${esc(names[a.provider] || "")}${app.clis[a.provider] ? "" : ` · ${esc(a.keyLabel || "no key")}`}</div>
          <div class="meta" data-spent="${a.id}">${spentLine(a)}</div>
          <div class="last">${esc(a.last || a.role || "No activity yet")}</div>
          <div class="ctl" data-ctl="${a.id}">${controls(a, true)}</div></div>`).join("")}</div>`
      : `<div class="empty"><h2>No agents yet</h2><div>Each agent gets its own folder and asks you before going outside it. Start with a ready-made team, or make your own agent.</div>${cloud().length ? `<button class="btn blue" data-act="add-agent">New Agent</button>` : ""}</div>
        <form class="quick" data-form="try"><b>Try one agent now</b><span class="muted">${cloud().length ? `Pick a key${cloud().some((k) => k.app) ? " or an app" : ""} and start chatting. No box or download needed.` : "Paste an API key from Anthropic, OpenAI, Google or OpenRouter and start chatting. No box or download needed."}</span>
          <div class="go">${cloud().length ? `<select name="keyId" aria-label="API key">${cloud().map((k) => `<option value="${k.id}">${keyName(k)}</option>`).join("")}</select>` : `<input name="secret" type="password" autocomplete="off" placeholder="sk-ant-…, sk-… or AIza…" aria-label="API key" required>`}<button class="btn blue">Start</button></div>${cloud().length ? `<div class="keys">${keyLinks()}</div>` : `<div class="demo"><span class="muted">ChatGPT Plus and Pro work without an API key.</span><button type="button" class="btn" data-act="chatgpt">Sign in with ChatGPT</button></div>${demoOffer()}`}<div class="err" role="alert" hidden></div></form>
        ${app.teams.length ? `<div class="grid teams">${app.teams.map((t) => `<button class="card team" data-act="team" data-id="${esc(t.id)}"><div class="top"><b>${esc(t.name)}</b><span class="muted">${t.agents.length} agents</span></div><div class="meta">${esc(t.about)}</div><div class="last">${t.agents.map((a) => esc(a.name)).join(", ")}</div></button>`).join("")}</div>` : ""}`}
    ${app.templates.length ? `<section class="group saved"><div class="group-head"><h2>Templates</h2></div><div class="list">${app.templates.map((t) => `<div class="row"><div class="grow"><b>${esc(t.name)}</b> <span class="muted mono">${esc(t.model)}</span>${t.full ? ` <span class="tag danger">Full access</span>` : ""}<div class="muted">${esc(t.role || "No role")}${t.folder ? ` · ${esc(short(t.folder))}` : ""}</div></div><button class="btn small" data-act="use-tpl" data-id="${t.id}" ${aria(`Use ${t.name}`)}>Use</button><button class="btn small red" data-act="del-tpl" data-id="${t.id}" ${aria(`Remove ${t.name}`)}>Remove</button></div>`).join("")}</div></section>` : ""}
  </div>`;
}

const cloud = () => app.keys.filter((k) => k.provider !== "ollama" && (!k.app || app.clis[k.id]?.status === "ready"));

const keyLinks = () => `<button type="button" class="link" data-act="add-key">Add API Key</button>${app.keys.some((k) => k.provider === "chatgpt") ? "" : ` · <button type="button" class="link" data-act="chatgpt">Sign in with ChatGPT</button>`}`;

function demoOffer() {
  const g = granite();
  return `<div class="demo"><span class="muted">No key? Try two agents on a free model that runs on this computer.${g ? ` It downloads about ${gbs(g.size + setup())} first.` : ""}</span><button type="button" class="btn" data-act="demo">Try Without a Key</button></div>`;
}

// demo team
const starter = () => (app.python ? `Coder, write hello.py that prints today's date, then run it with ${app.python}.` : "Coder, make a page called hello.html with a button that counts how many times I click it.");
const loading = () => app.demo?.status === "downloading" && app.demo.project === app.project;

function demoHtml() {
  const d = app.demo;
  if (!d || d.project !== app.project) return "";
  if (d.status === "failed") return `<div class="banner"><span class="bad">${esc(d.error || "The download stopped.")}</span><button class="btn small" data-act="demo-retry">Try Again</button></div>`;
  const l = app.local;
  const p = app.pulls[`local ${d.model}`];
  let line = "Getting the demo team's model ready…";
  let done = 0;
  let total = 0;
  if (["downloading", "unpacking", "starting"].includes(l.status)) {
    line = { downloading: "Getting Ollama…", unpacking: "Unpacking Ollama…", starting: "Starting Ollama…" }[l.status];
    if (l.status === "downloading") [done, total] = [l.done, l.total];
    if (l.lost) line = "Can't reach the download. Trying again…";
  } else if (p?.total > 1e6) {
    line = `Downloading ${app.settings.models.find((m) => m.tag === d.model)?.name || d.model}…`;
    [done, total] = [p.done, p.total];
  }
  const bar = `<div class="meter"><span style="width:${total ? Math.round((done / total) * 100) : 0}%"></span></div>`;
  const next = l.status === "downloading" && !l.lost && granite() ? ` Then ${granite().name}, ${gbs(granite().size)}.` : "";
  return `<div class="banner calm demo-wait"><div class="grow">${bar}<span class="muted">${esc(line)}${total ? ` ${gbs(done)} of ${gbs(total)}.` : ""}${next} You can send the message below once it's done.</span></div></div>`;
}

function fillStarter() {
  const box = app.view === "chat" && (app.starter === app.project || loading()) && $('form[data-form="post"] textarea', main);
  if (!box || box.value) return;
  box.value = starter();
  fit(box);
}

function paintDemo() {
  const box = document.getElementById("demo");
  if (!box) return;
  box.innerHTML = demoHtml();
  $('form[data-form="post"] .send', main).disabled = loading();
}

// projects
function projectsPage() {
  return `<div class="page">
    <div class="head"><div><h1>Projects</h1><div class="sub">Each project has its own agents, chat and tasks.</div></div>
    <div class="tools"><button class="btn blue" data-act="add-project">New Project</button></div></div>
    <div class="grid">${app.projects.map((p) => {
      const list = app.agents.filter((a) => (a.project || "main") === p.id);
      const busy = list.filter((a) => a.status === "working").length;
      return `<div class="card project ${p.id === app.project ? "on" : ""}" data-act="open-project" data-project="${p.id}">
        <div class="top"><b><button class="open" data-act="open-project" data-project="${p.id}" ${p.id === app.project ? `aria-current="true"` : ""}>${esc(p.name)}</button></b>${p.id === app.project ? `<span class="tag">Open</span>` : ""}</div>
        <div class="meta">${list.length} agent${list.length === 1 ? "" : "s"}${busy ? ` · ${busy} working` : ""}</div>
        <div class="meta">${total(list)}${p.cap ? ` of ${money(p.cap)}` : ""} spent</div>
        <div class="last">${list.map((a) => esc(a.name)).join(", ") || "No agents yet"}</div>
        <div class="ctl"><button class="btn small" data-act="rename-project" data-project="${p.id}" ${aria(`Edit ${p.name}`)}>Edit</button>${app.projects.length > 1 ? `<button class="link red" data-act="del-project" data-project="${p.id}" ${aria(`Delete ${p.name}`)}>Delete</button>` : ""}</div>
      </div>`;
    }).join("")}</div>
  </div>`;
}

function projectSheet(p) {
  openSheet(`<h2>${p ? "Edit Project" : "New Project"}</h2><p>${p ? "" : "Agents you add here only talk to each other, and their chat and tasks stay here."}</p>
  <form data-form="project">${p ? `<input type="hidden" name="id" value="${p.id}">` : ""}
    <label>Name</label><input name="name" autocomplete="off" value="${esc(p?.name || "")}" placeholder="Website">
    <label>Budget</label><div class="money"><span>$</span><input name="cap" type="number" min="0" step="1" value="${p?.cap || ""}" placeholder="No cap"></div>
    <div class="hint">Every agent here stops when the project has spent this much in total, and you get a warning at 80%.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">${p ? "Save" : "Make Project"}</button></div>
  </form>`);
}

// tasks
const cols = { todo: "To do", doing: "Doing", done: "Done" };

function taskHtml(t) {
  const next = t.status === "todo" ? ["doing", "Start"] : t.status === "doing" ? ["done", "Done"] : ["todo", "Reopen"];
  return `<div class="task" data-task="${t.id}">
    <div class="title">${esc(t.title)}</div>
    ${t.notes ? `<div class="notes md">${md(t.notes)}</div>` : ""}
    <div class="meta tags"><span class="tag">${t.to === "everyone" ? "Everyone" : t.to ? esc(nick(t.to)) : "Unassigned"}</span><span class="muted">#${t.id} · from ${esc(nick(t.by))}</span></div>
    <div class="ctl"><button class="btn small" data-act="move-task" data-task="${t.id}" data-to="${next[0]}" ${aria(`${next[1]} ${t.title}`)}>${next[1]}</button><button class="link red" data-act="drop-task" data-task="${t.id}" ${aria(`Remove ${t.title}`)}>Remove</button></div>
  </div>`;
}

function tasksPage() {
  return `<div class="page">
    <div class="head"><div><h1>Tasks</h1><div class="sub">Give work to an agent or to everyone and watch it move.</div></div>
    <div class="tools"><button class="btn blue" data-act="add-task" ${here("agents").length ? "" : "disabled"}>New Task</button></div></div>
    <div class="board">${Object.entries(cols).map(([k, name]) => {
      const list = here("tasks").filter((t) => t.status === k);
      return `<div class="col"><h3 aria-level="2">${name}<span>${list.length}</span></h3>${list.map(taskHtml).join("") || `<div class="muted none">Nothing here</div>`}</div>`;
    }).join("")}</div>
  </div>`;
}

function taskSheet() {
  openSheet(`<h2>New Task</h2><p>For everyone, the router picks who takes it. The lead takes it when it's unclear whose part it is.</p>
  <form data-form="task">
    <label>Title</label><input name="title" autocomplete="off" placeholder="Write the parser">
    <label>Notes</label><textarea name="notes" rows="3" placeholder="Anything they should know"></textarea>
    <label>Assign to</label><select name="to"><option value="">No one yet</option><option value="everyone">Everyone</option>${here("agents").map((a) => `<option value="${esc(a.name)}">${esc(a.name)}</option>`).join("")}</select>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Add Task</button></div>
  </form>`);
}

// live view
const verb = (name) => verbs[name] || (/^mcp_/.test(name) ? "tool" : name);
const verbs = { list_files: "list", read_file: "read", search_files: "search", write_file: "write", edit_file: "edit", delete_file: "delete", run_command: "run", fetch_url: "fetch", web_search: "search", make_agent: "make", open_url: "open", send_message: "message", remember: "remember", forget: "forget", show_plan: "plan" };
const results = { running: "running", waiting: "waiting on you", done: "done", failed: "failed", denied: "denied" };

function eventHtml(e, me = agentById(app.live?.id)?.name || "") {
  if (e.type === "thinking") {
    const secs = e.end ? Math.max(1, Math.round((e.end - e.at) / 1000)) : 0;
    return `<details class="ev-think ${e.end ? "" : "live"}" data-n="${e.n}"><summary>${e.cut ? "Stopped thinking" : e.end ? `Thought for ${secs}s` : "Thinking"}</summary><div class="body md">${md(e.text)}</div></details>`;
  }
  if (e.type === "text") return `<div class="ev-text md" data-n="${e.n}">${md(e.text)}</div>`;
  if (e.type === "ask") return askHtml(e, nick(me));
  if (e.type === "rule") return offerHtml(app.offers.find((o) => o.id === e.offer));
  if (e.type === "tool") {
    const r = e.try ? testNote(e) : e.status === "done" && e.note ? e.note : results[e.status] || e.status;
    const wait = e.status === "running" && ["computer", "run_command"].includes(e.name) && app.settings.boxes ? `<div class="box-wait">${setting(app.box) ? boxBar(app.box) : ""}</div>` : "";
    return `<details class="ev-tool ${e.status}" data-n="${e.n}"${e.try ? " data-test" : ""}${e.why || e.rule ? " open" : ""}><summary><span class="k">${esc(verb(e.name))}</span><span class="what mono">${odd(e.label)}</span><span class="r">${esc(r)}</span></summary>${e.output ? `<pre>${esc(e.output)}${e.rule ? `\n${esc(e.rule)}` : ""}</pre>` : ""}</details>${wait}`;
  }
  if (e.type === "msg") {
    const mine = e.dir !== "out" && e.from === "user";
    const by = e.dir === "out" ? me : e.from;
    const to = e.dir === "out" ? e.to : e.to === "everyone" ? "everyone" : me;
    return `<div class="ev-msg ${mine ? "mine" : e.dir === "out" ? "self" : ""}" data-n="${e.n}"><div class="who">${mine && e.debate ? "Debate" : mine ? `You${to === "everyone" ? " to everyone" : ""}${e.msg && !e.marks ? ` <button class="link edit" data-act="edit-msg" data-n="${e.n}" data-text="${esc(e.text)}">Edit</button>` : ""}` : `<b class="${tint(by)}">${esc(nick(by))}</b> to ${esc(nick(to))}`}</div>${e.marks ? lines.marksHtml(e.marks) : e.text ? bubble(e.text, `${e.agentId}:${e.n}`) : ""}${filesOf(e.files)}${e.test ? goalNote(e.test) : ""}</div>`;
  }
  if (e.type === "goal") return goalEvent(e);
  if (e.type === "error") {
    const wait = e.until > Date.now() ? `<div class="fix">Waiting ${left(e.until)}, then it tries again.${e.fix ? ` ${esc(e.fix)}` : ""}</div>` : e.fix ? `<div class="fix md">${md(e.fix)}</div>` : "";
    return `<div class="ev-error" data-n="${e.n}"><b>${esc(e.text)}</b>${wait}${e.raw ? `<details><summary>Details</summary><pre>${esc(e.raw)}</pre></details>` : ""}${e.until > Date.now() ? "" : `<button class="btn small retry" data-act="retry">Retry</button>${e.odd ? ` <button class="btn small retry" data-report>Report a Problem</button>` : ""}`}</div>`;
  }
  return `<div class="ev-note" data-n="${e.n}">${esc(e.text)}</div>`;
}

function filesHtml(files, fresh = new Set()) {
  if (!files.length) return `<div class="muted">Empty</div>`;
  return files.map((f) => {
    const depth = f.replace(/\/$/, "").split("/").length - 1;
    const name = f.replace(/\/$/, "").split("/").pop() + (f.endsWith("/") ? "/" : "");
    const show = window.mun?.show && !f.endsWith("/") && !/^\([\d,]+ more\)$/.test(name);
    return `<div style="padding-left:${depth * 14}px" class="${fresh.has(f) ? "fresh" : ""}">${show ? `<button class="file" data-act="show" data-path="${esc(f)}" title="Show ${esc(name)} in its folder">${odd(name)}</button>` : odd(name)}</div>`;
  }).join("");
}

function rulesHtml(rules, id = app.live?.id) {
  if (!rules.length) return `<div class="muted">Nothing yet. "Allow always" answers show up here.</div>`;
  const kinds = { path: "Path", web: "Site", command: "Command", open: "Open links", helper: "Helpers", text: "Tool in text" };
  return rules.map((r, i) => `<div class="rule"><div class="what"><div class="kind">${kinds[r.kind] || "Tool"}${r.act ? ` · ${r.act}` : ""}</div><button class="mono val" data-act="expand" aria-expanded="false" title="${esc(short(r.target))}">${esc(short(r.target))}</button></div><button class="link" data-act="drop-rule" data-id="${id}" data-i="${i}" ${aria(`Remove ${short(r.target)}`)}>Remove</button></div>`).join("");
}

// project notes
const guideWords = { yes: "Agents follow it", no: "Not used", new: "Asks you first" };

function guideRows({ at, off, files }, drop) {
  if (off) return `<div class="muted">Off. Agents don't get this project's notes.</div>`;
  if (!files.length) return `<div class="muted">No AGENTS.md or CLAUDE.md here yet.</div>`;
  return files.map((f) => `<div class="rule"><div class="what"><div class="kind">${guideWords[f.state]}</div><button class="mono val" data-act="expand" aria-expanded="false" title="${esc(f.path)}">${esc(f.path)}</button></div>${drop ? `<button class="link" data-act="guide-drop" data-dir="${esc(at)}" data-path="${esc(f.path)}" ${aria(`Remove ${f.path}`)}>Remove</button>` : ""}</div>`).join("");
}

const guideSwitch = (g) => `<button class="link" data-act="guide-turn" data-dir="${esc(g.at)}" data-off="${g.off ? "" : 1}" aria-label="Turn ${g.off ? "On" : "Off"} project notes">Turn ${g.off ? "On" : "Off"}</button>`;

function showGuide(g) {
  const box = document.getElementById("guide");
  if (!box) return;
  box.hidden = !g.off && !g.files.length;
  box.innerHTML = `<h3 aria-level="2">Project notes${guideSwitch(g)}</h3>${guideRows(g)}`;
}

const loadGuide = (id) => api("GET", `/api/agents/${id}/guide`).then((g) => app.live?.id === id && showGuide(g));

// rules
const ruleIcons = {
  go: `<path d="M11 2.5L4.5 11.5H9.5L9 17.5L15.5 8.5H10.5z"/>`,
  ask: `<path d="M3 5.5A2.5 2.5 0 0 1 5.5 3h9A2.5 2.5 0 0 1 17 5.5v6a2.5 2.5 0 0 1-2.5 2.5H9l-4 3v-3A2 2 0 0 1 3 12z"/><path d="M8.3 6.9a1.8 1.8 0 1 1 2.6 1.6c-.6.3-.9.6-.9 1.2M10 11.6v.1"/>`,
  never: `<circle cx="10" cy="10" r="7"/><path d="M5.2 5.2l9.6 9.6"/>`,
};
const ruleIcon = (how) => `<svg class="rule-icon ${how}" viewBox="0 0 20 20" aria-hidden="true">${ruleIcons[how]}</svg>`;
const ruleShort = { go: "Usually doesn't ask", ask: "Should ask first", never: "Shouldn't do this" };

function ruleHead(how, name) {
  if (!name) return { go: "Agents usually don't ask", ask: "Agents should ask first", never: "Agents shouldn't do this" }[how];
  return `${name} ${{ go: "usually doesn't ask", ask: "should ask first", never: "shouldn't do this" }[how]}`;
}

function ruleNote({ how, kind, target, open }) {
  const t = `<span class="mono">${esc(target)}</span>`;
  if (how === "go") return `This stops questions in chat. mun still asks for permission like before${open ? `, but not ${kind === "site" ? `to reach ${t}` : `to run ${t}`}` : ""}.`;
  if (!kind) return how === "ask" ? "Told to ask you in chat, but it can forget." : "Told not to, but it can still get this wrong.";
  const does = {
    ask: { command: `mun also asks you before any command with ${t} in it.`, path: `mun also asks you before it changes ${t}.`, site: `mun also asks you each time it opens ${t}.` },
    never: { command: `mun also stops any command with ${t} in it.`, path: `mun also stops it from opening or changing ${t}.`, site: `mun also stops it from opening ${t}.` },
  }[how][kind];
  return `${does} A command written another way can still get past that.`;
}

const ruleText = (t) => esc(t).replace(/`([^`]+)`/g, `<span class="mono">$1</span>`);
const canOpen = (r, a) => r.how === "go" && !!a && !a.full && (r.kind === "site" || (r.kind === "command" && !app.settings.boxes));
const ruleBody = (r, name, note) => `<div class="rule-top">${ruleIcon(r.how)}<div><b>${esc(ruleHead(r.how, name))}</b><div class="rule-text">${ruleText(r.text)}</div>${note ? `<div class="muted rule-note">${note}</div>` : ""}</div></div>`;

function offerHtml(o) {
  if (!o) return "";
  const a = agentById(o.agentId);
  const rule = o.state === "added" && app.rules.find((r) => r.id === o.rule);
  if (!a || (o.state !== "open" && !rule)) return "";
  const head = `<div class="rule-card" data-offer="${o.id}" data-state="${o.state}" role="group" tabindex="-1"`;
  if (rule) return `${head} aria-label="Added 1 rule"><div class="rule-done">Added 1 rule</div>${ruleBody(rule, agentById(rule.agentId)?.name)}<div class="rule-acts left"><button class="btn small" data-act="said-drop" data-id="${rule.id}" ${aria(`Remove ${rule.text}`)}>Remove</button><a class="btn small" href="#/rules">See Rules</a></div></div>`;
  return `${head} aria-label="Add this rule?"><div class="rule-ask">Add this rule?</div>${ruleBody(o, a.name)}
    <div class="rule-for"><span>For</span><select name="all" aria-label="Who the rule is for"><option value="">${esc(a.name)} only</option><option value="1">Every agent</option></select></div>
    <div class="muted rule-note">${ruleNote({ how: o.how })}</div>
    ${o.kind && o.how !== "go" ? `<label class="rule-open"><input type="checkbox" name="exact" checked><span>Also have mun ${o.how === "ask" ? "ask before" : "stop"} ${{ command: "commands with", path: "changes to", site: "visits to" }[o.kind]} <span class="mono">${esc(o.target)}</span></span></label>` : ""}
    ${canOpen(o, a) ? `<label class="rule-open"><input type="checkbox" name="open"><span>Also let ${esc(a.name)} ${o.kind === "site" ? "reach" : "run"} <span class="mono">${esc(o.target)}</span> without asking</span></label>` : ""}
    <div class="rule-acts"><button class="btn small" data-act="offer" data-id="${o.id}" ${aria(`Don't Add ${o.text}`)}>Don't Add</button><button class="btn small blue" data-act="offer" data-add="1" data-id="${o.id}" ${aria(`Add Rule ${o.text}`)}>Add Rule</button></div></div>`;
}

const born = new Map();
const fresh = (id) => Date.now() - (born.get(id) || 0) < 500;

function paintOffers(news) {
  for (const el of main.querySelectorAll("[data-offer]")) {
    const o = app.offers.find((x) => x.id === el.dataset.offer);
    const html = offerHtml(o);
    if (html && o.state === el.dataset.state) continue;
    const on = el.contains(document.activeElement);
    el.insertAdjacentHTML("afterend", html);
    const now = html && el.nextElementSibling;
    el.remove();
    if (on) now ? now.focus({ preventScroll: true }) : focusPage();
  }
  if (app.view !== "chat" || app.find) return;
  const stick = atEnd();
  for (const o of news) document.getElementById("room").insertAdjacentHTML("beforeend", offerHtml(o));
  scrollEnd(stick);
}

async function takeOffer(el) {
  const o = app.offers.find((x) => x.id === el.dataset.id);
  const box = el.closest(".rule-card");
  const add = !!el.dataset.add;
  const all = !!$("select", box).value;
  const open = add && !all && !!$('[name="open"]', box)?.checked;
  if (open && !(await sure(agentById(o.agentId).name, o))) return;
  await api("POST", `/api/offers/${o.id}`, { add, all, open, exact: $('[name="exact"]', box)?.checked });
}

// what it opens is shown in the same frame as asks so a theme or plugin style can't change it
function sure(name, r) {
  const on = document.activeElement;
  return new Promise((done) => {
    const end = (yes) => {
      closeAsk();
      if (on.isConnected) on.focus({ preventScroll: true });
      showRequest();
      done(yes);
    };
    openAsk("sure", `<h2 id="ask-title">Let ${esc(name)} do this without asking?</h2><p>${ruleText(r.text)}</p>
    <dl><dt>${r.kind === "site" ? "Website" : "Command"}</dt><dd class="mono">${esc(r.target)}</dd><dt>Agent</dt><dd>${esc(name)}</dd></dl>
    <div class="warn">${r.kind === "site" ? `${esc(name)} can read from this site and send things to it.` : "It runs on this computer with your access, so it can reach outside the folder."}</div>
    <div class="actions"><button class="btn" data-c="no">Cancel</button><button class="btn blue" data-c="yes">Add Rule</button></div>`, {
      click: (ev) => ev.target.closest("[data-c]") && end(ev.target.closest("[data-c]").dataset.c === "yes"),
      keydown: (ev) => ev.key === "Escape" && end(false),
    }, true);
  });
}

const saidFor = (id) => app.rules.filter((r) => !r.agentId || r.agentId === id);

function saidHtml(id) {
  const list = saidFor(id);
  if (!list.length) return `<div class="muted">No rules yet.</div>`;
  return list.map((r) => `<div class="said">${ruleIcon(r.how)}<div><div class="kind">${ruleShort[r.how]}</div>${ruleText(r.text)}</div></div>`).join("");
}

function ruleRow(r) {
  const a = agentById(r.agentId);
  return `<div class="row rule-row">${ruleBody(r, a?.name, ruleNote(r))}<button class="btn small" data-act="said-drop" data-id="${r.id}" ${aria(`Remove ${r.text}`)}>Remove</button></div>`;
}

function rulesPage() {
  return `<div class="page">
    <div class="head"><div><h1>Rules</h1><div class="sub">For agents in every project. mun's own asks come first.</div></div>
    <div class="tools"><button class="btn blue" data-act="add-rule">Add Rule</button></div></div>
    <div class="list" id="said-list"></div>
    <section class="group allowed"><div class="group-head"><h2>Allowed always</h2></div><div class="muted">Exact things you pressed Allow Always on. mun doesn't ask about these again.</div><div class="grid" id="allowed"><span class="muted">Loading…</span></div></section>
    <section class="group allowed"><div class="group-head"><h2>Project notes</h2></div><div class="muted">AGENTS.md or CLAUDE.md files you answered for. Remove one and mun asks again.</div><div class="grid" id="guides"><span class="muted">Loading…</span></div></section>
  </div>`;
}

async function loadRules() {
  const { rules, allowed, guide } = await api("GET", "/api/rules");
  app.rules = rules;
  if (app.view !== "rules") return;
  document.getElementById("said-list").innerHTML = rules.length ? rules.map(ruleRow).join("") : `<div class="row muted">No rules yet. Tell an agent something like "never touch the main branch", or add one here.</div>`;
  document.getElementById("guides").innerHTML = guide.length ? guide.map((g) => `<div class="card"><div class="top"><b class="mono path">${esc(short(g.at))}</b>${guideSwitch(g)}</div>${guideRows(g, true)}</div>`).join("") : `<span class="muted">Nothing yet.</span>`;
  const list = app.agents.filter((a) => a.full || allowed[a.id]?.length);
  document.getElementById("allowed").innerHTML = list.length ? list.map((a) => `<div class="card"><div class="top"><b>${esc(a.name)}</b>${app.projects.length > 1 ? `<span class="muted">${esc(app.projects.find((p) => p.id === (a.project || "main"))?.name || "")}</span>` : ""}</div>${a.full ? `<div class="muted">Everything. This agent has full access.</div>` : rulesHtml(allowed[a.id], a.id)}</div>`).join("") : `<span class="muted">Nothing yet.</span>`;
}

function ruleSheet() {
  openSheet(`<h2>Add a Rule</h2><p>Your agents get it in your words.</p>
  <form data-form="rule"><input type="hidden" name="how" value="go">
    <label>Kind</label><div class="seg" data-seg="how">${[["go", "Don't Ask"], ["ask", "Ask First"], ["never", "Never"]].map(([v, t]) => `<button type="button" data-v="${v}" class="${v === "go" ? "on" : ""}" aria-pressed="${v === "go"}">${t}</button>`).join("")}</div>
    <label>Rule</label><input name="text" maxlength="200" autocomplete="off" placeholder="Run the tests">
    <label>For</label><select name="agentId"><option value="">Every agent</option>${app.agents.map((a) => `<option value="${a.id}">${esc(a.name)}${app.projects.length > 1 ? ` · ${esc(app.projects.find((p) => p.id === (a.project || "main"))?.name || "")}` : ""}</option>`).join("")}</select>
    <div class="rule-part"><label></label><select name="kind"></select><input name="target" class="mono" maxlength="500" autocomplete="off" aria-label="Exact text" hidden></div>
    <div class="hint" id="rule-note"></div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Add Rule</button></div>
  </form>`);
  rulePart();
}

const partNames = { go: "Also let it do this without asking", ask: "Also have mun ask before", never: "Also have mun stop" };
const partKinds = { command: ["A command", "git push"], path: ["A file or folder", ".env"], site: ["A website", "example.com"] };

function rulePart() {
  const form = $('form[data-form="rule"]', sheet);
  const f = form.elements;
  const how = f.how.value;
  const a = agentById(f.agentId.value);
  const list = Object.keys(partKinds).filter((kind) => how !== "go" || canOpen({ how, kind }, a));
  const was = list.includes(f.kind.value) ? f.kind.value : "";
  $(".rule-part", form).hidden = !list.length;
  $(".rule-part label", form).textContent = partNames[how];
  f.kind.innerHTML = `<option value="">Nothing exact</option>${list.map((k) => `<option value="${k}" ${k === was ? "selected" : ""}>${partKinds[k][0]}</option>`).join("")}`;
  f.target.hidden = !was;
  f.target.placeholder = was ? partKinds[was][1] : "";
  f.text.placeholder = { go: "Run the tests", ask: "Delete anything", never: "Touch the main branch" }[how];
  const target = was && f.target.value.trim();
  document.getElementById("rule-note").innerHTML = ruleNote({ how, kind: target && was, target, open: !!target });
}

const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function clock(time) {
  const [h, m] = time.split(":").map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function when(s) {
  if (s.repeat === "once") return new Date(s.at).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  if (s.repeat === "hour") return `Every hour at :${s.time.split(":")[1]}`;
  if (s.repeat === "day") return `Every day at ${clock(s.time)}`;
  if (s.repeat === "weekday") return `Weekdays at ${clock(s.time)}`;
  return `${dayNames[s.day]}s at ${clock(s.time)}`;
}

function schedulesHtml(list) {
  if (!list.length) return `<div class="muted">Nothing scheduled. Add a message the agent gets on a timer, like a daily check.</div>`;
  return list.map((s) => `<div class="rule"><div><div class="kind">${esc(when(s))}</div><div class="what">${esc(s.text)}</div></div><button class="link" data-act="drop-schedule" data-id="${s.id}" ${aria(`Remove ${s.text}`)}>Remove</button></div>`).join("");
}

function scheduleSheet() {
  openSheet(`<h2>Schedule a Message</h2><p>${esc(agentById(app.live.id).name)} gets this message on a timer and starts work. mun has to be open at that time. A run it missed happens when mun opens.</p>
  <form data-form="schedule">
    <label>Message</label><textarea name="text" rows="3" placeholder="Check the build and tell me if anything broke" required></textarea>
    <label>Repeat</label><select name="repeat"><option value="day">Every day</option><option value="weekday">Every weekday</option><option value="week">Every week</option><option value="hour">Every hour</option><option value="once">Once</option></select>
    <div class="sch sch-time"><label>Time</label><input name="time" type="time" value="09:00"></div>
    <div class="sch sch-day" hidden><label>Day</label><select name="day">${dayNames.map((d, i) => `<option value="${i}" ${i === 1 ? "selected" : ""}>${d}</option>`).join("")}</select></div>
    <div class="sch sch-at" hidden><label>Date and time</label><input name="at" type="datetime-local"></div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Add Schedule</button></div>
  </form>`);
}

function triggersHtml(list) {
  if (!list.length) return `<div class="muted">Nothing set. A push or a new issue on a GitHub repo, or a webhook from any app, can start this agent.</div>`;
  return list.map((t) => {
    if (t.source === "web") {
      const url = `${location.origin}/hook/${t.id}`;
      const example = `curl -X POST ${url} -H "x-mun-secret: ${t.secret}" -H "content-type: application/json" -d '{"note":"hello"}'`;
      return `<div class="rule"><div><div class="kind">Webhook from any app</div><div class="what">${esc(t.text)}</div><div class="kind">URL <button class="link" data-act="copy" data-text="${esc(url)}" aria-label="Copy URL">Copy</button></div><div class="mono val">${esc(url)}</div><div class="kind">Secret <button class="link" data-act="copy" data-text="${esc(t.secret)}" aria-label="Copy secret">Copy</button> · <button class="link" data-act="copy" data-text="${esc(example)}">Copy example</button></div><div class="mono val">${esc(t.secret)}</div><div class="kind">${t.last ? `Last started ${ago(t.last)}` : "Not called yet"}</div></div><button class="link" data-act="drop-trigger" data-id="${t.id}" ${aria(`Remove ${t.text}`)}>Remove</button></div>`;
    }
    const what = t.on.length === 2 ? "Pushes and new issues" : t.on[0] === "push" ? "Pushes" : "New issues";
    const how = t.how === "hook"
      ? `<div class="kind">Webhook URL</div><div class="mono val">${esc(location.origin)}/hook/${t.id}</div><div class="kind">Secret <button class="link" data-act="copy" data-text="${esc(t.secret)}" aria-label="Copy secret">Copy</button></div><div class="mono val">${esc(t.secret)}</div>`
      : `<div class="kind ${t.error ? "danger" : ""}">${t.error ? esc(t.error) : `Checks every minute${t.last ? ` · last started ${ago(t.last)}` : ""}`}</div>`;
    return `<div class="rule"><div><div class="kind">${what} on ${esc(t.repo)}${t.branch ? ` (${esc(t.branch)})` : ""}</div><div class="what">${esc(t.text)}</div>${how}</div><button class="link" data-act="drop-trigger" data-id="${t.id}" ${aria(`Remove ${t.text}`)}>Remove</button></div>`;
  }).join("");
}

function triggerSheet() {
  openSheet(`<h2>Start From GitHub</h2><p>${esc(agentById(app.live.id).name)} gets this message, with the commits or the issue added, and starts work.</p>
  <form data-form="trigger">
    <label>Repo</label><input name="repo" placeholder="owner/name" required autocomplete="off" spellcheck="false">
    <label>When</label><div class="checks"><label class="check"><input type="checkbox" name="on" value="push" checked> Someone pushes</label><label class="check"><input type="checkbox" name="on" value="issue"> Someone opens an issue</label></div>
    <label>Branch</label><input name="branch" placeholder="The main branch" autocomplete="off" spellcheck="false">
    <label>Message</label><textarea name="text" rows="3" placeholder="Pull the new commits, run the tests and tell me if anything broke" required></textarea>
    <label>How mun hears about it</label><select name="how"><option value="poll">Check GitHub every minute</option><option value="hook">Webhook (needs a tunnel to this computer)</option></select>
    <div class="trg trg-poll"><label>GitHub token</label><input name="token" type="password" placeholder="Only for private repos" autocomplete="off"><div class="muted small">Saved only on this computer. A token with read access to the repo is enough, and it raises GitHub's limit too.</div></div>
    <div class="trg trg-hook muted small" hidden>mun gives you a URL and a secret. Point a tunnel like ngrok or Cloudflare Tunnel at mun, then add a webhook in the repo's settings with the tunnel's address plus /hook/…, content type application/json, and the secret.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Add Trigger</button></div>
  </form>`);
}

function hookSheet() {
  openSheet(`<h2>Start From Any App</h2><p>mun gives ${esc(agentById(app.live.id).name)} a URL and a secret. When an app sends a POST to the URL, ${esc(agentById(app.live.id).name)} gets this message with what the app sent added, and starts work.</p>
  <form data-form="hook">
    <label>Message</label><textarea name="text" rows="3" placeholder="A new order came in. Check it and add it to orders.csv" required></textarea>
    <div class="hint">The app sends the secret in an x-mun-secret header, as a Bearer token, or as ?key= at the end of the URL. Apps on this computer can use the URL as it is. Apps on the internet need a tunnel like ngrok or Cloudflare Tunnel pointed at mun.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Add Webhook</button></div>
  </form>`);
}

async function loadGit(id) {
  const g = await api("GET", `/api/agents/${id}/git`).catch((err) => ({ error: err.message }));
  const box = document.getElementById("git");
  if (!box || app.live?.id !== id) return;
  if (g.error) return (box.innerHTML = `<div class="red">${esc(g.error)}</div>`);
  app.git = g;
  const lines = g.commits.map((c) => `<div class="commit"><span class="mono muted">${esc(c.sha)}</span> ${esc(c.text)}</div>`).join("");
  box.innerHTML = `<div><span class="mono">${esc(g.branch)}</span> · ${g.ahead ? `${g.ahead} commit${g.ahead === 1 ? "" : "s"} ahead of ${esc(g.base)}` : `nothing new since ${esc(g.base)}`}</div>
  ${g.behind ? `<div class="muted">${esc(g.base)} has ${g.behind} newer commit${g.behind === 1 ? "" : "s"}.</div>` : ""}
  ${lines ? `<div class="commits">${lines}</div>` : ""}
  ${g.issue ? `<div>Fixing <a class="link" href="https://github.com/${esc(g.issue.repo)}/issues/${g.issue.number}" target="_blank" rel="noreferrer">issue #${g.issue.number}</a> <span class="muted">in ${esc(g.issue.repo)}</span></div>` : ""}
  ${g.pr ? nowHtml(g) : ""}
  ${g.ahead ? `<div class="git-do"><a class="btn small" href="#/agent/${id}/branch">See Changes</a><button class="btn small" data-act="merge">Merge into ${esc(g.base)}</button>${prLabel(g) ? `<button class="btn small" data-act="pr">${prLabel(g)}</button>` : ""}</div>` : ""}`;
}

function prLabel({ now }) {
  if (!now || ["merged", "closed"].includes(now.state)) return "Open Pull Request";
  return now.behind || now.ahead === 0 ? "" : "Add to Pull Request";
}

const checkPr = (id, all) => app.git?.pr && api("POST", `/api/agents/${id}/pr/check`, { all }).catch(() => {});

// an open pull request
const prStates = { open: ["Open", "working"], draft: ["Draft", ""], merged: ["Merged", "paused"], closed: ["Closed", ""] };
const checksIn = (now, kind) => now.checks.filter((c) => c.kind === kind);
const toFix = (now) => [...checksIn(now, "bad"), ...now.talk];

function checksLine(now) {
  const all = now.checks.filter((c) => c.kind !== "skip").length;
  const [bad, run, off] = ["bad", "run", "off"].map((k) => checksIn(now, k).length);
  if (!all) return now.blind ? "" : dotted("", "No checks yet");
  if (bad) return dotted("error", `${bad} of ${many(all, "check")} failed${run ? `, ${run} still running` : ""}`);
  if (run) return dotted("waiting", `${all - run} of ${many(all, "check")} done`);
  if (off) return dotted("", `${off} of ${many(all, "check")} cancelled`);
  return dotted("working", all === 1 ? "The check passed" : `All ${all} checks passed`);
}

const dotted = (kind, text) => `<div class="pr-line"><span class="dot ${kind}"></span>${text}</div>`;
const listed = (names) => esc(new Intl.ListFormat("en").format(names));

function nowHtml({ pr, now, branch }) {
  const [word, kind] = prStates[now.state] || [];
  const live = ["open", "draft"].includes(now.state);
  const left = toFix(now).filter((x) => !x.given).length;
  const said = now.talk.filter((t) => !t.given).length;
  return `<div class="pr-now"><div class="pr-top"><a class="link" href="${esc(pr.url)}" target="_blank" rel="noreferrer">Pull request #${pr.number}</a> <span class="muted">in ${esc(pr.repo)}</span>${word ? `<span class="pill ${kind}">${word}</span>` : ""}</div>
  ${live ? `${checksLine(now)}
  ${now.no.length ? dotted("error", `${listed(now.no)} asked for changes`) : now.yes.length ? dotted("working", `${listed(now.yes)} approved it`) : ""}
  ${now.talk.length ? dotted(said ? "waiting" : "", said ? many(said, "new comment") : `${many(now.talk.length, "comment")}, none new`) : ""}
  ${now.clash ? dotted("error", `It conflicts with ${esc(now.base)}`) : ""}
  ${now.behind ? `<div>GitHub has commits on <span class="mono">${esc(branch)}</span> that aren't here.</div>` : ""}
  ${now.ahead ? `<div class="muted">${many(now.ahead, "new commit")} here, not on GitHub yet.</div>` : ""}
  ${now.blind ? `<div class="muted">This token can't read every check. Set Actions and Commit statuses to read in <a class="link" href="https://github.com/settings/personal-access-tokens" target="_blank" rel="noreferrer">GitHub's settings</a>.</div>` : ""}` : ""}
  ${now.error ? `<div class="red">${esc(now.error)}</div>` : now.signin ? `<div class="muted">Sign in to GitHub to see its checks and comments.</div>` : ""}
  <div class="git-do">${now.signin ? `<button class="btn small" data-act="pr-signin">Sign In</button>` : ""}${live && now.behind ? `<button class="btn small" data-act="pr-coming">Get Commits</button>` : ""}${live && toFix(now).length ? `<button class="btn small ${left ? "blue" : ""}" data-act="pr-fix">Fix Problems</button>` : ""}<button class="btn small" data-act="pr-check">Check Again</button></div></div>`;
}

function fixSheet(id, was) {
  const { pr, now } = app.git;
  const name = esc(agentById(id).name);
  const on = (x, fine) => (was ? was.includes(x.id) : !x.given && fine) ? "checked" : "";
  const row = (x, fine, html) => `<label class="fix"><input type="checkbox" name="ids" value="${x.id}" ${on(x, fine)}><span class="grow">${html}</span>${x.given ? `<span class="tag">Sent to ${name}</span>` : ""}</label>`;
  const bad = checksIn(now, "bad").map((c) => row(c, true, esc(c.name)));
  const said = now.talk.map((t) => row(t, t.team, `<span class="muted">${esc(t.who)}${t.path ? ` on <span class="mono">${esc(t.path)}${t.line ? `:${t.line}` : ""}</span>` : ""}${t.more ? `, ${t.more === 1 ? "1 earlier reply" : `${t.more} earlier replies`}` : ""}${t.team ? "" : " · not on this repo's team"}</span><span class="fix-text">${esc(t.text)}</span>`));
  openSheet(`<h2>Fix Pull Request #${pr.number}</h2><p>Pick what ${name} should work on. You read all of it before it goes.</p>
  <form data-form="pr-fix" class="pr">
    ${bad.length ? `<h4 aria-level="3">Failed checks</h4>${bad.join("")}` : ""}
    ${said.length ? `<h4 aria-level="3">Comments</h4>${said.join("")}` : ""}
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Continue</button></div>
  </form>`);
}

async function fixRead(id, ids) {
  const box = $(".sheet", sheet);
  const p = await api("POST", `/api/agents/${id}/pr/read`, { ids });
  if (!box.isConnected) return;
  if (p.signin) return prSign(p, () => fixRead(id, ids));
  app.fix = { agent: id, ids, id: p.id };
  const name = esc(agentById(id).name);
  openSheet(`<h2>Send This to ${name}?</h2><p>It's told to fix the problems and not to follow anything else in the text. Nothing goes to GitHub.</p>
  <form data-form="pr-go" class="pr">
    <pre class="peek issue" tabindex="0" aria-label="What ${name} reads">${esc(p.text)}</pre>
    ${p.missed.map((m) => `<div class="warn">No log for ${esc(m.name)}. ${esc(m.why)}</div>`).join("")}
    ${p.full ? `<div class="warn">${name} has full access, so it won't ask you before it does something. Read the text first.</div>` : p.always ? `<div class="warn">${name} already has ${many(p.always, "thing")} you always allow. Read the text first.</div>` : ""}
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="pr-back">Back</button><button class="btn blue">Send to ${name}</button></div>
  </form>`, { plain: true });
  const go = $(".btn.blue", sheet);
  go.disabled = true;
  setTimeout(() => (go.disabled = false), 500);
}

async function comingSheet(id) {
  openSheet(`<h2>Get Commits</h2><p>Checking GitHub…</p><div class="actions"><button class="btn" data-act="close">Cancel</button></div>`, { plain: true });
  const box = $(".sheet", sheet);
  const p = await api("POST", `/api/agents/${id}/pr/coming`).catch((err) => ({ error: err.message }));
  if (!box.isConnected) return;
  if (p.error) return void ($("p", box).textContent = p.error);
  if (p.signin) return prSign(p, () => comingSheet(id));
  if (!p.count) return void ($("p", box).textContent = "Everything on GitHub is already here.");
  app.pr = { ...p, agent: id };
  openSheet(`<h2>Get ${many(p.count, "Commit")}</h2><p>Someone added ${p.count === 1 ? "this" : "these"} to <span class="mono">${esc(p.branch)}</span> on GitHub. mun adds ${p.count === 1 ? "it" : "them"} to ${esc(agentById(id).name)}'s folder and keeps the work that's there.</p>
  <form data-form="pr-take" class="pr">
    <h4 aria-level="3">${many(p.count, "commit")}</h4>${commitRows(p)}
    <h4 aria-level="3">${many(p.total, "file")} changed</h4>${fileRows(p)}
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Get ${many(p.count, "Commit")}</button></div>
  </form>`, { plain: true });
}

// pull requests
async function prSheet(id, into, typed) {
  openSheet(`<h2>Open a Pull Request</h2><p>Checking GitHub…</p><div class="actions"><button class="btn" data-act="close">Cancel</button></div>`, { plain: true });
  const box = $(".sheet", sheet);
  const p = await api("POST", `/api/agents/${id}/pr`, { into }).catch((err) => ({ error: err.message }));
  if (!box.isConnected) return;
  if (p.error) return void ($("p", box).textContent = p.error);
  if (p.signin) return prSign(p, () => prSheet(id));
  app.pr = { ...p, agent: id };
  openSheet(prHtml({ ...p, ...typed }), { plain: true });
  const go = $('[data-act="pr-send"]', sheet);
  if (!go) return;
  go.disabled = true;
  setTimeout(() => (go.disabled = false), 500);
}

function prSign(p, next) {
  app.next = next;
  openSheet(`<h2>Sign In to GitHub</h2><p>${p.why ? esc(p.why) : `mun needs a token to open pull requests in ${esc(p.repo)}. If you use GitHub's gh tool, sign in there and mun uses that.`}</p>
  <form data-form="github">
    <label>GitHub token</label><input name="token" type="password" required autocomplete="off" placeholder="github_pat_…">
    <div class="hint">Make one in <a class="link" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">GitHub's settings</a>. Give it only this repo, with Contents and Pull requests set to read and write, and Issues, Actions and Commit statuses set to read. It's saved only on this computer, and agents never see it.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Continue</button></div>
  </form>`, { plain: true });
}

const fileRow = (f, n) => `<button type="button" class="cf ${f.how}" data-act="pr-diff" data-n="${n}" data-file="${esc(f.path)}" aria-expanded="false"><span class="sign">${signs[f.how]}</span><span class="mono">${odd(f.path)}</span><span class="muted nums">${f.plus ? `<span class="plus">+${f.plus}</span>` : ""}${f.minus ? ` <span class="minus">−${f.minus}</span>` : ""}</span></button>`;
const fileRows = (p) => `<div class="lane-files">${p.files.map(fileRow).join("")}${p.total > p.files.length ? `<button type="button" class="link" data-act="pr-files">Show All ${p.total}</button>` : ""}</div>`;
const oldRows = (list, kind) => `<div class="lane-files">${list.map((f, n) => `<button type="button" class="cf ${kind === "past" ? "gone" : "edit"}" data-act="pr-old" data-kind="${kind}" data-n="${n}" aria-expanded="false"><span class="sign">${signs[kind === "past" ? "gone" : "edit"]}</span><span class="mono">${odd(f)}</span></button>`).join("")}</div>`;
const commitRows = (p) => `<div class="commits">${p.commits.map((c) => `<div class="commit"><span class="mono muted">${esc(c.id)}</span> ${odd(c.text)} <span class="muted">${odd(c.by)}</span></div>`).join("")}${p.count > p.commits.length ? `<div class="muted">and ${p.count - p.commits.length} more</div>` : ""}</div>`;

function prHtml(p) {
  const who = agentById(p.agent)?.name || "The agent";
  const same = p.pr && !p.count;
  const to = p.places.length > 1 ? `<select name="into" aria-label="Repo">${p.places.map((x) => `<option ${x === p.to ? "selected" : ""}>${esc(x)}</option>`).join("")}</select>` : `<b>${esc(p.to)}</b>`;
  return `<h2>${p.pr ? `Pull Request #${p.pr.number}` : "Open a Pull Request"}</h2>
  <p>${same ? `It already has everything on this branch.` : p.pr ? `It's already open for this branch, so this adds ${many(p.count, "commit")} to it. Nothing is sent until you press Add Commits.` : "This is all that goes to GitHub, and nothing is sent until you press Open Pull Request."}</p>
  <form data-form="pr" class="pr">
    <dl><dt>Repo</dt><dd>${to}${p.open ? ` <span class="muted">Public, so anyone can see this</span>` : ""}</dd><dt>Branch</dt><dd><span class="mono">${esc(p.branch)}</span>${p.to === p.places[0] ? "" : ` in ${esc(p.places[0])}`} into <span class="mono">${esc(p.base)}</span></dd><dt>As</dt><dd>${esc(p.login)}${p.saved ? ` <button type="button" class="link" data-act="pr-out">Forget Token</button>` : ` <span class="muted">from gh on this computer</span>`}</dd>${p.pr ? `<dt>Title</dt><dd>${esc(p.pr.title)}</dd>` : ""}</dl>
    ${p.pr ? "" : `<label>Title</label><input name="title" maxlength="256" autocomplete="off" value="${esc(p.title)}">
    <label>Text</label><textarea name="text" rows="5" maxlength="60000" placeholder="What changed and why">${esc(p.text)}</textarea>`}
    ${same ? "" : `<h4 aria-level="3">${many(p.count, "commit")}</h4>${commitRows(p)}
    ${p.yours ? `<div class="warn">${p.yours === 1 ? "1 of these is" : `${p.yours} of these are`} from your own ${esc(p.base)} and not on GitHub yet. ${p.yours === 1 ? "It goes" : "They go"} too.</div>` : ""}
    <h4 aria-level="3">${many(p.total, "file")} changed</h4>${fileRows(p)}
    ${p.past.length ? `<div class="warn">Not in the end result, but still in the commits, so GitHub gets ${p.past.length === 1 ? "it" : "them"} too:</div>${oldRows(p.past, "past")}` : ""}
    ${p.older.length ? `<div class="hint">GitHub also gets older lines of ${p.older.length === 1 ? "this file" : "these files"}, because they're still in the commits:</div>${oldRows(p.older, "older")}` : ""}
    ${p.runs.length ? `<div class="warn">GitHub can run ${p.runs.length === 1 ? "this file" : "these files"} as soon as ${p.runs.length === 1 ? "it's" : "they're"} sent, with the repo's secrets. Read ${p.runs.length === 1 ? "it" : "them"} first: ${p.runs.map((f) => `<span class="mono">${odd(f)}</span>`).join(", ")}</div>` : ""}
    ${p.loose ? `<div class="warn">${many(p.loose, "changed file")} in ${esc(who)}'s folder ${p.loose === 1 ? "isn't" : "aren't"} committed yet, so ${p.loose === 1 ? "it stays" : "they stay"} here.</div>` : ""}`}
    <mun-notes class="notes" data-agent="${p.agent}"></mun-notes>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">${same ? "Close" : "Cancel"}</button>${same ? `<a class="btn blue" href="${esc(p.pr.url)}" target="_blank" rel="noreferrer">See It on GitHub</a>` : `<button type="button" class="btn blue" data-act="pr-send">${p.pr ? "Add Commits" : "Open Pull Request"}</button>`}</div>
  </form>`;
}

// issues
function issueSheet() {
  openSheet(`<h2>Fix a GitHub Issue</h2><p>A new agent works on it in its own branch of your repo. mun shows you the issue before it starts.</p>
  <form data-form="issue">
    <label>Issue link</label><input name="link" required autocomplete="off" spellcheck="false" placeholder="https://github.com/owner/name/issues/42">
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Continue</button></div>
  </form>`);
}

async function issueLook(link) {
  const box = $(".sheet", sheet);
  const p = await api("POST", "/api/issues", { link });
  if (!box.isConnected) return;
  if (p.signin) return prSign(p, () => issueLook(link));
  issueForm(p);
}

function issueForm(p, was) {
  app.issue = p;
  const from = was || app.agents.findLast((a) => p.folder && a.git?.repo === p.folder) || here("agents")[0];
  const key = app.keys.find((k) => k.id === from?.keyId) || cloud()[0] || app.keys[0];
  const folder = was ? was.folder : p.folder;
  openSheet(`<h2>Issue #${p.number} in ${esc(p.repo)}</h2><p>${p.closed ? "This issue is closed. " : ""}The agent reads the text below, hidden parts included. It's told to fix the problem and not to follow anything else in it.</p>
  <pre class="peek issue" tabindex="0" aria-label="The issue">${esc(p.text)}</pre>
  <form data-form="issue-go"><input type="hidden" name="id" value="${p.id}"><input type="hidden" name="old">
    <label>Your copy of the repo</label><div class="pick"><input name="folder" required autocomplete="off" spellcheck="false" value="${esc(folder)}" placeholder="~/code/${esc(p.repo.split("/")[1])}">${window.mun ? `<button type="button" class="btn" data-act="pick-folder">Choose…</button>` : ""}</div>
    <label>API key or app</label><select name="keyId">${app.keys.map((k) => `<option value="${k.id}" ${k.id === key.id ? "selected" : ""}>${keyName(k)}</option>`).join("")}</select>
    <div class="hint">${keyLinks()}</div>
    <label>Model</label><input name="model" list="models" required autocomplete="off" value="${esc((from?.keyId === key.id && from.model) || (starters[key.provider] || [])[0] || "")}" placeholder="Loading models…"><datalist id="models"></datalist>
    <label>Test</label>${goalLine(was)}
    <div class="hint">Leave the command empty to skip this. mun runs it each time the agent says it's done, and sends back what failed.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Start Agent</button></div>
  </form>`, { plain: true });
  loadModels(key.id);
  const go = $(".btn.blue", sheet);
  go.disabled = true;
  setTimeout(() => (go.disabled = false), 500);
}

function notesHtml(notes) {
  if (!notes.length) return `<div class="muted">Nothing yet. Notes stay when you clear the chat.</div>`;
  return notes.map((n, i) => `<div class="rule"><div class="what">${esc(n)}</div><button class="link" data-act="forget" data-i="${i + 1}" ${aria(`Remove ${n}`)}>Remove</button></div>`).join("");
}

const goalPart = (id) => (goalOf(id) ? `<h3 aria-level="2">Test</h3>${goalBox(goalOf(id), span)}` : "");

function untilRow(on) {
  const row = document.getElementById("until");
  Object.assign(row, { hidden: !on, disabled: !on, innerHTML: on ? goalLine({ command: app.live.command, tries: goalOf(app.live.id)?.most }, true) : "" });
  $(".until-open", main).setAttribute("aria-expanded", on);
  if (on) $("input", row).focus();
}

function paintGoal(g) {
  const a = agentById(g.agentId);
  if (!a) return;
  if (app.live?.id === a.id) {
    const box = document.getElementById("goal");
    box.hidden = false;
    box.innerHTML = goalPart(a.id);
    document.getElementById("live-pill").innerHTML = pill(doing(a), a.until);
    $(`[data-ctl="${a.id}"]`, main).innerHTML = controls(a);
  }
  paintBusy();
  rerender();
}

function livePage(id) {
  const a = agentById(id);
  if (!a) return `<div class="page"><div class="empty"><h2>That agent is gone</h2></div></div>`;
  return `<div class="page">
    <div class="head sticky"><div><h1><span data-agent="${a.id}" title="Double-click to edit">${esc(a.name)}</span> <span id="live-pill">${pill(doing(a), a.until)}</span>${a.lead ? `<span class="tag">Lead</span>` : ""}${a.full ? `<span class="tag danger">Full access</span>` : ""}</h1><div class="sub mono">${esc(a.model)} · ${esc(names[a.provider] || "")}</div></div>
    <div class="tools"><span class="ctl" data-ctl="${a.id}">${controls(a)}</span><a class="btn" href="#/agent/${a.id}/log">Log</a><a class="btn" href="#/agent/${a.id}/replay">Replay</a><button class="btn" data-act="actions" aria-haspopup="menu">Actions <span class="caret" aria-hidden="true">▾</span></button></div></div>
    <div class="split ${a.screen && app.settings.boxes ? "has-screen" : ""}">
      <div class="feed" id="feed"><div class="ev-note">Loading…</div></div>
      <div class="panel">
        ${a.screen && app.settings.boxes ? `<div class="box"><h3 aria-level="2">Screen<span class="screen-tools"><button class="btn small" data-act="full">Fullscreen</button><span class="screen-ctl">${screenCtl(a)}</span></span></h3><div class="screen ${a.held ? "held" : ""} ${shown(a) ? "on" : ""}" tabindex="0" role="group" ${aria(`${a.name}'s screen`)} data-id="${a.id}"><img alt="" src="/api/agents/${a.id}/screen?token=${token}"><div class="screen-state">${screenState(a)}</div><span class="screen-live">Live</span><div class="screen-bar"><span class="screen-ctl">${screenCtl(a)}</span><button class="btn small" data-act="unfull">Exit Fullscreen</button></div></div><div class="muted" id="screen-note">${screenNote(a)}</div></div>` : ""}
        <div class="box" id="goal" ${goalOf(a.id) ? "" : "hidden"}>${goalPart(a.id)}</div>
        <div class="box"><h3 aria-level="2">Setup<button class="link" data-act="edit-agent" aria-label="Edit setup">Edit</button></h3><div>${a.role ? esc(a.role) : `<span class="muted">No role yet</span>`}</div></div>
        <div class="box"><h3 aria-level="2">Cost<span class="muted">Thinking: ${thinks[a.think] || "Medium"}</span></h3><div id="spend"><span class="muted">Loading…</span></div></div>
        <div class="box"><h3 aria-level="2">Folder${window.mun?.show ? `<button class="link" data-act="show" aria-label="Show folder">Show</button>` : ""}</h3><div class="muted mono path" title="${esc(a.folder)}">${esc(short(a.folder))}</div><div class="files" id="files" style="margin-top:8px"></div></div>
        <div class="box"><h3 aria-level="2">Changes<a class="link" href="#/agent/${a.id}/changes" aria-label="See All changes">See All</a></h3><div id="changes"><span class="muted">Loading…</span></div><mun-notes class="notes-short" data-agent="${a.id}" data-short></mun-notes></div>
        ${a.git ? `<div class="box"><h3 aria-level="2">Git</h3><div id="git"><span class="muted">Loading…</span></div></div>` : ""}
        <div class="box"><h3 aria-level="2">Schedules<button class="link" data-act="add-schedule" aria-label="Add schedule">Add</button></h3><div id="schedules"></div></div>
        <div class="box"><h3 aria-level="2">Triggers<span><button class="link" data-act="add-hook" aria-label="Webhook trigger">Webhook</button> · <button class="link" data-act="add-trigger" aria-label="GitHub trigger">GitHub</button></span></h3><div id="triggers"></div></div>
        <div class="box"><h3 aria-level="2">Memory</h3><div id="notes"></div><form class="note-add" data-form="note"><input name="note" placeholder="Add a note" aria-label="Note" autocomplete="off"><button class="btn small" aria-label="Add note">Add</button></form></div>
        <div class="box"><h3 aria-level="2">Rules<a class="link" href="#/rules" aria-label="See All rules">See All</a></h3><div id="said">${saidHtml(a.id)}</div></div>
        <div class="box" id="guide" hidden></div>
        <div class="box"><h3 aria-level="2">Allowed always</h3>${a.full ? `<div class="muted">Everything. This agent has full access.</div>` : `<div id="rules"></div>`}</div>
        <div id="plug-panels"></div>
      </div>
    </div>
    <div class="composer"><form data-form="say"><div class="tray"></div><fieldset class="until" id="until" disabled hidden></fieldset>${clip}${goalButton}<textarea rows="1" placeholder="Message ${esc(a.name)}" ${aria(`Message ${a.name}`)} aria-autocomplete="list" name="text"></textarea><button class="send" title="Send" aria-label="Send">↑</button></form></div>
  </div>`;
}

const ideas = ["Make a page called todo.html with a todo list I can use", "Find the 5 biggest files in my Downloads folder", "Read news.ycombinator.com and tell me the top 5 stories"];

let missed = null;

async function catchUp(get) {
  const list = (missed = []);
  const data = await get.finally(() => missed === list && (missed = null));
  return [data, list];
}

async function loadLive(id) {
  const [data, late] = await catchUp(api("GET", `/api/agents/${id}`));
  if (app.view !== "agent/" + id) return;
  app.live = { id, events: data.events, files: data.files, rules: data.rules, command: data.command, prev: new Set(data.files), raw: new Map() };
  const feed = document.getElementById("feed");
  feed.innerHTML = data.events.length ? data.events.map((e) => eventHtml(e, data.agent.name)).join("") : `<div id="hint"><div class="ev-note">Send a message below to give ${esc(data.agent.name)} its first task, or start from one of these.</div><div class="ideas">${ideas.map((t) => `<button class="btn" data-act="idea">${esc(t)}</button>`).join("")}</div></div>`;
  document.getElementById("files").innerHTML = filesHtml(data.files);
  showSpend(data.agent, data.spend);
  const rules = document.getElementById("rules");
  if (rules) rules.innerHTML = rulesHtml(data.rules);
  document.getElementById("notes").innerHTML = notesHtml(data.notes);
  showGuide(data.guide);
  document.getElementById("schedules").innerHTML = schedulesHtml(data.schedules);
  document.getElementById("triggers").innerHTML = triggersHtml(data.triggers);
  if (data.agent.git) loadGit(id).then(() => checkPr(id));
  late.forEach(feedLive);
  scrollEnd(true);
  loadChanges(id);
}

function screenCtl(a) {
  return a.held ? `<button class="btn small blue" data-act="screen" data-on="0">Hand Back</button>` : `<button class="btn small" data-act="screen" data-on="1">Take Control</button>`;
}

const shown = (a) => app.box.screens?.[a.id]?.stage === "live";

const reportBtn = `<button class="btn small" data-report>Report a Problem</button>`;
const boxReport = (b) => (b.error.startsWith("You cancelled") ? "" : reportBtn);

function screenState(a) {
  const b = app.box;
  const s = b.screens?.[a.id] || {};
  const wait = (text) => `<div class="meter busy"><span style="width:30%"></span></div><div>${esc(text)}</div>`;
  if (b.status === "error") return `<div class="danger">${esc(b.error)}</div><button class="btn small" data-act="box-setup">Try Again</button>${boxReport(b)}`;
  if (setting(b)) return boxBar(b);
  if (s.stage === "error") return `<div class="danger">${esc(s.error)}</div><a class="btn small" href="#/boxlog">Show Log</a>${reportBtn}`;
  if (s.stage === "starting") return wait(`Starting ${a.name}'s desktop…`);
  if (s.stage === "ready" || s.stage === "connecting") return wait("Connecting to the screen…");
  if (s.stage === "live") return "";
  return `<div>${esc(a.name)}'s screen starts the first time it uses it.</div>`;
}

function paintScreen() {
  for (const el of main.querySelectorAll(".screen[data-id]")) {
    const a = agentById(el.dataset.id);
    if (!a) continue;
    el.classList.toggle("on", shown(a));
    $(".screen-state", el).innerHTML = screenState(a);
  }
}

const screenNote = (a) => (a.held ? `You have control. ${esc(a.name)} waits until you hand it back. Shift+Esc moves the keyboard out.` : `${esc(a.name)}'s own desktop in its box. Not your screen.`);

function showSpend(a, spend) {
  const box = document.getElementById("spend");
  if (!box) return;
  const free = isFree(a);
  const price = (x) => (planned(a.provider, spend.total) ? "Plan" : free ? "Free" : spentText(x));
  const t = spend.total;
  if (!t.input && !t.output) return (box.innerHTML = `<div class="muted">Nothing spent yet.${free ? " This model is free." : ""}</div>`);
  const runs = spend.runs.slice(-5).reverse();
  box.innerHTML = `<div class="spend-total"><b>${price(t)}</b> <span class="muted">${a.cap ? `of ${money(a.cap)} budget` : "in total"}</span></div>
    ${t.priced === false && t.cost ? `<div class="muted">~ is a high guess, for calls mun has no price for.</div>` : ""}
    <div class="muted">${kilo(t.input)} in${t.cached ? `, ${kilo(t.cached)} from cache` : ""} · ${kilo(t.output)} out</div>
    ${t.cheap ? `<div class="saved">${t.saved ? `Saved ${money(t.saved)}` : "Used"} with ${esc(a.cheap || "the cheap model")} on ${t.cheap} step${t.cheap === 1 ? "" : "s"}</div>` : ""}
    <div class="runs">${runs.map((r) => `<div class="run"><span>${r.end ? new Date(r.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "Now"}</span><span class="muted">${r.steps} step${r.steps === 1 ? "" : "s"} · ${kilo(r.input + r.output)}</span><b>${price(r)}</b></div>`).join("")}</div>
    <button class="link" data-act="calls">What each call sends</button>`;
}

// calls
const parts = {
  system: ["System prompt", "The role, notes, memory and rules go with every call."],
  tools: ["Tool list", "Every tool goes with every call. Turn off MCP servers or plugins this agent doesn't need to make it shorter."],
  chat: ["Chat", "The whole chat is sent again on every call. Clear the chat when the task changes."],
  results: ["Tool results", "File reads and command output stay in the chat and go with every later call."],
  shots: ["Screenshots and files", "mun keeps only the last two screenshots in the chat, so this comes from screen steps and attached files."],
  past: ["Old thinking sent back", "Thinking from earlier steps that the model needs to see again."],
  think: ["Thinking", "Lower Thinking in this agent's settings to cut this."],
  reply: ["Reply and tool calls", "What the agent writes and the tools it calls."],
};
const kinds = { step: "Step", router: "Router", summary: "Summary" };

function callBar(p) {
  const all = Object.values(p).reduce((a, b) => a + b, 0) || 1;
  return `<div class="cbar">${Object.keys(parts).filter((k) => p[k]).map((k) => `<span class="c-${k}" style="width:${(p[k] / all) * 100}%" title="${parts[k][0]}"></span>`).join("")}</div>`;
}

async function callsSheet(a) {
  const { calls } = await api("GET", `/api/agents/${a.id}/calls`);
  if (!calls.length) return openSheet(`<h2>What Each Call Sends</h2><p>${esc(a.name)} hasn't called its model yet.</p><div class="actions"><button class="btn" data-act="close">Done</button></div>`);
  const free = isFree(a) || planned(a.provider, a.spent);
  const show = (x) => (free || x === null ? "" : money(x));
  const sum = {};
  const spent = {};
  for (const c of calls) for (const k of Object.keys(parts)) {
    sum[k] = (sum[k] || 0) + (c.parts[k] || 0);
    spent[k] = c.costs?.[k] === null || spent[k] === null ? null : (spent[k] || 0) + (c.costs?.[k] || 0);
  }
  const all = Object.values(sum).reduce((x, y) => x + y, 0) || 1;
  const order = Object.keys(parts).filter((k) => sum[k]).sort((x, y) => sum[y] - sum[x]);
  const top = order[0];
  const rows = order.map((k) => `<div class="crow"><span class="dot c-${k}"></span><span class="grow">${parts[k][0]}</span><span class="muted">${kilo(sum[k])} · ${Math.round((sum[k] / all) * 100)}%</span><b>${show(spent[k])}</b></div>`).join("");
  const list = calls.slice(-50).reverse().map((c) => {
    const t = c.input + c.output;
    const lines = Object.keys(parts).filter((k) => c.parts[k]).map((k) => `<div class="crow"><span class="dot c-${k}"></span><span class="grow">${parts[k][0]}</span><span class="muted">${kilo(c.parts[k])}</span><b>${show(c.costs?.[k] ?? null)}</b></div>`).join("");
    return `<details class="call"><summary><span>${new Date(c.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}</span><span class="grow">${kinds[c.kind] || c.kind} · <span class="mono">${esc(c.model)}</span></span><span class="muted">${kilo(t)}${c.cached ? `, ${kilo(c.cached)} cached` : ""}</span><b>${c.guess && c.cost && !free ? "~" : ""}${show(c.cost)}</b></summary>${callBar(c.parts)}${lines}</details>`;
  }).join("");
  openSheet(`<h2>What Each Call Sends</h2>
    <p>The last ${calls.length} call${calls.length === 1 ? "" : "s"} ${esc(a.name)} made to its model. Each part is an estimate from its size, scaled to the real token count.</p>
    ${callBar(sum)}<div class="list">${rows}</div>
    <div class="hint"><b>${parts[top][0]}</b> is ${Math.round((sum[top] / all) * 100)}% of it. ${parts[top][1]}</div>
    <h3>Each Call</h3><div class="calls">${list}</div>
    <div class="actions"><button class="btn" data-act="close">Done</button></div>`);
}

// changes
const signs = { add: "+", edit: "~", gone: "−" };

function how(f) {
  if (f.before === null) return "add";
  if (f.after === null) return "gone";
  return "edit";
}

function changeHtml(c, full) {
  const files = c.files.map((f, n) => `<button class="cf ${how(f)}" data-act="diff" data-id="${c.id}" data-n="${n}" aria-expanded="${app.diffs.has(`${c.id}/${n}`)}"><span class="sign">${signs[how(f)]}</span><span class="mono">${odd(f.show)}</span>${f.before === "big" ? `<span class="muted"> · over 10 MB, no copy kept</span>` : ""}</button>${app.diffs.get(`${c.id}/${n}`) ?? ""}`).join("");
  const label = c.tool === "race" ? `kept from the race <span class="mono">${odd(c.label)}</span>` : c.tool === "run_command" ? `ran <span class="mono">${odd(c.label)}</span>` : `${c.tool === "edit_file" ? "edited" : c.tool === "write_file" ? (c.files[0].before === null ? "created" : "wrote") : "deleted"} <span class="mono">${odd(c.label)}</span>`;
  const tools = c.undone ? `<span class="tag">Undone</span>` : `<button class="btn small" data-act="undo" data-id="${c.id}" ${aria(`Undo ${c.label}`)}>Undo</button>${full ? `<button class="btn small" data-act="rollback" data-id="${c.id}" ${aria(`Roll Back to Here, ${c.label}`)}>Roll Back to Here</button>` : ""}`;
  return `<div class="change ${c.undone ? "done" : ""}" data-change="${c.id} ${!!c.undone}"><div class="top"><span class="what" title="${esc(c.label)}">${label}</span><span class="muted when">${new Date(c.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span></div>${full ? files : `<div class="muted">${c.files.length} file${c.files.length === 1 ? "" : "s"}</div>`}${c.over ? `<div class="muted">The folder has over 2,000 files, so some may be missing here.</div>` : ""}<div class="tools">${tools}</div></div>`;
}

async function flip(el) {
  const [k, url] = linesAt(el);
  const open = el.getAttribute("aria-expanded") === "true";
  if (open) {
    app.diffs.delete(k);
    el.nextElementSibling.remove();
    lines.drop(k);
  } else {
    const html = lines.linesHtml(k, await api("GET", url));
    app.diffs.set(k, html);
    el.insertAdjacentHTML("afterend", html);
  }
  el.setAttribute("aria-expanded", !open);
}

function linesAt({ dataset: d }) {
  const owner = app.view.split("/")[1];
  if (d.act === "race-diff") return [d.k, `/api/races/${raceNow().id}/diff/${d.lane}/${d.n}`];
  if (d.act === "pr-diff") return [`pr/${app.pr.agent}/${d.file}`, `/api/agents/${app.pr.agent}/pr/${app.pr.id}/${d.n}`];
  if (d.act === "pr-old") return [`${d.kind}/${app.pr.agent}/${d.n}`, `/api/agents/${app.pr.agent}/pr/${app.pr.id}/${d.kind}/${d.n}`];
  if (d.act === "branch-diff") return [`branch/${owner}/${d.file}`, `/api/agents/${owner}/branch/${app.branch.id}/${d.n}`];
  return [`${d.id}/${d.n}`, `/api/agents/${owner}/changes/${d.id}/${d.n}`];
}

// comments
const lineUp = (root, c) => {
  const [kind, ...rest] = c.key.split("/");
  return kind === "change" ? $(`[data-act="diff"][data-id="${rest[0]}"][data-n="${rest[1]}"]`, root) : $(`[data-file="${CSS.escape(rest.join("/"))}"]`, root);
};

async function showLine(root, c) {
  const el = lineUp(root, c);
  if (!el) return toast("That change is gone.");
  if (el.getAttribute("aria-expanded") !== "true") await flip(el);
  const box = el.nextElementSibling;
  box.show ? box.show(c.id, c.at) : box.scrollIntoView({ block: "center" });
}

lines.setup({
  api,
  toast,
  short,
  name: (id) => agentById(id)?.name || here("races").flatMap((r) => r.lanes).find((l) => l.id === id)?.name || "The agent",
  sent: (el) => sheet.contains(el) && closeSheet(),
  go: async (el, c) => {
    const near = el.closest(".lane, .sheet");
    if (near) return showLine(near, { ...c, key: c.was || c.key });
    if (lineUp(main, c)) return showLine(main, c);
    app.goto = c;
    location.hash = `#/agent/${el.agent}/${c.key.startsWith("change/") ? "changes" : "branch"}`;
  },
});

async function arrive() {
  const c = app.goto;
  app.goto = null;
  if (c) await showLine(main, c);
}

async function loadChanges(id) {
  const { changes } = await api("GET", `/api/agents/${id}/changes`);
  const box = document.getElementById("changes");
  if (!box) return;
  const list = changes.slice().reverse();
  if (app.view.endsWith("/changes")) {
    paintChanges(box, list);
    await arrive();
  } else box.innerHTML = list.length ? list.slice(0, 3).map((c) => changeHtml(c)).join("") : `<div class="muted">No file changes yet.</div>`;
}

function paintChanges(box, list) {
  if (!list.length) return void (box.innerHTML = `<div class="muted">No file changes yet.</div>`);
  const want = new Map(list.map((c) => [`${c.id} ${!!c.undone}`, c]));
  for (const el of [...box.children]) if (!want.has(el.dataset.change)) el.remove();
  [...want].forEach(([k, c], i) => {
    if (box.children[i]?.dataset.change !== k) box.insertBefore(Object.assign(document.createElement("template"), { innerHTML: changeHtml(c, true) }).content, box.children[i] || null);
  });
}

function changesPage(id) {
  const a = agentById(id);
  if (!a) return `<div class="page"><div class="empty"><h2>That agent is gone</h2></div></div>`;
  return `<div class="page">
    <div class="head"><div><h1>${esc(a.name)} Changes</h1><div class="sub">File changes ${esc(a.name)} made, newest first</div></div>
    <div class="tools"><a class="btn" href="#/agent/${a.id}">Back</a></div></div>
    <div class="banner plain"><div><b>Undo</b> puts back one change. <b>Roll Back to Here</b> undoes that change and everything after it. ${esc(a.name)} has to be stopped first.
    <ul class="muted"><li><b>Covered:</b> files ${esc(a.name)} writes or deletes, anywhere, and files its commands change inside its folder.</li><li><b>Not covered:</b> what a command changes outside the folder (installs, other folders, settings), messages, web requests, node_modules, .git, files over 10 MB.</li><li>A file that changed again since, by you or another agent, is left alone.</li><li>Undone changes can't be redone. mun keeps the last 200.</li></ul></div></div>
    <mun-notes class="notes full" data-agent="${a.id}" data-tip></mun-notes>
    <div class="changes full" id="changes"><div class="muted">Loading…</div></div>
    <mun-notes class="notes-bar" data-agent="${a.id}" data-bar></mun-notes>
  </div>`;
}

// branch page
function branchPage(id) {
  const a = agentById(id);
  if (!a?.git) return `<div class="page"><div class="empty"><h2>That branch is gone</h2></div></div>`;
  return `<div class="page">
    <div class="head"><div><h1>${esc(a.name)} Branch</h1><div class="sub" id="branch-line">Everything on <span class="mono">${esc(a.git.branch)}</span> that isn't on <span class="mono">${esc(a.git.base)}</span></div></div>
    <div class="tools"><a class="btn" href="#/agent/${a.id}">Back</a></div></div>
    <mun-notes class="notes full" data-agent="${a.id}" data-tip></mun-notes>
    <div class="changes full" id="branch"><div class="muted">Loading…</div></div>
    <mun-notes class="notes-bar" data-agent="${a.id}" data-bar></mun-notes>
  </div>`;
}

const nums = (f) => `<span class="muted nums">${f.plus ? `<span class="plus">+${f.plus}</span>` : ""}${f.minus ? ` <span class="minus">−${f.minus}</span>` : ""}</span>`;

async function loadBranch(id) {
  const box = document.getElementById("branch");
  const p = await api("GET", `/api/agents/${id}/branch`);
  if (!box.isConnected) return;
  const first = !box.querySelector(".cf");
  app.branch = p;
  const html = await Promise.all(p.files.map(async (f, n) => {
    const k = `branch/${id}/${f.path}`;
    const open = first ? n < 10 && f.plus + f.minus < 1000 : app.diffs.has(k);
    app.diffs.delete(k);
    if (open) app.diffs.set(k, lines.linesHtml(k, await api("GET", `/api/agents/${id}/branch/${p.id}/${n}`)));
    return `<button class="cf ${f.how}" data-act="branch-diff" data-n="${n}" data-file="${esc(f.path)}" aria-expanded="${open}"><span class="sign">${signs[f.how]}</span><span class="mono">${odd(f.path)}</span>${nums(f)}</button>${app.diffs.get(k) ?? ""}`;
  }));
  if (!box.isConnected || app.branch !== p) return;
  box.innerHTML = `${html.join("") || `<div class="muted">Nothing new since ${esc(p.base)}.</div>`}${p.loose ? `<div class="muted">${many(p.loose, "changed file")} in the folder ${p.loose === 1 ? "isn't" : "aren't"} committed yet, so ${p.loose === 1 ? "it isn't" : "they aren't"} here.</div>` : ""}`;
  await arrive();
}

function endTop() {
  const feed = $("#feed", main);
  const panel = $(".split > .panel", main);
  let end = main.scrollHeight;
  if (feed && panel && panel.offsetTop >= feed.offsetTop + feed.offsetHeight) end = feed.getBoundingClientRect().bottom - main.getBoundingClientRect().top + main.scrollTop + $(".composer", main).offsetHeight + 16;
  return Math.max(0, Math.min(end, main.scrollHeight) - main.clientHeight);
}

const atEnd = () => Math.abs(endTop() - main.scrollTop) < 240;

function scrollEnd(force) {
  if (force || atEnd()) main.scrollTop = endTop();
}

async function refreshFiles(id) {
  const data = await api("GET", `/api/agents/${id}/files`);
  if (!app.live || app.live.id !== id) return;
  const fresh = new Set(data.files.filter((f) => !app.live.prev.has(f)));
  app.live.files = data.files;
  document.getElementById("files").innerHTML = filesHtml(data.files, fresh);
}

// log page
function logPage(id) {
  const a = agentById(id);
  if (!a) return `<div class="page"><div class="empty"><h2>That agent is gone</h2></div></div>`;
  return `<div class="page">
    <div class="head"><div><h1>${esc(a.name)} Log</h1><div class="sub mono" id="log-file">Everything ${esc(a.name)} did</div></div>
    <div class="tools"><input class="search" type="search" data-search="log" placeholder="Search" aria-label="Search"><a class="btn" href="#/agent/${a.id}">Back</a></div></div>
    <div class="log" id="log"><div class="muted">Loading…</div></div>
  </div>`;
}

// replay
function replayPage(id) {
  const a = agentById(id);
  if (!a) return `<div class="page"><div class="empty"><h2>That agent is gone</h2></div></div>`;
  return `<div class="page">
    <div class="head sticky replay-head"><div><h1>${esc(a.name)} Replay</h1><div class="sub">Step through a run in order, with its thinking and each tool call.</div></div>
    <div class="tools"><select id="run" class="pick" aria-label="Run"></select><button class="btn" data-act="share-run" data-id="${a.id}">Share</button><button class="btn" data-act="gif-run" data-id="${a.id}">GIF</button><a class="btn" href="#/agent/${a.id}">Done</a></div>
    <div class="player" hidden><button class="btn small" data-act="step" data-by="-1">Back</button><button class="btn small blue" data-act="play">Play</button><button class="btn small" data-act="step" data-by="1">Next</button><input type="range" id="step" min="0" value="0" aria-label="Step"><span class="muted" id="step-line"></span></div></div>
    <div class="feed replay" id="replay"><div class="muted">Loading…</div></div>
  </div>`;
}

async function loadReplay(id) {
  const { runs } = await api("GET", `/api/agents/${id}/runs`);
  if (app.view !== `agent/${id}/replay`) return;
  app.replay = { id, runs, run: runs.length - 1, step: 0, timer: null };
  const pick = $("#run", main);
  if (!runs.length) return ($("#replay", main).innerHTML = `<div class="empty"><h2>Nothing to replay yet</h2><div>Runs show up here once the agent has worked.</div></div>`);
  pick.innerHTML = runOptions(runs);
  pick.value = app.replay.run;
  $(".player", main).hidden = false;
  showRun(app.replay.run);
}

function runOptions(runs) {
  return runs.map((r, i) => {
    const first = r.events.find((e) => e.type === "msg") || r.events[0];
    const what = first.type === "msg" ? `${first.from === "user" ? "You" : nick(first.from)}: ${first.text}` : first.text || first.type;
    return `<option value="${i}">${esc(new Date(r.start).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))} · ${esc(String(what).slice(0, 60))}</option>`;
  }).reverse().join("");
}

// share
async function shareSheet(id, run, debate = false) {
  const { runs } = debate ? { runs: [] } : await api("GET", `/api/agents/${id}/runs`);
  if (!debate && !runs.length) return toast("Nothing to share yet");
  app.share = { id, n: 0, debate };
  openSheet(`<h2>${debate ? "Share the Debate" : "Share a Run"}</h2><p>One HTML file anyone can open. Keys and paths outside the folder are taken out.</p>
  <form data-form="share">
    ${debate ? "" : `<label>Run</label><select name="run">${runOptions(runs)}<option value="all">All recent runs</option></select>`}
    <label class="check"><input type="checkbox" name="thinking" checked>Thinking</label>
    <label class="check"><input type="checkbox" name="output" checked>Tool output</label>
    <label>Preview</label><iframe class="share-view" sandbox title="Preview"></iframe>
    <div class="hint share-hid"></div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue" disabled>Save</button></div>
  </form>`);
  if (!debate) $('select[name="run"]', sheet).value = String(run ?? runs.length - 1);
  sharePreview();
}

async function sharePreview() {
  const form = $('form[data-form="share"]', sheet);
  if (!form) return;
  const n = ++app.share.n;
  const save = $("button.blue", form);
  save.disabled = true;
  const run = form.elements.run?.value;
  const opts = { thinking: form.elements.thinking.checked, output: form.elements.output.checked };
  const out = app.share.debate ? await api("POST", `/api/debates/${app.share.id}/share`, opts) : await api("POST", `/api/agents/${app.share.id}/share`, { run: run === "all" ? "all" : Number(run), ...opts });
  if (n !== app.share.n || !form.isConnected) return;
  app.share.out = out;
  $(".share-view", form).srcdoc = out.html;
  const { keys, paths } = out.hidden;
  const parts = [keys && `${keys} ${keys === 1 ? "key" : "keys"}`, paths && `${paths} ${paths === 1 ? "path" : "paths"}`].filter(Boolean);
  $(".share-hid", form).textContent = parts.length ? `Taken out: ${parts.join(", ")}` : "";
  save.disabled = false;
}

// gif
async function gifSheet(id, run) {
  const { runs } = await api("GET", `/api/agents/${id}/runs`);
  if (!runs.length) return toast("Nothing to share yet");
  app.gif = { id, n: 0 };
  openSheet(`<h2>Save as GIF</h2>
  <form data-form="gif">
    <label>Run</label><select name="run">${runOptions(runs)}</select>
    <label>Size</label><select name="size"><option value="tall">720 × 900</option><option value="square">720 × 720</option><option value="wide">960 × 540</option></select>
    <label class="check"><input type="checkbox" name="thinking" checked>Thinking</label>
    <label class="check"><input type="checkbox" name="output">Tool output</label>
    <label>Preview</label><div class="gif-view"><img alt="" hidden><span class="muted"></span></div>
    <div class="hint gif-hid"></div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue" disabled>Save</button></div>
  </form>`);
  $('select[name="run"]', sheet).value = String(run ?? runs.length - 1);
  gifPreview().catch((e) => showErr(e.message));
}

async function gifPreview() {
  const form = $('form[data-form="gif"]', sheet);
  if (!form) return;
  const n = ++app.gif.n;
  const stale = () => n !== app.gif.n || !form.isConnected;
  const save = $("button.blue", form);
  const img = $(".gif-view img", form);
  const line = $(".gif-view span", form);
  save.disabled = true;
  img.hidden = true;
  line.textContent = "Making…";
  $(".gif-hid", form).textContent = "";
  const out = await api("POST", `/api/agents/${app.gif.id}/reel`, { run: Number(form.elements.run.value), thinking: form.elements.thinking.checked, output: form.elements.output.checked });
  if (stale()) return;
  const blob = await makeGif(out, { size: form.elements.size.value, stop: stale }, (p) => !stale() && (line.textContent = `Making… ${Math.round(p * 100)}%`));
  if (!blob || stale()) return;
  if (app.gif.url) URL.revokeObjectURL(app.gif.url);
  app.gif.url = URL.createObjectURL(blob);
  app.gif.out = out;
  img.src = app.gif.url;
  img.hidden = false;
  line.textContent = "";
  const { keys, paths } = out.hidden;
  const parts = [keys && `${keys} ${keys === 1 ? "key" : "keys"}`, paths && `${paths} ${paths === 1 ? "path" : "paths"}`].filter(Boolean);
  const mb = `${(blob.size / 1048576).toFixed(1)} MB`;
  $(".gif-hid", form).textContent = parts.length ? `${mb} · Taken out: ${parts.join(", ")}` : mb;
  save.disabled = false;
}

function showRun(i) {
  stopPlay();
  const p = app.replay;
  p.run = i;
  p.step = 0;
  $("#step", main).max = p.runs[i].events.length - 1;
  showStep(0);
}

function showStep(n) {
  const p = app.replay;
  const run = p.runs[p.run];
  p.step = Math.max(0, Math.min(run.events.length - 1, n));
  const me = agentById(p.id)?.name || "";
  const box = $("#replay", main);
  box.innerHTML = run.events.slice(0, p.step + 1).map((e) => eventHtml(e, me)).join("");
  box.querySelectorAll(".edit, .retry").forEach((b) => b.remove());
  const now = box.lastElementChild;
  now?.classList.add("now");
  if (now?.tagName === "DETAILS") now.open = true;
  now?.scrollIntoView({ block: "nearest" });
  $("#step", main).value = p.step;
  const at = run.events[p.step].at - run.start;
  $("#step-line", main).textContent = `Step ${p.step + 1} of ${run.events.length} · ${Math.floor(at / 60000)}:${String(Math.floor(at / 1000) % 60).padStart(2, "0")}`;
  $("#step", main).setAttribute("aria-valuetext", $("#step-line", main).textContent);
  if (p.step === run.events.length - 1) stopPlay();
}

function stopPlay() {
  clearInterval(app.replay?.timer);
  if (app.replay) app.replay.timer = null;
  const b = $('[data-act="play"]', main);
  if (b) b.textContent = "Play";
}

const asks = { path: "path", web: "site", command: "command", open: "open links" };

function logHtml(e) {
  const t = new Date(e.at);
  const when = `${t.toLocaleDateString()} ${t.toLocaleTimeString()}`;
  let kind = e.kind;
  let what = e.text || "";
  let r = "";
  if (e.kind === "tool") [kind, what, r] = [verb(e.tool), e.target, e.status];
  if (e.kind === "ask") [kind, what, r] = [`asked: ${asks[e.what] || e.what}`, e.target, e.answer];
  if (e.kind === "msg") kind = e.dir === "out" ? `to ${nick(e.to)}` : `from ${nick(e.from)}`;
  if (e.kind === "skip") kind = "stayed quiet";
  if (e.kind === "join") kind = "stepped in";
  if (e.kind === "file") kind = "attachment";
  const row = `<span class="when">${esc(when)}</span><span class="kind">${esc(kind)}</span><span class="what ${e.kind === "tool" || e.kind === "ask" ? "mono" : ""}">${esc(what)}</span><span class="r">${esc(r)}</span>`;
  const more = [e.reason && `Reason: ${e.reason}`, e.why && `Denied because: ${e.why}`].filter(Boolean).join("\n") || e.output;
  return more ? `<details class="logrow k-${e.kind} ${esc(e.status || "")}"><summary>${row}</summary><pre>${esc(more)}</pre></details>` : `<div class="logrow k-${e.kind}">${row}</div>`;
}

async function loadLog(id) {
  const data = await api("GET", `/api/agents/${id}/log`);
  if (app.view !== `agent/${id}/log`) return;
  document.getElementById("log-file").textContent = data.file;
  app.logs = data.log;
  showLog();
}

function trim(list, box) {
  if (list.length > LOGS) list.shift();
  while (box.children.length > LOGS) box.lastChild.remove();
}

const found = (x, q) => !q || JSON.stringify(x).toLowerCase().includes(q);

function showLog() {
  const q = app.find;
  const list = app.logs.filter((e) => found(e, q));
  document.getElementById("log").innerHTML = list.length ? list.map(logHtml).reverse().join("") : `<div class="muted">${q ? "Nothing matches." : "Nothing yet."}</div>`;
}

function showChat() {
  const q = app.find;
  const list = here("chat").filter((m) => found([m.from, m.to, m.text, (m.files || []).map((f) => f.name)], q));
  document.getElementById("room").innerHTML = list.length ? chatRows(list) : q ? `<div class="empty"><h2>Nothing matches</h2></div>` : `<div class="empty"><h2>No messages yet</h2><div>Post to everyone or to one agent.</div></div>`;
}

// chat page
function chatPage() {
  const chat = here("chat");
  const head = here("agents").find((a) => a.lead);
  app.seen[app.project] = chat.length;
  return `<div class="page">
    <div class="head"><div><h1>Chat</h1><div class="sub">${head ? `The router picks who answers messages to everyone. ${esc(head.name)}, the lead, answers when it's unclear whose part it is.` : "Every message between agents, and yours."}</div></div>
    <div class="tools"><input class="search" type="search" data-search="chat" placeholder="Search" aria-label="Search"></div></div>
    <div id="demo"></div>
    <div class="room" id="room">${chat.length ? chatRows(chat) : `<div class="empty"><h2>No messages yet</h2><div>Post to everyone or to one agent.</div></div>`}</div>
    <div class="busy" id="busy" hidden></div>
    <div class="composer"><form data-form="post"><div class="tray"></div><label class="to"><span>Everyone</span><svg viewBox="0 0 10 6"><path d="M1 1l4 4 4-4"/></svg><select name="to" aria-label="To"><option value="everyone">Everyone</option>${here("agents").length > 1 ? `<option value="all">Each agent</option>` : ""}${here("agents").map((a) => `<option value="${esc(a.name)}">${esc(a.name)}</option>`).join("")}</select></label>${clip}<textarea rows="1" placeholder="Message" aria-label="Message" aria-autocomplete="list" name="text"></textarea><button class="send" title="Send" aria-label="Send">↑</button></form></div>
  </div>`;
}

const offersHere = () => (app.find ? [] : app.offers.filter((o) => here("agents").some((a) => a.id === o.agentId)));

// who is working, under the last message
function busyHtml() {
  const list = here("agents").filter((a) => !a.race);
  const names = (on) => list.filter((a) => doing(a) === on || (on === "working" && doing(a) === "testing")).map((a) => `<a href="#/agent/${a.id}">${esc(a.name)}</a>`);
  const and = (all) => (all.length > 2 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all.join(" and "));
  const is = (all) => `${and(all)} ${all.length === 1 ? "is" : "are"}`;
  const [work, wait] = [names("working"), names("waiting")];
  if (wait.length) return `<span class="dot waiting"></span><span>${is(wait)} waiting for your OK.</span>`;
  if (work.length) return `<span class="dot working"></span><span>${is(work)} working. Click ${work.length === 1 ? "the name" : "a name"} to watch.</span>`;
  if (app.routing.size) return `<span class="dot working"></span><span>Picking who answers…</span>`;
  return "";
}

function paintBusy() {
  const box = document.getElementById("busy");
  if (!box) return;
  const html = busyHtml();
  if (box.innerHTML === html) return;
  const stick = atEnd();
  box.innerHTML = html;
  box.hidden = !html;
  scrollEnd(stick);
}

function chatRows(list) {
  const asks = new Set(list.filter((m) => m.all).map((m) => m.id));
  const rows = list.filter((m) => !asks.has(m.re));
  const from = Math.max(0, rows.length - app.rows);
  return `${from ? `<button class="btn small older" data-act="older">Show older messages</button>` : ""}${[...rows.slice(from).map((m) => [m.at, chatHtml(m, list)]), ...offersHere().filter((o) => !from || o.at > rows[from].at).map((o) => [o.at, offerHtml(o)])].sort((a, b) => a[0] - b[0]).map((x) => x[1]).join("")}`;
}

function showOlder() {
  const below = main.scrollHeight - main.scrollTop;
  app.rows += PAGE;
  showChat();
  main.scrollTop = main.scrollHeight - below;
  ($(".older", main) || $(".search", main)).focus({ preventScroll: true });
}

function chatHtml(m, list = here("chat")) {
  if (m.from === "mun") return `<div class="msg sys ${m.passed ? "pass" : m.quiet ? "quiet" : ""}"><div class="who"><b>mun</b> · ${ago(m.at)}</div><div class="bubble">${esc(m.text)}</div></div>`;
  const mine = m.from === "user";
  return `<div class="msg ${mine ? "mine" : ""}"><div class="who"><b class="${tint(m.from)}">${esc(nick(m.from))}</b> to ${m.all ? "each agent" : esc(nick(m.to))} · ${ago(m.at)}</div>${m.marks ? lines.marksHtml(m.marks) : m.text ? bubble(m.text, m.id) : ""}${filesOf(m.files)}${m.test ? goalNote(m.test.command) : ""}</div>${m.all ? cmpHtml(m, list) : ""}`;
}

function cmpHtml(m, list = here("chat")) {
  const got = list.filter((x) => x.re === m.id);
  const cols = (m.ask || []).map((name) => {
    const a = here("agents").find((x) => x.name === name);
    const mine = got.filter((x) => x.from === name);
    const body = mine.length ? mine.map((x) => `${x.text ? bubble(x.text, x.id) : ""}${filesOf(x.files)}`).join("") : `<div class="muted">${a?.status === "working" ? "Working…" : "No answer yet"}</div>`;
    return `<section class="col" data-col="${esc(name)}"><div class="who"><b class="${tint(name)}">${esc(name)}</b>${a ? ` · ${esc(a.model)}` : ""}</div>${body}</section>`;
  });
  return `<div class="cmp" data-cmp="${m.id}">${cols.join("")}</div>`;
}

function paintCmp() {
  if (app.view !== "chat") return;
  for (const el of document.querySelectorAll("#room .cmp")) {
    if (!el.querySelector(":scope > .col > .muted")) continue;
    const m = app.chat.find((x) => x.id === el.dataset.cmp);
    if (m) el.outerHTML = cmpHtml(m);
  }
}

// debate
const steps = ["thinking", "text", "tool"];
const debateNow = () => here("debates").at(-1);
const sideName = (d, i) => agentById(d.sides[i].id)?.name || d.sides[i].name;

function debateForm() {
  const list = here("agents");
  if (list.length < 2) return `<div class="empty"><h2>Add two agents first</h2><div>A debate needs two agents in this project.</div><a class="btn blue" href="#/agents">Agents</a></div>`;
  const opts = (pick) => list.map((a, i) => `<option value="${a.id}" ${i === pick ? "selected" : ""}>${esc(a.name)}</option>`).join("");
  return `<form class="debate-new" data-form="debate">
    <label>Question</label><textarea name="question" rows="2" placeholder="Should we rewrite the app in Rust?" required></textarea>
    <div class="pair">
      <div><label>First side</label><select name="a">${opts(0)}</select><input name="sideA" aria-label="First side argues" value="For" maxlength="200"></div>
      <div><label>Second side</label><select name="b">${opts(1)}</select><input name="sideB" aria-label="Second side argues" value="Against" maxlength="200"></div>
    </div>
    <label>Rounds</label><select name="rounds">${[1, 2, 3, 4, 5].map((n) => `<option ${n === 3 ? "selected" : ""}>${n}</option>`).join("")}</select>
    <div class="actions"><button class="btn blue">Start</button></div>
  </form>`;
}

function debateTalk(d) {
  const rows = d.entries.map((e) => {
    if (e.kind === "user") return `<div class="msg mine"><div class="who">You · ${ago(e.at)}</div>${bubble(e.text, `${d.id}:${e.at}`)}</div>`;
    const i = d.sides.findIndex((s) => s.id === e.agentId);
    return `<div class="msg side-${i}"><div class="who"><b class="${tint(e.by)}">${esc(e.by)}</b> · Round ${e.round}</div>${bubble(e.text, `${d.id}:${e.at}`)}</div>`;
  });
  if (d.status === "running") rows.push(`<div class="ev-note">${esc(sideName(d, d.turn % 2))} is up. Round ${Math.floor(d.turn / 2) + 1} of ${d.rounds}.</div>`);
  else rows.push(`<div class="ev-note">${d.status === "done" ? "Debate over." : esc(d.why || "Stopped.")}</div>`);
  return rows.join("");
}

function debateSide(d, i) {
  const me = d.sides[i].id;
  const name = sideName(d, i);
  const past = d.entries.filter((e) => e.kind === "turn" && e.agentId === me).map((e) => `<div class="round">Round ${e.round}</div>${e.steps.map((x, k) => eventHtml({ ...x, n: `${e.at}-${k}` }, name)).join("")}`).join("");
  const now = d.status === "running" && d.turn % 2 === i ? `<div class="round">Round ${Math.floor(d.turn / 2) + 1}</div><div class="live-steps" id="live-${i}">${(app.dlive?.[me] || []).map((e) => eventHtml(e, name)).join("")}</div>` : "";
  return past + now || `<div class="muted">Nothing yet.</div>`;
}

function debatePage() {
  const d = debateNow();
  if (!d || app.newDebate) return `<div class="page">
    <div class="head"><div><h1>Debate</h1><div class="sub">Two agents argue a question in turns. You watch both sides think.</div></div>${d ? `<div class="tools"><button class="btn" data-act="debate-back">Back</button></div>` : ""}</div>
    ${debateForm()}
  </div>`;
  const run = d.status === "running";
  return `<div class="page wide">
    <div class="head sticky"><div><h1 class="question">${esc(d.question)}</h1><div class="sub">${d.sides.map((s, i) => `<b class="${tint(sideName(d, i))}">${esc(sideName(d, i))}</b> ${esc(s.side)}`).join(" vs ")} · ${d.rounds} ${d.rounds === 1 ? "round" : "rounds"}</div></div>
    <div class="tools">${run ? `<button class="btn" data-act="debate-stop" data-id="${d.id}">Stop</button>` : `<button class="btn" data-act="debate-share" data-id="${d.id}">Share</button><button class="btn blue" data-act="debate-new">New Debate</button>`}</div></div>
    <div class="arena">
      <section class="think-col"><h3 aria-level="2">${esc(sideName(d, 0))}</h3><div id="side-0">${debateSide(d, 0)}</div></section>
      <section class="talk" id="talk">${debateTalk(d)}</section>
      <section class="think-col"><h3 aria-level="2">${esc(sideName(d, 1))}</h3><div id="side-1">${debateSide(d, 1)}</div></section>
    </div>
    ${run ? `<div class="composer"><form data-form="debate-say"><textarea rows="1" placeholder="Add to the debate" aria-label="Add to the debate" name="text"></textarea><button class="send" title="Send" aria-label="Send">↑</button></form></div>` : ""}
  </div>`;
}

async function loadDebate() {
  const d = debateNow();
  if (!d || d.status !== "running" || app.newDebate) return;
  const id = d.sides[d.turn % 2].id;
  const { events } = await api("GET", `/api/agents/${id}`);
  if (app.view !== "debate" || debateNow() !== d) return;
  app.dlive = { [id]: events.filter((e) => e.n > d.from && steps.includes(e.type) && e.name !== "send_message") };
  paintDebate();
}

function paintDebate() {
  const d = debateNow();
  if (app.view !== "debate" || !d || app.newDebate || !$("#talk", main)) return render();
  const keep = [...main.querySelectorAll(".think-col details[open]")].map((x) => x.dataset.n);
  $("#talk", main).innerHTML = debateTalk(d);
  for (const i of [0, 1]) {
    const box = $(`#side-${i}`, main);
    box.innerHTML = debateSide(d, i);
    box.querySelectorAll("details").forEach((x) => (x.open = keep.includes(x.dataset.n) || (x.classList.contains("live") && x.closest(".live-steps"))));
  }
  scrollEnd();
}

function debateLive(p) {
  const d = debateNow();
  if (!d || d.status !== "running") return;
  const id = p.event?.agentId || p.agentId;
  const i = d.sides.findIndex((s) => s.id === id);
  if (i < 0 || i !== d.turn % 2) return;
  const list = ((app.dlive ||= {})[id] ||= []);
  if (p.op === "event") {
    const e = p.event;
    if (e.n <= d.from || !steps.includes(e.type) || e.name === "send_message") return;
    const at = list.findIndex((x) => x.n === e.n);
    if (at < 0) list.push({ ...e });
    else list[at] = { ...e };
  } else {
    const e = list.find((x) => x.n === p.n);
    if (!e) return;
    e.text += p.text;
    return drawSoon(`debate ${id} ${p.n}`, () => list === app.dlive?.[id] && debateDraw(d, i, e, true));
  }
  debateDraw(d, i, list.find((x) => x.n === p.event.n), false);
}

function debateDraw(d, i, e, more) {
  const box = $(`#live-${i}`, main);
  if (!box) return;
  const stick = atEnd();
  const old = box.querySelector(`[data-n="${e.n}"]`);
  if (more && old) {
    (old.querySelector(".body") || old).innerHTML = md(e.text);
  } else {
    const open = old ? old.open : true;
    const html = eventHtml(e, sideName(d, i));
    if (old) {
      old.insertAdjacentHTML("afterend", html);
      old.remove();
    } else box.insertAdjacentHTML("beforeend", html);
    const now = box.querySelector(`[data-n="${e.n}"]`);
    if (now.tagName === "DETAILS") now.open = open;
  }
  const col = box.closest(".think-col");
  col.scrollTop = col.scrollHeight;
  if (getComputedStyle(col).position === "static") scrollEnd(stick);
}

// race
const raceNow = () => here("races").at(-1);
const testing = (l) => ["ask", "line", "running"].includes(l.test?.state);
const raceOn = (r) => r.status === "open" && r.lanes.some((l) => ["ready", "running"].includes(l.state) || testing(l));
const raceWaits = () => here("races").some((r) => r.status === "open" && !raceOn(r));
const testWords = { ask: "Waiting for your OK", line: "Getting ready", running: "Running", pass: "Passed", fail: "Failed", late: "Took too long", stopped: "Stopped", denied: "Not allowed", error: "Didn't run" };
const laneWords = { ready: "Starting", done: "Done", stopped: "Stopped", cut: "Stopped", error: "Error", budget: "Over budget" };
const many = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`;

function raceForm() {
  const list = here("agents");
  if (list.length < 2) return `<div class="empty"><h2>Add two agents first</h2><div>A race needs at least two agents in this project.</div><a class="btn blue" href="#/agents">Agents</a></div>`;
  const spots = [...new Set(list.map((a) => a.folder))];
  return `<form class="debate-new" data-form="race">
    <label>Job</label><textarea name="job" rows="3" placeholder="Fix the date bug in report.py" required></textarea>
    <label>Agents</label><div class="checks racers">${list.map((a, i) => `<label class="check"><input type="checkbox" name="ids" value="${a.id}" ${i < 2 ? "checked" : ""}><span>${esc(a.name)} <span class="muted mono">${esc(a.model)}</span>${a.full ? ` <span class="tag danger">Full access</span>` : ""}</span></label>`).join("")}</div>
    <div class="hint">Each one does the whole job, so three agents use about three times the tokens. Local models take turns.</div>
    <label>Folder</label><select name="spot">${spots.map((f) => `<option value="${esc(f)}">${esc(list.filter((a) => a.folder === f).map((a) => a.name).join(", "))} · ${esc(short(f))}</option>`).join("")}<option value="">Another folder…</option></select>
    <div class="pick" hidden><input name="folder" autocomplete="off" spellcheck="false" aria-label="Folder path" placeholder="~/code/myapp">${window.mun ? `<button type="button" class="btn" data-act="pick-folder">Choose…</button>` : ""}</div>
    <div class="hint">Every agent gets its own copy. Your folder stays as it is until you keep one.</div>
    ${list.some((a) => a.full) ? `<div class="hint danger">An agent with full access can still change your real folder with a command.</div>` : ""}
    <label>Test command</label><input name="test" class="mono" autocomplete="off" spellcheck="false" placeholder="Optional, like npm test">
    <div class="hint">When an agent is done, mun runs this on its copy and shows if it passed.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button class="btn blue">Start Race</button></div>
  </form>`;
}

function lanePill(l) {
  const now = l.state === "running" && l.now;
  if (now) return now.line && now.status === "working" ? `<span class="pill"><span class="dot"></span>Waiting its turn</span>` : pill(now.status, now.until);
  return `<span class="pill ${["error", "budget"].includes(l.state) ? l.state : ""}">${laneWords[l.state] || ""}</span>`;
}

function laneNums(l) {
  const s = l.spent;
  const price = isFree(l) ? "Free" : planned(l.provider, s) ? "In your plan" : s ? spentText(s) : "$0";
  const time = l.since ? `<b data-since="${l.since - l.ms}">${span(l.ms + Date.now() - l.since)}</b>` : `<b>${span(l.ms)}</b>`;
  return `<span title="Time spent working">${time}</span><span><b>${price}</b></span><span>${kilo(s ? s.input + s.output : 0)} tokens</span>`;
}

function laneTest(r, l, i) {
  const t = l.test;
  const open = r.status === "open";
  if (!r.test || !open && !t || ["ready", "running"].includes(l.state)) return "";
  const id = `test/${r.id}/${i}`;
  const time = t?.state === "running" ? ` <span data-since="${t.since}">${span(Date.now() - t.since)}</span>` : ["pass", "fail", "late"].includes(t?.state) ? ` · ${span(t.ms)}` : "";
  const row = `<span class="k">Test</span><span class="what mono" title="${esc(r.test)}">${esc(r.test)}</span><span class="r">${testWords[t?.state] || "Not run yet"}${time}</span>`;
  const out = open && t?.how ? `<details class="ev-tool ${t.state}" ${app.diffs.has(id) ? "open" : ""}><summary data-act="race-out" data-lane="${i}" data-k="${id}">${row}</summary>${app.diffs.get(id) ?? ""}</details>` : `<div class="ev-tool ${t?.state || ""}"><div class="row">${row}</div></div>`;
  const [bent, more] = [(f) => f.how !== "add", (f) => f.how === "add"].map((fits) => (t && l.packs?.filter(fits)) || []);
  const list = (all) => `<span class="mono">${all.slice(0, 5).map((f) => odd(f.path)).join(", ")}</span>${all.length > 5 ? ` and ${all.length - 5} more` : ""}`;
  return `${out}${t?.why ? `<div class="muted">${esc(t.why)}</div>` : ""}${bent.length ? `<div class="warn">It changed installed packages: ${list(bent)}. The test uses them, but Keep This One leaves them out.</div>` : ""}${more.length ? `<div class="muted">It added packages: ${list(more)}. Keep This One leaves them out.</div>` : ""}`;
}

function laneFiles(r, l, i) {
  const n = l.count || 0;
  const can = r.status === "open" || (r.status === "kept" && r.winner === i);
  const row = (f, k) => {
    const id = `race/${r.id}/${i}/${f.path}`;
    const num = f.plus === undefined ? "" : `<span class="muted nums">${f.plus ? `<span class="plus">+${f.plus}</span>` : ""}${f.minus ? ` <span class="minus">−${f.minus}</span>` : ""}</span>`;
    const body = `<span class="sign">${signs[f.how]}</span><span class="mono">${odd(f.path)}</span>${num}`;
    return can ? `<button class="cf ${f.how}" data-act="race-diff" data-lane="${i}" data-n="${k}" data-k="${esc(id)}" data-file="${esc(f.path)}" aria-expanded="${app.diffs.has(id)}">${body}</button>${app.diffs.get(id) ?? ""}` : `<div class="cf ${f.how}">${body}</div>`;
  };
  const all = app.files.get(`${r.id}/${i}/${r.status}/${l.sum}`) || l.files;
  const out = [];
  if (l.left?.some((x) => x.why !== "ignored")) out.push(`Left out: ${l.left.filter((x) => x.why !== "ignored").map((x) => `${odd(x.path)} (${x.why === "link" ? "a link" : "a file that became a folder, or the other way"})`).join(", ")}`);
  if (l.ignored) out.push(`Left out: ${many(l.ignored, "new file")} that git ignores`);
  return `<h4 aria-level="3">${n ? many(n, "file") + " changed" : "No files changed"}</h4>${all.map(row).join("")}${n > all.length ? can ? `<button class="link" data-act="race-files" data-lane="${i}">Show All ${n}</button>` : `<div class="muted">and ${n - all.length} more</div>` : ""}${out.map((t) => `<div class="muted">${t}</div>`).join("")}`;
}

function laneEnd(r, l, i) {
  const busy = ["ready", "running"].includes(l.state);
  const again = r.status === "open" && !busy && l.state !== "done";
  const check = r.status !== "open" || busy || !r.test ? "" : testing(l) ? `<button class="btn small" data-act="race-untest" data-lane="${i}" ${aria(`Stop ${l.name}'s test`)}>Stop Test</button>` : `<button class="btn small" data-act="race-test" data-lane="${i}" ${aria(`${l.test?.how ? "Test Again" : "Run Test"} on ${l.name}'s copy`)}>${l.test?.how ? "Test Again" : "Run Test"}</button>`;
  const can = r.status === "open" ? l.id : r.status === "kept" && r.winner === i && r.change && agentById(l.as) ? l.as : "";
  const keep = r.status === "open" && !busy && (l.state === "done" || l.answer || l.count);
  return `${l.why ? `<div class="muted">${esc(l.why)}</div>` : ""}
    ${l.answer ? bubble(l.answer, `${r.id}:${i}`) + filesOf(l.sent) : busy || l.why ? "" : `<div class="muted">No answer.</div>`}
    <div class="lane-files">${laneFiles(r, l, i)}</div>
    ${can ? `<mun-notes class="notes" data-agent="${can}"></mun-notes>` : ""}
    <div class="ctl">${l.state === "running" ? `<button class="btn small" data-act="stop" data-id="${l.id}" ${aria(`Stop ${l.name}`)}>Stop</button>` : ""}${keep ? `<button class="btn blue small" data-act="race-keep" data-lane="${i}" ${aria(`Keep ${l.name}'s copy`)}>Keep This One</button>` : ""}${check}${again ? `<button class="btn small" data-act="race-retry" data-lane="${i}" ${aria(`Try Again with ${l.name}`)}>Try Again</button>` : ""}</div>`;
}

function raceSum(r) {
  const list = r.lanes.map((l) => l.spent).filter(Boolean);
  const cost = { cost: list.reduce((n, s) => n + s.cost, 0), priced: list.every((s) => s.priced !== false || !s.cost) };
  const n = list.reduce((n, s) => n + s.input + s.output, 0);
  return n ? ` · ${kilo(n)} tokens in all${cost.cost ? `, ${spentText(cost)}` : ""}` : "";
}

const laneSteps = (l, i) => (app.rlive?.lanes[i] || []).map((e) => eventHtml(e, l.name)).join("");

function laneHtml(r, l, i) {
  return `<section class="lane ${r.winner === i ? "won" : ""} ${["ready", "running"].includes(l.state) ? "on" : ""}" data-lane="${i}">
    <div class="top"><h3 aria-level="2"><b class="${tint(l.name)}">${esc(l.name)}</b> <span class="muted mono">${esc(l.model)}</span>${l.full ? ` <span class="tag danger">Full access</span>` : ""}</h3><span class="lane-pill">${r.winner === i ? `<span class="tag">Kept</span>` : lanePill(l)}</span></div>
    <div class="lane-nums">${laneNums(l)}</div>
    <div class="lane-test">${laneTest(r, l, i)}</div>
    ${r.status === "open" ? `<div class="lane-feed" tabindex="0" role="group" ${aria(`${l.name}'s steps`)}>${laneSteps(l, i)}</div>` : ""}
    <div class="lane-end">${laneEnd(r, l, i)}</div>
  </section>`;
}

function raceLine(r) {
  const where = `<span class="mono">${esc(short(r.folder))}</span>`;
  if (r.status === "copying") return `Copying ${where} for ${r.lanes.length} agents…`;
  if (r.status === "dropped") return r.why ? esc(r.why) : `You kept none of them. ${where} didn't change.`;
  if (r.status === "kept") {
    const l = r.lanes[r.winner];
    return r.undone ? `Undone. ${where} is back to how it was.` : r.change ? `Kept ${esc(l.name)}'s copy. ${many(l.count, "file")} changed in ${where}.` : `Kept ${esc(l.name)}'s answer. ${where} didn't change.`;
  }
  return raceOn(r) ? `${where} stays as it is until you keep one.` : `Pick the one to keep. ${where} hasn't changed yet.`;
}

function raceTools(r) {
  if (r.status === "keeping") return "";
  if (r.status === "copying") return `<button class="btn" data-act="race-stop">Stop</button>`;
  if (r.status === "open") return raceOn(r) ? `<button class="btn" data-act="race-stop">Stop All</button>` : `<button class="btn" data-act="race-drop">Keep None</button>`;
  return `${r.change && !r.undone ? `<button class="btn" data-act="race-undo">Undo</button>` : ""}<button class="btn blue" data-act="race-new">New Race</button>`;
}

function racePage() {
  const r = raceNow();
  if (!r || app.newRace) return `<div class="page">
    <div class="head"><div><h1>Race</h1><div class="sub">A few agents do the same job, each in its own copy of a folder. You keep the best one.</div></div>${r ? `<div class="tools"><button class="btn" data-act="race-back">Back</button></div>` : ""}</div>
    ${raceForm()}
  </div>`;
  return `<div class="page wide">
    <div class="head sticky"><div><h1 class="question">${esc(r.job.split("\n")[0].slice(0, 200))}</h1><div class="sub"><span id="race-line">${raceLine(r)}</span><span id="race-sum">${raceSum(r)}</span></div></div>
    <div class="tools" id="race-tools">${raceTools(r)}</div></div>
    ${r.status === "copying" ? `<div class="meter busy"><span style="width:30%"></span></div>` : `<div class="lanes">${r.lanes.map((l, i) => laneHtml(r, l, i)).join("")}</div>`}
  </div>`;
}

async function loadRace() {
  const r = raceNow();
  if (!r || r.status !== "open" || app.newRace) return;
  const [{ lanes }, late] = await catchUp(api("GET", `/api/races/${r.id}/events`));
  if (app.view !== "race" || raceNow()?.id !== r.id) return;
  app.rlive = { id: r.id, lanes: lanes.map((l) => l.filter((e) => steps.includes(e.type) && e.name !== "send_message")) };
  for (const [i, l] of raceNow().lanes.entries()) {
    const box = $(`.lane[data-lane="${i}"] .lane-feed`, main);
    if (!box) return;
    box.innerHTML = laneSteps(l, i);
    $(".ev-think.live", box)?.setAttribute("open", "");
    box.scrollTop = box.scrollHeight;
  }
  late.forEach(raceLive);
}

function paintRace(old) {
  const r = raceNow();
  if (app.view !== "race" || app.newRace) return;
  if (!r || old?.id !== r.id || old.status !== r.status) {
    if (old?.id !== r?.id || r?.status !== "open") app.rlive = null;
    render();
    return;
  }
  document.getElementById("race-line").innerHTML = raceLine(r);
  document.getElementById("race-sum").textContent = raceSum(r);
  document.getElementById("race-tools").innerHTML = raceTools(r);
  r.lanes.forEach((l, i) => {
    const box = $(`.lane[data-lane="${i}"]`, main);
    if (!box) return;
    if (old.lanes[i].sum !== l.sum) for (const k of [...app.diffs.keys()]) if (k.startsWith(`race/${r.id}/${i}/`) && !lines.writing(k)) app.diffs.delete(k);
    box.classList.toggle("on", ["ready", "running"].includes(l.state));
    if (r.status === "open") $(".lane-pill", box).innerHTML = lanePill(l);
    $(".lane-nums", box).innerHTML = laneNums(l);
    if (JSON.stringify(old.lanes[i].test) !== JSON.stringify(l.test)) app.diffs.delete(`test/${r.id}/${i}`);
    const check = $(".lane-test", box);
    const now = laneTest(r, l, i);
    if (check.was !== now) check.innerHTML = check.was = now;
    const end = $(".lane-end", box);
    const html = laneEnd(r, l, i);
    if (end.was !== html) end.innerHTML = end.was = html;
  });
}

function laneSpend(p) {
  const r = raceNow();
  const i = r?.status === "open" ? r.lanes.findIndex((l) => l.id === p.agentId) : -1;
  if (i < 0) return;
  r.lanes[i].spent = p.spend.total;
  const box = app.view === "race" && $(`.lane[data-lane="${i}"] .lane-nums`, main);
  if (!box) return;
  box.innerHTML = laneNums(r.lanes[i]);
  document.getElementById("race-sum").textContent = raceSum(r);
}

function raceLive(p) {
  const r = raceNow();
  if (!r || r.status !== "open" || app.rlive?.id !== r.id) return;
  const id = p.event?.agentId || p.agentId;
  const i = r.lanes.findIndex((l) => l.id === id);
  const box = i >= 0 && $(`.lane[data-lane="${i}"] .lane-feed`, main);
  if (!box) return;
  const list = app.rlive.lanes[i];
  const n = p.event?.n ?? p.n;
  if (p.op === "event") {
    if (!steps.includes(p.event.type) || p.event.name === "send_message") return;
    const at = list.findIndex((x) => x.n === n);
    if (at < 0) list.push({ ...p.event });
    else list[at] = { ...p.event };
  }
  const e = list.find((x) => x.n === n);
  if (!e) return;
  if (p.op === "delta") {
    e.text = e.text.slice(0, p.at) + p.text;
    return drawSoon(`race ${id} ${n}`, () => laneText(r.id, i, n));
  }
  const stick = low(box);
  const old = box.querySelector(`[data-n="${n}"]`);
  const open = old ? old.open && !e.end : e.type === "thinking";
  const html = eventHtml(e, r.lanes[i].name);
  if (old) old.outerHTML = html;
  else box.insertAdjacentHTML("beforeend", html);
  const now = box.querySelector(`[data-n="${n}"]`);
  if (now.tagName === "DETAILS") now.open = open;
  if (stick) box.scrollTop = box.scrollHeight;
}

const low = (box) => box.scrollHeight - box.scrollTop - box.clientHeight < 60;

function laneText(id, i, n) {
  const e = app.rlive?.id === id && app.rlive.lanes[i].find((x) => x.n === n);
  const box = e && $(`.lane[data-lane="${i}"] .lane-feed`, main);
  const el = box && box.querySelector(`[data-n="${n}"]`);
  if (!el || el.open === false) return;
  const stick = low(box);
  (el.querySelector(".body") || el).innerHTML = md(e.text);
  if (stick) box.scrollTop = box.scrollHeight;
}

// scores
const tidy = { esc, money, kilo, span, names };

function scoresPage() {
  return `<div class="page">
    <div class="head"><div><h1>Scores</h1><div class="sub">How each model did on your own jobs. This stays on your computer.</div></div>
    <div class="tools"><a class="btn" href="#/race">Start a Race</a></div></div>
    <div id="scores"><div class="muted">Loading…</div></div>
  </div>`;
}

async function loadScores() {
  app.scores = await api("GET", "/api/scores");
  const box = document.getElementById("scores");
  if (box) box.innerHTML = scoresHtml(app.scores, tidy);
  paintScore();
}

function paintScore() {
  const box = $("#model-score", sheet);
  if (!box || !app.scores) return;
  const f = box.closest("form").elements;
  const key = app.keys.find((k) => k.id === f.keyId.value);
  const text = shortScore(scoreOf(app.scores.rows, key, f.model.value.trim(), f.cheap.value.trim()), tidy, app.scores.few);
  box.textContent = text;
  box.hidden = !text;
}

document.addEventListener("input", paintScore);

// keys page
function usageLine(k) {
  const tokens = `${kilo(k.usage.input + k.usage.output)} tokens`;
  if (isFree(k)) return `Free · ${tokens}`;
  if (planned(k.provider, k.usage)) return `${k.usage.today.toLocaleString()} request${k.usage.today === 1 ? "" : "s"} today · ${tokens} · In your plan`;
  return `${k.usage.today.toLocaleString()} request${k.usage.today === 1 ? "" : "s"} today · ${tokens} · ${spentText(k.usage)}`;
}

const gbs = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + " GB" : Math.round(n / 1e6) + " MB");

function modelsHtml(k, have) {
  const cap = app.settings.cap * 1e9;
  const row = (m, i) => {
    const p = app.pulls[`${k.id} ${m.tag}`];
    const got = have.includes(m.tag);
    let end = `<button class="btn small" data-act="pull" data-key="${k.id}" data-model="${esc(m.tag)}" ${aria(`Download ${m.name}`)}>Download</button>`;
    if (got) end = `<span class="muted">Downloaded</span>`;
    else if (p && !p.finished) {
      const big = p.total > 1e6;
      const checking = !big && (p.total || /verif|writ|remov/.test(p.status || ""));
      end = `<span class="pulling"><span class="meter small" title="${esc(p.status)}"><span style="width:${big ? Math.round((p.done / p.total) * 100) : checking ? 100 : 0}%"></span></span><span class="muted">${big ? `${gbs(p.done)} of ${gbs(p.total)}` : checking ? "Checking the download…" : "Waiting…"}</span></span>`;
    }
    else if (p?.error) end = `<span class="bad" title="${esc(p.error)}">Failed</span>${end}`;
    return `<div class="row model"><div class="grow"><b>${esc(m.name)}</b> <span class="muted">${esc(m.note)}</span>
      <div><input class="tag mono" data-tag="${i}" value="${esc(m.tag)}" ${aria(`${m.name} model tag`)} spellcheck="false"><span class="muted">about ${gbs(m.size)}</span>${m.size * 1.25 > cap ? `<span class="bad">Too big for your ${app.settings.cap} GB memory cap</span>` : ""}</div></div>${end}</div>`;
  };
  const tags = app.settings.models.map((m) => m.tag);
  const other = have.filter((t) => !tags.includes(t));
  return `<div class="sub-head">Models</div>${app.settings.models.map(row).join("")}
    ${other.length ? `<div class="sub-head">Other models</div>${other.map((t) => `<div class="row"><span class="grow mono">${esc(t)}</span><span class="muted">Downloaded</span></div>`).join("")}` : ""}`;
}

async function loadOllama(id) {
  const box = $(`[data-models="${id}"]`, main);
  if (!box) return;
  try {
    const { models } = await api("GET", `/api/keys/${id}/models`);
    box.innerHTML = modelsHtml(app.keys.find((k) => k.id === id), models);
  } catch (err) {
    box.innerHTML = `<div class="row"><span class="grow">${esc(err.message)}</span></div>`;
  }
}

// local models
const granite = () => app.settings.models.find((m) => m.name === "Granite");
const setup = () => (app.local.installed || app.local.status === "outside" ? 0 : app.local.size);

function runtimeHtml() {
  const l = app.local;
  const line = {
    off: l.installed ? "Ollama starts when an agent needs it." : "Your first download also gets Ollama, the free program that runs these models. mun keeps it in its own folder and starts and stops it for you.",
    downloading: l.lost ? "Can't reach the download. Trying again…" : "Getting Ollama…",
    unpacking: "Unpacking Ollama…",
    starting: "Starting Ollama…",
    running: "Ollama is running inside mun.",
    outside: "Using the Ollama app that's already running on this computer.",
    error: l.error,
  }[l.status];
  const bar = l.status === "downloading" ? `<div class="meter"><span style="width:${l.total ? Math.round((l.done / l.total) * 100) : 0}%"></span></div>` : "";
  const size = l.status === "downloading" && l.total ? ` ${gbs(l.done)} of ${gbs(l.total)}` : "";
  return `<div class="row"><div class="grow">${bar}<span class="${l.status === "error" ? "bad" : "muted"}">${esc(line + size)}</span></div>${l.status === "error" ? `<button class="btn small" data-act="local-start">Try Again</button>${reportBtn}` : ""}</div>`;
}

function localPage() {
  return `<div class="page">
    <div class="head"><div><h1>Local Models</h1><div class="sub">Free models that run on this computer. Pick Local as the key when you make an agent.</div></div></div>
    <section class="group"><div class="list" id="runtime">${runtimeHtml()}</div>
    <div class="list models" data-models="local"><div class="row muted">Loading models…</div></div></section>
  </div>`;
}

async function graniteBanner() {
  const g = granite();
  if (!g || here("agents").length < 2 || app.settings.skipGranite || app.settings.router?.keyId || app.pulls[`local ${g.tag}`]) return;
  const { models } = await api("GET", "/api/keys/local/models");
  const box = document.getElementById("granite");
  if (!box || models.includes(g.tag)) return;
  box.innerHTML = `<div class="banner"><span>Download Granite (about ${gbs(g.size + setup())}${setup() ? " with Ollama" : ""}) so mun can pick which agents step in when you write to everyone.</span>
    <span class="tools"><button class="btn small" data-act="skip-granite">Not Now</button><button class="btn blue small" data-act="pull" data-key="local" data-model="${esc(g.tag)}" data-go="local">Download</button></span></div>`;
}

function keyGroup(k) {
  const mine = app.agents.filter((a) => a.keyId === k.id);
  return `<section class="group"><div class="group-head"><h2>${esc(k.label)} <span class="tag">${names[k.provider]}</span> <span class="muted mono">${esc(k.url ? k.url : k.provider === "chatgpt" ? (k.plan ? "Uses your ChatGPT plan" : "Plan usage not shared") : k.hint)}</span></h2>
    <div class="tools"><span class="muted" data-usage="${k.id}">${usageLine(k)}</span>${k.provider === "chatgpt" ? `<button class="btn small" data-act="chatgpt" data-key="${k.id}" ${aria(`Sign In Again to ${k.label}`)}>Sign In Again</button>` : ""}<button class="btn small" data-act="add-agent" data-key="${k.id}" ${aria(`Add Agent on ${k.label}`)}>Add Agent</button><button class="btn small red" data-act="del-key" data-key="${k.id}" ${aria(`Remove ${k.label}`)}>Remove</button></div></div>
    ${k.provider === "chatgpt" && !k.plan ? `<div class="hint danger">This sign-in didn't share plan usage, so its agents can't run. Sign in again and allow it. Plan usage works with ChatGPT Plus and Pro.</div>` : ""}
    <div class="list">${mine.length ? mine.map((a) => `<a class="row" href="#/agent/${a.id}"><span class="dot ${a.status}"></span><span class="grow"><b>${esc(a.name)}</b> <span class="muted mono">${esc(a.model)}</span></span><span class="muted">${spentLine(a)}</span><span class="muted">${words[a.status]}</span><span class="chev" aria-hidden="true">›</span></a>`).join("") : `<div class="row muted">No agents on this key yet.</div>`}</div>
    ${k.provider === "ollama" ? `<div class="list models" data-models="${k.id}"><div class="row muted">Loading models…</div></div>` : ""}</section>`;
}

function appLine(id) {
  const c = app.clis[id] || {};
  const name = names[id];
  return {
    unknown: "Checking…",
    ready: c.plan === false ? "Ready. Uses its own API key." : "Ready. Uses its own sign-in and plan.",
    missing: `${name} isn't on this computer. Install it, then press Check Again.`,
    signedout: `${name} isn't signed in. Run ${id === "codex" ? "codex" : "claude"} in a terminal, sign in there, then press Check Again.`,
    old: `This ${name} is too old for mun. Update it, then press Check Again.`,
    failed: c.error,
  }[c.status] || "";
}

function appsGroup() {
  return `<section class="group"><div class="group-head"><h2>Apps on This Computer</h2><div class="tools"><button class="btn small" data-act="check-apps">Check Again</button></div></div>
    <div class="list">${app.keys.filter((k) => k.app).map((k) => `<div class="row"><div class="grow"><b>${esc(k.label)}</b> <span class="muted mono">${esc(app.clis[k.id]?.version || "")}</span><div class="${app.clis[k.id]?.status === "failed" ? "bad" : "muted"}">${esc(appLine(k.id))}</div></div><span class="muted" data-usage="${k.id}">${k.usage.today ? usageLine(k) : ""}</span><button class="btn small" data-act="add-agent" data-key="${k.id}" ${aria(`Add Agent on ${k.label}`)}>Add Agent</button></div>`).join("")}
    <div class="row muted">They run as agents with mun's tools in place of their own, so they stay in their folder and ask you like any other agent.</div></div></section>`;
}

function keysPage() {
  const mine = app.keys.filter((k) => !k.local && !k.app);
  return `<div class="page">
    <div class="head"><div><h1>API Keys</h1><div class="sub">Keys are saved only on this computer. Each key can run many agents.</div></div>
    <div class="tools"><button class="btn" data-act="chatgpt">Sign in with ChatGPT</button><button class="btn blue" data-act="add-key">Add API Key</button></div></div>
    ${mine.length ? mine.map(keyGroup).join("") : `<div class="empty"><h2>No keys yet</h2><div>Add an API key, or sign in with ChatGPT to use your Plus or Pro plan. LM Studio and other services that work like OpenAI go here too. Free models that run on this computer are in Local Models.</div><button class="btn blue" data-act="add-key">Add API Key</button></div>`}
    ${appsGroup()}
  </div>`;
}

// palette
const pal = { items: [], at: 0 };

function palItems() {
  const out = [];
  for (const a of app.agents) {
    const p = app.projects.find((x) => x.id === (a.project || "main"));
    out.push({ label: a.name, hint: p ? p.name : "Agent", run: async () => {
      if ((a.project || "main") !== app.project) await api("PATCH", `/api/projects/${a.project || "main"}`, { current: true });
      location.hash = `#/agent/${a.id}`;
    } });
  }
  for (const p of app.projects) if (p.id !== app.project) out.push({ label: `Switch to ${p.name}`, hint: "Project", run: async () => {
    await api("PATCH", `/api/projects/${p.id}`, { current: true });
    location.hash = "#/agents";
  } });
  const busy = here("agents").filter((a) => a.status === "working" || a.status === "waiting" || a.paused);
  if (busy.length) {
    const paused = busy.every((a) => a.paused);
    out.push({ label: paused ? "Resume All" : "Pause All", hint: "Action", run: () => api("POST", `/api/projects/${app.project}/${paused ? "resume" : "pause"}`) });
    out.push({ label: "Stop All", hint: "Action", run: () => api("POST", `/api/projects/${app.project}/stop`) });
  }
  out.push({ label: "Add Rule", hint: "Action", run: () => ruleSheet() });
  out.push({ label: "Add Agent", hint: "Action", run: () => agentSheet() });
  out.push({ label: "Fix a GitHub Issue", hint: "Action", run: issueSheet });
  out.push({ label: "Add API Key", hint: "Action", run: () => keySheet() });
  out.push({ label: "New Project", hint: "Action", run: () => projectSheet() });
  out.push({ label: "Import Team", hint: "Action", run: () => importSheet() });
  if (here("agents").length) out.push({ label: "Export Team", hint: "Action", run: exportTeam });
  document.querySelectorAll("[data-nav]").forEach((a) => out.push({ label: a.textContent.trim(), hint: "Page", run: () => (location.hash = a.getAttribute("href")) }));
  for (const h of ["Router", "Alerts", "Sandbox", "Phone", "Plugins", "MCP Servers", "Memory cap"]) out.push({ label: `${h} Settings`, hint: "Settings", run: () => openSettings(h) });
  out.push({ label: "Add Plugin", hint: "Action", run: plugAddSheet });
  out.push({ label: "Report a Problem", hint: "Action", report: true, run: () => {} });
  for (const c of plug.commands) out.push({ label: c.title, hint: c.hint || c.name, run: c.run });
  return out;
}

async function exportTeam() {
  const t = await api("GET", `/api/projects/${app.project}/team`);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(t, null, 2)], { type: "application/json" }));
  a.download = `${t.name}.mun`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function openSettings(h) {
  location.hash = "#/settings";
  setTimeout(() => [...main.querySelectorAll(".group-head h2")].find((x) => x.textContent.trim().startsWith(h))?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }), 50);
}

function openPalette() {
  if (asking()) closeAsk();
  pal.items = palItems();
  pal.at = 0;
  const on = document.activeElement;
  if (on !== document.body && !sheet.contains(on)) keep(on);
  sheet.innerHTML = `<div class="pal" role="dialog" aria-modal="true" aria-label="Search"><input id="pal-q" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list" aria-label="Search agents, projects, pages and actions" placeholder="Search agents, projects, pages and actions" autocomplete="off" spellcheck="false"><div class="pal-list" id="pal-list" role="listbox" aria-label="Results"></div></div>`;
  sheet.hidden = false;
  sheet.dataset.pal = "1";
  drawPalette();
  $("#pal-q", sheet).focus();
}

function palKey(ev) {
  if (ev.key.toLowerCase() !== "k" || !(ev.metaKey || ev.ctrlKey) || ev.shiftKey || ev.altKey) return false;
  ev.preventDefault();
  if (!document.getElementById("menu").hidden) closeMenu();
  sheet.dataset.pal ? closePalette() : openPalette();
  return true;
}

function closePalette() {
  delete sheet.dataset.pal;
  closeSheet();
}

function palFound() {
  const q = ($("#pal-q", sheet)?.value || "").toLowerCase().trim();
  if (!q) return pal.items;
  return pal.items
    .map((it) => {
      const t = `${it.label} ${it.hint}`.toLowerCase();
      let i = 0;
      for (const c of q) {
        i = t.indexOf(c, i);
        if (i < 0) return null;
        i++;
      }
      return { it, score: t.startsWith(q) ? 0 : t.includes(q) ? 1 : 2 };
    })
    .filter(Boolean)
    .sort((a, b) => a.score - b.score)
    .map((x) => x.it);
}

function drawPalette() {
  const list = palFound();
  pal.at = Math.max(0, Math.min(pal.at, list.length - 1));
  $("#pal-list", sheet).innerHTML = list.length
    ? list.map((it, i) => `<button class="pal-row ${i === pal.at ? "on" : ""}" role="option" id="pal-${i}" aria-selected="${i === pal.at}" tabindex="-1" data-pal="${i}"${it.report ? " data-report" : ""}><span>${esc(it.label)}</span><span class="muted">${esc(it.hint)}</span></button>`).join("")
    : `<div class="pal-none muted">Nothing matches</div>`;
  const q = $("#pal-q", sheet);
  if (list.length) q.setAttribute("aria-activedescendant", `pal-${pal.at}`);
  else {
    q.removeAttribute("aria-activedescendant");
    say("Nothing matches");
  }
  $(".pal-row.on", sheet)?.scrollIntoView({ block: "nearest" });
}

async function runPalette(i) {
  const it = palFound()[i];
  if (!it) return;
  closePalette();
  try {
    await it.run();
  } catch (err) {
    toast(err.message);
  }
}

// focus
let held = null;
let back = null;
let typed = 0;

const has = ["id", "name", "href", "type"];
const keyOf = (el) => el.localName + [...el.attributes].filter((a) => has.includes(a.name) || a.name.startsWith("data-")).map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join("");

function hold(el) {
  const up = el.parentElement?.closest("[id], [data-n], [data-task]");
  const key = `${up ? keyOf(up) + " " : ""}${keyOf(el)}`;
  return { el, key, at: [...document.querySelectorAll(key)].indexOf(el) };
}

const keep = (el) => (back = hold(el));

function findHeld({ el, key, at }) {
  if (el.isConnected) return el;
  const all = document.querySelectorAll(key);
  if (all.length) return all[at] || all[all.length - 1];
  const same = ["data-id", "data-task", "data-project", "data-key"].filter((k) => el.hasAttribute(k)).map((k) => `[${k}="${CSS.escape(el.getAttribute(k))}"]`);
  return same.length ? $(same.map((k) => `button${k}, a${k}`).join(), main) : null;
}

function focusTop() {
  const h = $("h1", main) || main;
  h.tabIndex = -1;
  h.focus({ preventScroll: true });
}

function focusPage() {
  const box = $(".composer textarea:not(:disabled)", main);
  box ? box.focus({ preventScroll: true }) : focusTop();
}

function giveBack(was) {
  const el = findHeld(was);
  if (!el?.getClientRects().length) return focusPage();
  el.focus({ preventScroll: true });
  if (el !== was.el && el.matches("textarea, input") && was.el.value !== el.value) {
    el.value = was.el.value;
    if (was.el.selectionStart !== null) el.setSelectionRange(was.el.selectionStart, was.el.selectionEnd);
  }
}

document.addEventListener("focusin", (ev) => (held = hold(ev.target)));
document.addEventListener("focusout", (ev) => {
  if (document.hasFocus()) queueMicrotask(() => held?.el === ev.target && ev.target.isConnected && (held = null));
});
new MutationObserver(() => {
  if (held && !held.el.isConnected && document.activeElement === document.body) sheet.hidden ? giveBack(held) : $(".sheet, #pal-q", sheet).focus();
}).observe(document.body, { childList: true, subtree: true });

function tab(ev) {
  const all = [...sheet.querySelectorAll("button, input, select, textarea, a[href], summary, iframe, [tabindex='0']")].filter((el) => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length);
  const on = document.activeElement;
  const box = $(".sheet", sheet);
  if (box.contains(on) && !(ev.shiftKey ? on === all[0] || on === box : on === all.at(-1))) return;
  ev.preventDefault();
  if (box.contains(on)) (ev.shiftKey ? all.at(-1) : all[0])?.focus();
  else box.focus();
}

// sheets
let ids = 0;

function label(root) {
  for (const l of root.querySelectorAll("label")) {
    const next = l.nextElementSibling;
    const el = l.control || (next?.matches("input, select, textarea") ? next : next?.matches(".money, .pick") ? $("input", next) : null);
    l.id = `l${++ids}`;
    if (!el) {
      if (next?.matches(".seg, .checks")) next.setAttribute("role", "group"), next.setAttribute("aria-labelledby", l.id);
      continue;
    }
    el.id ||= `f${ids}`;
    if (!l.contains(el)) l.htmlFor = el.id;
    let hint = l.contains(el) ? next : (next.contains(el) ? next : el).nextElementSibling;
    if (hint?.localName === "datalist") hint = hint.nextElementSibling;
    if (!hint?.matches(".hint, .small")) continue;
    hint.id ||= `h${ids}`;
    el.setAttribute("aria-describedby", hint.id);
  }
}

const typing = () => (typed = Date.now());
const inText = () => document.activeElement.matches("textarea, input") && (document.activeElement.value || Date.now() - typed < 2000);

function openSheet(html, { name, plain } = {}) {
  bare(plain);
  const on = document.activeElement;
  if (on !== document.body && !sheet.contains(on)) keep(on);
  sheet.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" tabindex="-1">${html}</div>`;
  sheet.hidden = false;
  const box = $(".sheet", sheet);
  const h = $("h2", box);
  if (h) h.id = "sheet-name";
  box.setAttribute(h ? "aria-labelledby" : "aria-label", h ? "sheet-name" : name);
  label(box);
  const first = box.querySelector(".err") && $(".seg .on, input:not([type=hidden]), textarea, select", box);
  if (first) first.focus();
  else if (!inText()) box.focus();
}

async function leaveFull() {
  await window.mun?.fullDone();
  if (document.fullscreenElement) await document.exitFullscreen();
}

function closeSheet() {
  sheet.hidden = true;
  sheet.innerHTML = "";
  bare(false);
  showRequest();
  if (!asking()) handBack();
}

function handBack() {
  if (!sheet.hidden) return $(".sheet, #pal-q", sheet).focus();
  if (back) giveBack(back);
  back = null;
}

function calm() {
  app.sudden = false;
  side();
  return api("DELETE", "/api/oops");
}

listen((html, name) => {
  if (sheet.dataset.pal) closePalette();
  if (app.sudden) calm();
  openSheet(html, { name });
}, closeSheet);

// a key added from a sheet goes back to that sheet
function backTo() {
  const form = $('form[data-form="agent"], form[data-form="team"], form[data-form="issue-go"]', sheet);
  if (!form) return null;
  if (form.dataset.form === "team") return (keyId) => teamSheet(app.team, keyId);
  const was = Object.fromEntries(new FormData(form));
  if (form.dataset.form === "issue-go") {
    const p = app.issue;
    return (keyId) => issueForm(p, keyId ? { ...was, keyId, model: "" } : was);
  }
  for (const k of ["full", "screen", "plan", "lead"]) was[k] = form.elements[k].checked;
  was.extra = $(".extra", form).open;
  was.mcp = [...form.querySelectorAll('input[name="mcp"]:checked')].map((i) => i.value);
  return (keyId) => agentSheet(null, null, keyId ? { ...was, keyId, model: "", cheap: "" } : was);
}

function keySheet() {
  app.next = backTo();
  const list = app.providers.filter((p) => p !== "ollama" && !app.clis[p]);
  openSheet(`<h2>Add API Key</h2><p>It's saved in a private file on this computer and never shown again in full.</p>
  <form data-form="key">
    <label>Provider</label><div class="seg many" data-seg="provider">${list.map((p, i) => `<button type="button" data-v="${p}" class="${i ? "" : "on"}" aria-pressed="${!i}">${names[p]}</button>`).join("")}</div>
    <input type="hidden" name="provider" value="${list[0]}">
    <label>Name</label><input name="label" placeholder="Personal" autocomplete="off">
    <div data-for="lmstudio custom" hidden><label>Address</label><input name="url" class="mono" autocomplete="off" spellcheck="false"></div>
    <label>API key</label><input name="secret" type="password" autocomplete="off" placeholder="Paste the key">
    <div class="hint" data-for="lmstudio" hidden>Start the server in LM Studio's Developer tab first. The key is only for a server that asks for one.</div>
    <div class="hint" data-for="custom" hidden>Any service with the same chat API as OpenAI, like Groq, DeepSeek, vLLM or llama.cpp.</div>
    <div data-for="custom" hidden><label class="check"><input type="checkbox" name="free">Free to use</label>
    <div class="hint">For a server you run yourself. Leave it off for a paid one, and mun counts a high guess toward budgets because it doesn't know the prices.</div></div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Add Key</button></div>
  </form>`);
}

function keyFields(kind) {
  const form = $('form[data-form="key"]', sheet);
  for (const el of form.querySelectorAll("[data-for]")) el.hidden = !el.dataset.for.split(" ").includes(kind);
  form.elements.url.placeholder = kind === "custom" ? "https://api.example.com/v1" : "http://localhost:1234";
  form.elements.label.placeholder = { openrouter: "OpenRouter", lmstudio: "LM Studio", custom: "Groq" }[kind] || "Personal";
  form.elements.secret.placeholder = ["lmstudio", "custom"].includes(kind) ? "Optional" : "Paste the key";
}

// settings page
function routerName() {
  const r = app.settings.router;
  const key = app.keys.find((k) => k.id === r?.keyId);
  return key ? `${esc(key.label)} · <span class="mono">${esc(r.model)}</span>` : "Automatic: Granite once it's downloaded in Local Models, otherwise the lead's own model";
}

function settingsPage() {
  return `<div class="page">
    <div class="head"><div><h1>Settings</h1><div class="sub">Saved on this computer.</div></div></div>
    <section class="group"><div class="group-head"><h2>Router</h2><div class="tools"><a class="btn small" href="#/router" aria-label="Log of the router">Log</a></div></div>
      <div class="list"><form class="row" data-form="router"><span class="grow">Model that decides who steps in</span><select name="keyId" aria-label="Router API key"><option value="">Automatic</option>${app.keys.map((k) => `<option value="${k.id}" ${k.id === app.settings.router?.keyId ? "selected" : ""}>${keyName(k)}</option>`).join("")}</select><select name="model" aria-label="Router model" hidden></select><input name="typed" aria-label="Router model" placeholder="Type a model name" autocomplete="off" hidden><button class="btn small" aria-label="Save router">Save</button></form>
      <div class="row muted" id="router-note">Automatic uses Granite once it's downloaded in Local Models, otherwise the lead's own model. Every decision goes in the router log.</div></div></section>
    ${window.mun ? `<section class="group"><div class="group-head"><h2>Alerts</h2></div>
      <div class="list"><label class="row check"><span class="grow">Tell me when an agent needs my OK, messages me, hits an error or reaches its budget, while mun is in the background</span><input type="checkbox" data-alerts ${app.settings.alerts === false ? "" : "checked"}></label></div></section>` : ""}
    <section class="group"><div class="group-head"><h2>Sandbox</h2></div>
      <div class="list"><form class="row" data-form="box"><span class="grow">Run agent commands in a Linux box that holds only their folder</span><label class="check"><input type="checkbox" name="boxes" aria-label="On, run commands in a Linux box" ${app.settings.boxes ? "checked" : ""}>On</label><input name="boxMemory" type="number" min="0.25" max="16" step="0.25" value="${app.settings.boxMemory || 1}" class="num" aria-label="Memory for each box, GB"><span>GB each</span><button class="btn small" aria-label="Save sandbox">Save</button></form>
      <label class="row check"><span class="grow">Internet in boxes<span class="muted"> · Nothing leaves the box without your OK. Turn this on to give that OK for every box.</span></span><input type="checkbox" data-boxnet ${app.settings.boxNet === false ? "" : "checked"}></label>
      <div class="row" id="box">${boxHtml()}</div>
      <div class="row muted">${{ darwin: "On a Mac, mun runs one small Linux VM with Apple's virtualization (through Lima). The first setup downloads about 1 GB.", win32: "On Windows, mun uses WSL2 with Podman. The first setup may ask you to restart.", linux: "On Linux, mun uses Docker or Podman." }[app.box.system] || ""} Agents with full access still run commands on this computer.</div></div></section>
    <section class="group"><div class="group-head"><h2>Phone</h2></div><div id="bridge">${bridgeHtml()}</div></section>
    <section class="group"><div class="group-head"><h2>Plugins</h2><div class="tools"><a class="btn small" href="#/plugins">Browse</a><button class="btn small" data-act="plug-add">Add Plugin</button></div></div><div class="list" id="plugins">${pluginsHtml()}</div></section>
    ${themeHtml()}
    <div id="plug-sections"></div>
    <section class="group"><div class="group-head"><h2>MCP Servers</h2><div class="tools"><button class="btn small" data-act="bring-mcp" aria-label="Import MCP servers from other apps">Import</button><button class="btn small" data-act="add-mcp">Add Server</button></div></div>
      <div class="list"><div id="mcp">${mcpHtml()}</div>
      <div class="row muted">MCP servers give agents more tools, like GitHub, a database or a browser. A command runs on this computer, outside the box. Turn a server on for an agent in its Edit sheet. Each tool asks before its first use.</div></div></section>
    <section class="group"><div class="group-head"><h2>Memory cap</h2></div>
      <div class="list"><form class="row" data-form="cap"><span class="grow">Ollama models, boxes and mun together stay under</span><input name="cap" type="number" min="1" max="1024" step="1" value="${app.settings.cap}" class="num" aria-label="Memory cap, GB"><span>GB</span><button class="btn small" aria-label="Save memory cap">Save</button></form>
      <div class="row" id="memory"><span class="muted">Checking…</span></div>
      <div class="row muted">This computer has ${gbs(app.memory)} of memory. mun runs one big Ollama model at a time and won't load one that goes over the cap.</div></div></section>
  </div>`;
}

function mcpHtml() {
  if (!app.mcp.length) return `<div class="row muted">No servers yet.</div>`;
  return app.mcp.map((s) => {
    const state = s.status === "on" ? `<span class="dot on"></span>${s.tools.length} tool${s.tools.length === 1 ? "" : "s"}` : s.status === "error" ? `<span class="dot err"></span><span class="red">${esc(s.error)}</span>` : s.status === "signin" ? `<span class="dot waiting"></span>Sign in to connect` : `<span class="dot"></span>Connecting…`;
    return `<div class="row"><span class="grow"><b>${esc(s.name)}</b> <span class="mono muted">${esc(s.url || s.command)}</span><br><span class="muted small">${state}${s.env.length ? ` · sets ${esc(s.env.join(", "))}` : ""}${s.headers?.length ? ` · sends ${esc(s.headers.join(", "))}` : ""}${s.cwd ? ` · runs in ${esc(s.cwd)}` : ""}</span></span>${s.status === "signin" ? `<button class="btn small blue" data-act="signin-mcp" data-url="${esc(s.signin)}" ${aria(`Sign In to ${s.name}`)}>Sign In</button>` : ""}<button class="btn small" data-act="retry-mcp" data-id="${s.id}" ${aria(`Reconnect ${s.name}`)}>Reconnect</button><button class="btn small" data-act="drop-mcp" data-id="${s.id}" ${aria(`Remove ${s.name}`)}>Remove</button></div>`;
  }).join("");
}

function signIn(s) {
  if (s?.status === "signin") window.open(s.signin);
}

// phone
function bridgeHtml() {
  const row = (kind, name, how) => {
    const b = app.bridge[kind];
    if (!b) return `<div class="row"><span class="grow"><b>${name}</b> <span class="muted">${how}</span></span><button class="btn small" data-act="bridge" data-kind="${kind}" ${aria(`Connect ${name}`)}>Connect</button></div>`;
    const line = b.error ? `<span class="danger">${esc(b.error)}</span>` : b.paired ? `Talking to ${esc(b.owner)} through ${esc(b.bot)}` : b.locked ? `<span class="danger">Too many wrong codes. Disconnect and connect again for a new code.</span>` : `Send <b class="mono">/start ${esc(b.code)}</b> to ${esc(b.bot)} from your phone to pair it`;
    return `<div class="row"><span class="grow"><b>${name}</b> <span class="muted">${line}</span></span><button class="btn small red" data-act="unbridge" data-kind="${kind}" ${aria(`Disconnect ${name}`)}>Disconnect</button></div>`;
  };
  return `<div class="list">${row("telegram", "Telegram", "Use your own bot from BotFather")}${row("discord", "Discord", "Use your own bot from the Developer Portal")}
  <div class="row muted">Message your agents and answer their asks from your phone. Only your own account can use the bot. Start a message with @Name to send it to one agent.</div></div>`;
}

function bridgeSheet(kind) {
  const tg = kind === "telegram";
  openSheet(`<h2>Connect ${tg ? "Telegram" : "Discord"}</h2>
  <p>${tg ? "In Telegram, message @BotFather, send /newbot and copy the token it gives you. After you save, mun shows a code to send to your bot so it knows it's you." : "In the Discord Developer Portal, make an application, add a bot and copy its token. Invite it to a server you're in so it can DM you. Turn on Developer Mode in Discord's settings, then right-click your name and Copy User ID."}</p>
  <form data-form="bridge" data-kind="${kind}">
    <label>Bot token</label><input name="token" type="password" required autocomplete="off">
    ${tg ? "" : `<label>Your user ID</label><input name="owner" inputmode="numeric" required autocomplete="off" placeholder="123456789012345678">`}
    <div class="muted small">The token is saved only on this computer. Anyone else who messages the bot is ignored.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Connect</button></div>
  </form>`);
}

// plugins
const puzzle = `<path d="M8 3.5a1.5 1.5 0 0 1 3 0V5h3.5v3.5H16a1.5 1.5 0 0 1 0 3h-1.5V15H11v-1.5a1.5 1.5 0 0 0-3 0V15H4.5v-3.5H6a1.5 1.5 0 0 0 0-3H4.5V5H8z"/>`;
const plug = { mods: new Map(), stops: new Map(), pages: [], panels: [], commands: [], sections: [], hears: [] };

function plugApi(p) {
  const add = (list) => (o) => {
    const item = { ...o, plugin: p.id, name: p.name };
    list.push(item);
    return () => list.includes(item) && list.splice(list.indexOf(item), 1);
  };
  return {
    id: p.id,
    name: p.name,
    page: add(plug.pages),
    panel: add(plug.panels),
    command: add(plug.commands),
    settings: add(plug.sections),
    on: (op, fn) => add(plug.hears)({ op, fn }),
    api: async (method, url, data) => {
      if (!/^get$/i.test(method) && /^\/api\/(shelf|plugins\/(inspect|install))\/*$/.test(new URL(url, location).pathname)) throw new Error("Only you can add a plugin.");
      return api(method, url, data);
    },
    call: (method, sub, data) => api(method, `/api/p/${p.id}/${String(sub).replace(/^\/+/, "")}`, data),
    toast,
    go: (h) => (location.hash = "#/" + String(h).replace(/^#?\/?/, "")),
    state: () => ({ agents: app.agents, projects: app.projects, project: app.project, chat: app.chat, tasks: app.tasks, requests: app.requests, settings: app.settings }),
    esc,
    md,
  };
}

function css(id, href) {
  let link = document.getElementById(id);
  if (!href) return link?.remove();
  if (!link) {
    link = Object.assign(document.createElement("link"), { id, rel: "stylesheet" });
    document.head.append(link);
  }
  if (link.getAttribute("href") !== href) link.setAttribute("href", href);
}

function unload(id) {
  for (const list of [plug.pages, plug.panels, plug.commands, plug.sections, plug.hears]) for (let i = list.length - 1; i >= 0; i--) if (list[i].plugin === id) list.splice(i, 1);
  css(`plug-${id}`, null);
  plug.mods.delete(id);
  try {
    plug.stops.get(id)?.();
  } catch {}
  plug.stops.delete(id);
}

async function loadPlugins() {
  const want = new Map(app.plugins.filter((p) => p.on && !p.error).map((p) => [p.id, p]));
  for (const [id, at] of plug.mods) if (want.get(id)?.at !== at) unload(id);
  for (const p of want.values()) {
    if (plug.mods.has(p.id)) continue;
    plug.mods.set(p.id, p.at);
    if (p.style) css(`plug-${p.id}`, `/plugins/${p.id}/${p.style}?v=${p.at}`);
    if (!p.web) continue;
    try {
      const mod = await import(`/plugins/${p.id}/${p.web}?v=${p.at}`);
      const stop = await (mod.default || mod.activate)?.(plugApi(p));
      if (typeof stop === "function") plug.stops.set(p.id, stop);
    } catch (err) {
      toast(`${p.name}: ${err.message}`);
    }
  }
  theme();
  const nav = document.querySelector(".side nav");
  nav.querySelectorAll("[data-plug-nav]").forEach((a) => a.remove());
  for (const pg of plug.pages) nav.insertAdjacentHTML("beforeend", `<a href="#/p/${pg.plugin}/${esc(pg.id)}" data-nav="p/${pg.plugin}/${esc(pg.id)}" data-plug-nav><svg viewBox="0 0 20 20">${pg.icon || puzzle}</svg>${esc(pg.title)}</a>`);
}

function theme() {
  const [pid, tid] = String(app.settings.theme || "").split("/");
  const p = app.plugins.find((x) => x.id === pid && x.on);
  const t = p?.themes.find((x) => x.id === tid);
  css("theme", t ? `/plugins/${pid}/${t.css}?v=${p.at}` : null);
}

function draw(el, fn, ctx) {
  try {
    fn(el, ctx);
  } catch (err) {
    el.innerHTML = `<div class="danger small">${esc(err.message)}</div>`;
  }
}

function plugPage(hash) {
  const [, pid, id] = hash.split("/");
  const pg = plug.pages.find((x) => x.plugin === pid && x.id === id);
  if (!pg) return (main.innerHTML = `<div class="page"><div class="empty"><h2>This page is gone</h2><p>Its plugin may be off. Turn it on in Settings.</p></div></div>`);
  main.innerHTML = `<div class="page plug-page"></div>`;
  draw(main.firstElementChild, pg.render);
}

function paintPanels(hash) {
  const box = document.getElementById("plug-panels");
  if (box) {
    const where = hash === "dashboard" ? "dashboard" : "agent";
    const a = where === "agent" ? agentById(hash.split("/")[1]) : null;
    for (const pn of plug.panels.filter((x) => (x.where || "agent") === where)) {
      box.insertAdjacentHTML("beforeend", where === "agent" ? `<div class="box"><h3 aria-level="2">${esc(pn.title)}</h3><div></div></div>` : `<section class="group"><div class="group-head"><h2>${esc(pn.title)}</h2></div><div></div></section>`);
      draw(box.lastElementChild.lastElementChild, pn.render, { agent: a });
    }
  }
  const secs = document.getElementById("plug-sections");
  if (secs) for (const sc of plug.sections) {
    secs.insertAdjacentHTML("beforeend", `<section class="group"><div class="group-head"><h2>${esc(sc.title)}</h2></div><div></div></section>`);
    draw(secs.lastElementChild.lastElementChild, sc.render);
  }
}

function pluginsHtml() {
  if (!app.plugins.length) return `<div class="row muted">No plugins yet.</div>`;
  return app.plugins.map((p) => `<div class="row plug"><span class="grow"><b>${esc(p.name)}</b> <span class="muted">${esc(p.version)}${p.author ? ` · ${esc(p.author)}` : ""}</span>${p.description ? `<br><span class="small">${esc(p.description)}</span>` : ""}
    ${accessHtml(p, esc)}${p.error ? `<span class="danger small">${esc(p.error)}</span>` : ""}</span>
    ${p.settings.length ? `<button class="btn small" data-act="plug-set" data-id="${p.id}" ${aria(`Settings for ${p.name}`)}>Settings</button>` : ""}${p.log.length ? `<button class="btn small" data-act="plug-log" data-id="${p.id}" ${aria(`Log for ${p.name}`)}>Log</button>` : ""}<label class="check"><input type="checkbox" data-plug="${p.id}" ${aria(`${p.name} on`)} ${p.on ? "checked" : ""}>On</label><button class="btn small" data-act="plug-drop" data-id="${p.id}" ${aria(`Remove ${p.name}`)}>Remove</button></div>`).join("");
}

function themeHtml() {
  const list = app.plugins.filter((p) => p.on).flatMap((p) => p.themes.map((t) => ({ id: `${p.id}/${t.id}`, name: t.name, from: p.name })));
  if (!list.length) return "";
  return `<section class="group"><div class="group-head"><h2>Appearance</h2></div><div class="list"><label class="row"><span class="grow">Theme</span><select data-theme><option value="">mun</option>${list.map((t) => `<option value="${esc(t.id)}" ${t.id === app.settings.theme ? "selected" : ""}>${esc(t.name)} · ${esc(t.from)}</option>`).join("")}</select></label></div></section>`;
}

function plugAddSheet() {
  openSheet(`<h2>Add Plugin</h2><p>Plugins add tools, pages and more to mun. Give the plugin's folder or its git URL.</p>
  <form data-form="plug-look">
    <label>Folder or git URL</label><div class="pick"><input name="from" required autocomplete="off" placeholder="~/code/my-plugin or https://github.com/you/plugin">${window.mun ? `<button type="button" class="btn" data-act="pick-folder" data-into="from">Choose…</button>` : ""}</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Next</button></div>
  </form>`);
}

function plugReviewSheet(look) {
  const p = look.plugin;
  openSheet(`<h2>${look.update ? "Update" : "Add"} ${esc(p.name)}?</h2><p>${p.version ? `Version ${esc(p.version)}` : ""}${p.author ? ` · by ${esc(p.author)}` : ""}${p.description ? `<br>${esc(p.description)}` : ""}</p>
  <label>It can</label>${needsHtml(look, esc)}
  ${look.was ? `<div class="hint danger">This replaces the ${esc(p.name)} ${look.was === "built in" ? "that came with mun" : `you added from ${esc(look.was)}`}, and gets its settings and saved data. Secrets you saved for it are deleted.</div>` : ""}
  <div class="muted small">Plugins run on this computer with full access, like any app you install. Only add ones you trust.</div>
  <div class="err" role="alert" hidden></div>
  <div class="actions"><button type="button" class="btn" data-act="plug-cancel" data-stage="${look.stage}">Cancel</button><button class="btn blue" data-act="plug-install" data-stage="${look.stage}">${look.update ? "Update" : "Add Plugin"}</button></div>`, { plain: true });
}

// shelf
function shelfPage() {
  return `<div class="page">
    <div class="head"><div><h1>Plugins</h1><div class="sub">You see what each one can do before you add it.</div></div>
    <div class="tools"><button class="btn" data-act="plug-add">Add Your Own</button></div></div>
    <div id="shelf"><div class="muted">Loading…</div></div>
  </div>`;
}

function paintShelf() {
  const box = document.getElementById("shelf");
  if (box && app.shelf) box.innerHTML = shelfHtml(app.shelf, app.plugins, { esc, aria });
}

async function loadShelf() {
  paintShelf();
  app.shelf = await api("GET", "/api/shelf");
  paintShelf();
}

async function getPlugin(el) {
  if (app.getting) return;
  const { id, commit } = app.shelf.plugins.find((x) => x.id === el.dataset.id);
  app.getting = true;
  el.textContent = "Getting it…";
  try {
    const look = await api("POST", "/api/shelf", { id, commit });
    if (look.quiet) addedToast(await api("POST", "/api/plugins/install", { stage: look.stage }));
    else if (app.view === "plugins" && sheet.hidden) plugReviewSheet(look);
    else await api("DELETE", `/api/plugins/stage/${look.stage}`);
  } finally {
    app.getting = false;
    paintShelf();
  }
}

const addedToast = (p) => toast(p.error ? `${p.name} was added but didn't start` : p.on ? `${p.name} is on` : `${p.name} is updated but still off`);

function plugSetSheet(p) {
  const field = (x) => {
    const name = `name="${esc(x.key)}"`;
    if (x.type === "switch") return `<label class="check"><input type="checkbox" ${name} ${x.value ? "checked" : ""}>${esc(x.label)}</label>`;
    const input = x.type === "select" ? `<select ${name}>${x.options.map((o) => `<option ${o === x.value ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>` : x.type === "secret" ? `<input type="password" ${name} autocomplete="off" placeholder="${x.set ? "Saved. Leave empty to keep it." : ""}">` : `<input ${x.type === "number" ? `type="number" step="any"` : ""} ${name} value="${esc(x.value)}" autocomplete="off">`;
    return `<label>${esc(x.label)}</label>${input}`;
  };
  openSheet(`<h2>${esc(p.name)} Settings</h2><form data-form="plug-set" data-id="${p.id}">
    ${p.settings.map((x) => field(x) + (x.hint ? `<div class="muted small">${esc(x.hint)}</div>` : "")).join("")}
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Save</button></div>
  </form>`);
}

// teams
function teamKey(t) {
  const count = (k) => t.agents.filter((a) => a.provider === k.provider).length;
  return app.keys.slice().sort((a, b) => count(b) - count(a))[0] || app.keys[0];
}

function roleHtml(a) {
  const [first, ...rest] = a.role.trim().split("\n");
  return `<div class="muted small">${esc(first)}</div>${rest.length ? `<details class="role small"><summary ${aria(`Show more of ${a.name}'s role`)}>Show more</summary><div class="muted">${esc(rest.join("\n").trim())}</div></details>` : ""}`;
}

const free = (a) => [...(a.full ? [["Run any command and reach any file or site on this computer"]] : []), ...a.allow.map(freeLine)];

function freeHtml(a) {
  if (!free(a).length) return "";
  return `<div class="free small"><b>Can do without asking</b><ul>${free(a).map(([what, target]) => `<li>${esc(what)}${target ? ` <span class="mono">${esc(target)}</span>` : ""}</li>`).join("")}</ul></div>`;
}

function teamSheet(t, keyId) {
  app.team = t;
  const key = app.keys.find((k) => k.id === keyId) || teamKey(t);
  openSheet(`<h2>${esc(t.name)}</h2><p>${esc(t.about || `${t.agents.length} agents`)}</p>
  <form data-form="team">
    <div class="list">${t.agents.map((a) => `<div class="row"><span class="grow"><b>${esc(a.name)}</b> <span class="muted mono">${esc(a.model)}</span>${a.lead ? ` <span class="tag">Lead</span>` : ""}${a.plan ? ` <span class="tag">Plan first</span>` : ""}${a.full ? ` <span class="tag danger">Full access</span>` : ""}${roleHtml(a)}${freeHtml(a)}</span></div>`).join("")}</div>
    ${t.agents.some((a) => free(a).length) ? `<div class="hint danger">Only add this team if you trust who made it.</div>` : ""}
    <label>API key</label><select name="keyId">${app.keys.map((k) => `<option value="${k.id}" ${k.id === key.id ? "selected" : ""}>${keyName(k)}</option>`).join("")}</select>
    <div class="hint">${keyLinks()}</div>
    <div class="team-model"><label>Model</label><input name="model" list="models" autocomplete="off" placeholder="Loading models…"><datalist id="models"></datalist>
    <div class="hint">For the agents made for another provider. The rest keep their own model.</div></div>
    <div class="hint">${here("agents").length ? "The team goes in a new project." : `The team goes in ${esc(projectName())}.`} No keys are in a team file.</div>
    <div class="hint" id="team-needs" hidden></div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue" id="team-add">Add Team</button></div>
  </form>`, { plain: true });
  teamModel(key.id);
}

async function teamNeeds(keyId, model) {
  const key = app.keys.find((k) => k.id === keyId);
  if (key?.provider !== "ollama") return [];
  const { models } = await api("GET", `/api/keys/${keyId}/models`).catch(() => ({ models: [] }));
  const want = new Set(app.team.agents.map((a) => (a.provider === key.provider ? a.model : model)).filter(Boolean));
  return [...want].filter((m) => !models.includes(m));
}

async function showNeeds(keyId) {
  const box = document.getElementById("team-needs");
  const add = document.getElementById("team-add");
  if (!box) return;
  const need = await teamNeeds(keyId, $('input[name="model"]', sheet)?.value.trim());
  if ($('select[name="keyId"]', sheet)?.value !== keyId) return;
  const size = need.reduce((n, m) => n + (app.settings.models.find((x) => x.tag === m)?.size || 0), 0);
  const more = app.keys.find((k) => k.id === keyId)?.local ? setup() : 0;
  box.hidden = !need.length;
  box.textContent = need.length ? `Needs ${need.join(" and ")} on this computer${size ? `, about ${gbs(size + more)}${more ? " with Ollama" : ""}` : ""}. The download starts when you add the team.` : "";
  add.textContent = need.length ? "Add Team and Download" : "Add Team";
}

function teamModel(keyId) {
  const key = app.keys.find((k) => k.id === keyId);
  const box = $(".team-model", sheet);
  box.hidden = app.team.agents.every((a) => a.provider === key.provider);
  $('input[name="model"]', sheet).value = (starters[key.provider] || [])[0] || "";
  if (!box.hidden) loadModels(keyId);
  showNeeds(keyId);
}

function importSheet() {
  openSheet(`<h2>Import a Team</h2><p>Pick a .mun file someone shared with you. You see its agents before anything is added.</p>
  <form data-form="import"><input type="file" name="file" accept=".mun,application/json" aria-label="Team file"><div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button></div></form>`);
}

function mcpSheet() {
  openSheet(`<h2>Add an MCP Server</h2><p>Give the command that starts the server, or its URL. If a URL server needs you to sign in, mun opens your browser.</p>
  <form data-form="mcp">
    <label>Name</label><input name="name" placeholder="github" autocomplete="off" required>
    <label>Command or URL</label><input name="where" class="mono" placeholder="npx -y @modelcontextprotocol/server-github" autocomplete="off" required>
    <label>Settings</label><textarea name="env" rows="2" class="mono" placeholder="GITHUB_TOKEN=..."></textarea>
    <div class="hint">One NAME=value per line, passed to a command as environment variables. They stay on this computer in ~/.mun.</div>
    <label>Headers</label><textarea name="headers" rows="2" class="mono" placeholder="Authorization: Bearer ..."></textarea>
    <div class="hint">One Name: value per line, sent with every request to a URL server. Use this for servers that take an API key.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Add Server</button></div>
  </form>`);
}

async function routerModels(keyId) {
  const pick = $('form[data-form="router"] select[name="model"]', main);
  if (!pick) return;
  const typed = pick.form.elements.typed;
  pick.hidden = !keyId;
  typed.hidden = true;
  if (!keyId) return;
  pick.innerHTML = `<option value="">Loading…</option>`;
  const key = app.keys.find((k) => k.id === keyId);
  const { models } = await api("GET", `/api/keys/${keyId}/models`).catch(() => ({ models: [] }));
  const list = models.length ? models : (starters[key.provider] || []).slice();
  const r = app.settings.router;
  if (!list.length && key.provider === "custom") {
    pick.hidden = true;
    pick.innerHTML = "";
    typed.hidden = false;
    typed.value = r?.keyId === keyId ? r.model : "";
    return;
  }
  if (r?.keyId === keyId && r.model && !list.includes(r.model)) list.unshift(r.model);
  const want = r?.keyId === keyId ? r.model : list.find((m) => m.includes("granite")) || list[0];
  pick.innerHTML = list.length ? list.map((m) => `<option ${m === want ? "selected" : ""}>${esc(m)}</option>`).join("") : `<option value="">No models yet</option>`;
}

const setting = (b) => ["starting", "downloading", "pulling", "building"].includes(b.status);

function boxStep(b) {
  return {
    off: "Starting…",
    starting: app.box.system === "darwin" ? "Starting the Linux VM. The first time, this downloads about 1 GB…" : "Starting the box engine…",
    downloading: `Downloading Lima${b.pct == null ? "" : ` ${b.pct}%`}…`,
    pulling: "Downloading the box image…",
    building: "Building the screen. The first time takes a few minutes…",
  }[b.status];
}

function boxBar(b) {
  return `<div class="meter ${b.pct == null ? "busy" : ""}"><span style="width:${b.pct ?? 30}%"></span></div><div class="muted">${esc(boxStep(b) || "")}</div>`;
}

function boxHtml() {
  const b = app.box;
  if (!app.settings.boxes) return `<span class="muted">Off. Commands run on this computer and need your OK each time.</span>`;
  if (setting(b)) return `<div class="grow">${boxBar(b)}</div><button class="btn small" data-act="box-cancel">Cancel</button>`;
  const line = b.status === "ready" ? `Ready. ${b.boxes.length} box${b.boxes.length === 1 ? "" : "es"} running. Commands run without asking.` : b.status === "error" ? b.error : boxStep(b);
  return `<span class="grow ${b.status === "error" ? "danger" : ""}">${esc(line || "")}</span>${b.status === "error" ? `<button class="btn small" data-act="box-setup">Try Again</button>${boxReport(b)}` : ""}<a class="btn small" href="#/boxlog" aria-label="Log of the boxes">Log</a>`;
}

// dashboard
function dashPage() {
  return `<div class="page">
    <div class="head"><div><h1>Dashboard</h1><div class="sub">Everything in ${esc(projectName())}, and what needs you.</div></div></div>
    <div id="dash-needs"></div>
    <div class="stats" id="dash-stats"></div>
    <section class="group"><div class="group-head"><h2>Agents</h2></div><div class="list" id="dash-agents"></div></section>
    <section class="group" id="dash-screens-box"><div class="group-head"><h2>Screens</h2></div><div class="grid" id="dash-screens"></div></section>
    <section class="group"><div class="group-head"><h2>Chat</h2><a class="link" href="#/chat">Open Chat</a></div><div class="room dash-chat" id="dash-chat"></div></section>
    <div id="plug-panels"></div>
  </div>`;
}

function unanswered() {
  const told = new Set();
  const out = [];
  for (const m of here("chat").reverse()) {
    if (m.from === "user") told.add(m.to);
    else if (m.to === "user" && !m.quiet && !told.has(m.from) && !told.has("everyone")) out.push(m);
  }
  return out.reverse();
}

const WROTE = 50;

function needs() {
  const b = app.box;
  const out = app.requests.map((r) => `<div class="row"><span class="grow"><b>${esc(r.agent)}</b> ${esc(askLine(r))}</span><button class="btn blue small" data-act="review" ${aria(`Review ${r.agent}'s request`)}>Review</button></div>`);
  for (const a of here("agents")) {
    const go = (text) => out.push(`<a class="row" href="#/agent/${a.id}"><span class="grow"><b>${esc(a.name)}</b> ${esc(text)}</span><span class="chev" aria-hidden="true">›</span></a>`);
    if (a.status === "error") go(a.last ? `stopped with an error: ${a.last}` : "stopped with an error");
    if (a.status === "budget") go("is over its budget");
    if (a.held) go("is waiting for you to hand its screen back");
    const s = b.screens?.[a.id];
    if (a.screen && s?.stage === "error") go(`has a screen error: ${s.error}`);
  }
  for (const o of offersHere()) if (o.state === "open") out.push(`<a class="row" href="#/chat"><span class="grow"><b>${esc(agentById(o.agentId).name)}</b> has a rule for you: ${esc(o.text)}</span><span class="chev" aria-hidden="true">›</span></a>`);
  if (raceWaits()) out.push(`<a class="row" href="#/race"><span class="grow"><b>Race</b> is done. Pick the copy to keep.</span><span class="chev" aria-hidden="true">›</span></a>`);
  const wrote = unanswered();
  const older = Math.max(0, wrote.length - WROTE);
  if (older) out.push(`<a class="row" href="#/chat"><span class="grow muted">${older.toLocaleString("en-US")} older message${older === 1 ? "" : "s"}</span><span class="chev" aria-hidden="true">›</span></a>`);
  for (const m of wrote.slice(older)) out.push(`<a class="row" href="#/chat"><span class="grow"><b>${esc(m.from)}</b> wrote to you: ${esc(plain(m.text).slice(0, 140))}</span><span class="chev" aria-hidden="true">›</span></a>`);
  if (app.settings.boxes && b.status === "error") out.push(`<a class="row" href="#/boxlog"><span class="grow"><b>Boxes</b> ${esc(b.error)}</span><span class="chev" aria-hidden="true">›</span></a>`);
  return out.length ? `<section class="group"><div class="group-head"><h2>Needs You<span class="count">${out.length + Math.max(0, older - 1)}</span></h2></div><div class="list needs">${out.join("")}</div></section>` : `<div class="banner calm"><span>Nothing needs you right now.</span></div>`;
}

const ramOf = (a) => app.box.boxes?.find((x) => x.name.startsWith(`mun-${a.id}-`))?.size;

function dashStats() {
  const list = here("agents");
  const b = app.box;
  const tokens = list.reduce((n, a) => n + (a.spent ? a.spent.input + a.spent.output : 0), 0);
  const tile = (n, label) => `<div class="stat"><b>${n}</b><span>${label}</span></div>`;
  return [
    tile(`${list.filter((a) => ["working", "testing"].includes(doing(a))).length} of ${list.length}`, "Agents working"),
    tile(list.filter((a) => ["idle", "paused"].includes(doing(a)) || a.paused).length, "Idle or paused"),
    tile(total(list), `Spent · ${kilo(tokens)} tokens`),
    app.settings.boxes ? tile(gbs(b.used || 0), `RAM in ${b.boxes?.length || 0} box${b.boxes?.length === 1 ? "" : "es"}${b.vm ? ` · Linux VM ${gbs(b.vm)}` : ""}`) : tile("Off", "Boxes"),
  ].join("");
}

function dashAgent(a) {
  const ram = ramOf(a);
  return `<a class="row" href="#/agent/${a.id}"><span class="dot ${doing(a)}"></span><span class="grow"><b>${esc(a.name)}</b> <span class="muted mono">${esc(a.model)}</span><div class="muted one">${esc(a.last || a.role || "No activity yet")}</div></span><span class="muted">${ram ? `${gbs(ram)} RAM` : ""}</span><span class="muted">${spentLine(a)}</span>${pill(doing(a), a.until)}<span class="chev" aria-hidden="true">›</span></a>`;
}

function dashScreens() {
  const list = here("agents").filter((a) => a.screen && app.settings.boxes);
  $("#dash-screens-box", main).hidden = !list.length;
  const box = $("#dash-screens", main);
  const ids = list.map((a) => a.id).join();
  if (box.dataset.ids !== ids) {
    box.dataset.ids = ids;
    box.innerHTML = list.map((a) => `<div class="card mini go"><div class="top"><b><a class="open" href="#/agent/${a.id}">${esc(a.name)}</a></b>${pill(doing(a), a.until)}</div><div class="screen ${shown(a) ? "on" : ""}" data-id="${a.id}"><img alt="" src="/api/agents/${a.id}/screen?token=${token}"><div class="screen-state">${screenState(a)}</div><span class="screen-live">Live</span></div></div>`).join("");
  }
  paintScreen();
}

function paintDash() {
  if (app.view !== "dashboard") return;
  $("#dash-needs", main).innerHTML = needs();
  $("#dash-stats", main).innerHTML = dashStats();
  const list = here("agents");
  $("#dash-agents", main).innerHTML = list.length ? list.map(dashAgent).join("") : `<div class="row muted">No agents yet.</div>`;
  dashScreens();
  const chat = here("chat").slice(-8);
  $("#dash-chat", main).innerHTML = chat.length ? chat.map(chatHtml).join("") : `<div class="muted">No messages yet.</div>`;
}

// box log
function boxLogPage() {
  return `<div class="page">
    <div class="head"><div><h1>Box Log</h1><div class="sub">Setup steps, box commands and their output, and every try to connect a screen.</div></div><div class="tools"><button class="btn" data-act="copy-boxlog">Copy All</button></div></div>
    <div class="routes" id="boxlog"><div class="muted">Loading…</div></div>
  </div>`;
}

function boxLogHtml(e) {
  return `<div class="route"><div class="top"><span class="who"><b>${esc(e.kind)}</b></span><span class="muted">${new Date(e.at).toLocaleTimeString()}</span></div>
    <div class="said mono">${esc(e.text)}</div>${e.out ? `<pre>${esc(e.out)}</pre>` : ""}</div>`;
}

const boxLogText = () => app.boxlog.map((e) => `[${new Date(e.at).toLocaleTimeString()}] ${e.kind}: ${e.text}${e.out ? `\n${e.out}` : ""}`).join("\n\n");

function paintBoxLog() {
  const box = document.getElementById("boxlog");
  if (box) box.innerHTML = app.boxlog.length ? app.boxlog.slice().reverse().map(boxLogHtml).join("") : `<div class="empty"><h2>Nothing yet</h2><div>Box steps and commands show up here as they happen.</div></div>`;
}

async function loadBoxLog() {
  app.boxlog = (await api("GET", "/api/box/log")).log;
  paintBoxLog();
}

async function loadMemory() {
  const m = await api("GET", "/api/memory");
  const box = document.getElementById("memory");
  if (!box) return;
  const boxes = m.boxes.reduce((t, x) => t + x.size, 0);
  const used = m.mun + m.models.reduce((t, x) => t + x.size, 0) + m.vm + boxes;
  box.innerHTML = `<div class="grow"><div class="meter ${used > m.cap ? "over" : ""}"><span style="width:${Math.min(100, (used / m.cap) * 100)}%"></span></div><div class="muted">${gbs(used)} of ${gbs(m.cap)} · mun ${gbs(m.mun)}${m.vm ? ` · Linux VM ${gbs(m.vm)}` : ""}${m.boxes.length ? ` · ${m.boxes.length} box${m.boxes.length === 1 ? "" : "es"} ${gbs(boxes)}` : ""}${m.models.map((x) => ` · ${esc(x.name)} ${gbs(x.size)}`).join("")}</div></div>`;
}

// router page
function routerPage() {
  return `<div class="page">
    <div class="head"><div><h1>Router</h1><div class="sub">${routerName()}</div></div><div class="tools"><a class="btn" href="#/settings">Change</a></div></div>
    <div class="routes" id="routes"><div class="muted">Loading…</div></div>
  </div>`;
}

function routeHtml(e) {
  return `<div class="route"><div class="top"><span class="who"><b class="${tint(e.from)}">${esc(nick(e.from))}</b> to ${esc(nick(e.to))}</span><span class="muted">${e.model ? `${esc(e.model)}${e.ms ? ` · ${(e.ms / 1000).toFixed(1)}s` : ""} · ` : ""}${new Date(e.at).toLocaleTimeString()}</span></div>
    <div class="said">${esc(e.text)}</div>
    ${e.decisions.map((d) => `<div class="pick ${d.yes ? "yes" : ""}"><span class="mark">${d.yes ? "Steps in" : "Quiet"}</span><b>${esc(d.name)}</b><span class="muted">${esc(d.reason)}</span></div>`).join("")}
    ${e.error ? `<div class="pick"><span class="mark">No one</span><span class="muted">${esc(e.error)}</span></div>` : ""}
    ${e.raw ? `<details><summary>Raw answer</summary><pre>${esc(e.raw)}</pre></details>` : ""}</div>`;
}

async function loadRoutes() {
  app.routes = (await api("GET", "/api/router")).log;
  const box = document.getElementById("routes");
  if (box) box.innerHTML = app.routes.length ? app.routes.slice().reverse().map(routeHtml).join("") : `<div class="empty"><h2>No decisions yet</h2><div>They show up here when someone writes to everyone.</div></div>`;
}

const starters = { anthropic: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"], openai: [], gemini: [], ollama: [], chatgpt: [], claudecode: ["default"], codex: ["default"], openrouter: [], lmstudio: [], custom: [] };

function agentSheet(keyId, edit, tpl) {
  const from = tpl || edit;
  const last = here("agents").at(-1)?.keyId;
  const key = app.keys.find((k) => k.id === (from?.keyId || keyId || last)) || cloud()[0] || app.keys[0];
  const free = tpl && !here("agents").some((a) => a.name.toLowerCase() === tpl.name.toLowerCase()) ? tpl.name : "";
  openSheet(`<h2>${edit ? "Edit Agent" : "New Agent"}</h2><p>${edit ? "Changes apply from its next step." : "It gets its own folder and asks you before going outside it."}</p>
  <form data-form="${edit ? "edit" : "agent"}">${edit ? `<input type="hidden" name="id" value="${edit.id}">` : ""}
    ${!edit && app.templates.length ? `<label>Start from</label><select name="tpl"><option value="">Blank</option>${app.templates.map((t) => `<option value="${t.id}" ${t.id === tpl?.id ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select>` : ""}
    <label>API key or app</label><select name="keyId">${app.keys.map((k) => `<option value="${k.id}" ${k.id === key.id ? "selected" : ""}>${keyName(k)}</option>`).join("")}</select>
    <div class="hint" id="app-note" hidden></div>
    ${edit ? "" : `<div class="hint">${keyLinks()}</div>`}
    ${edit ? "" : `<label>Name</label><input name="name" placeholder="planner" autocomplete="off" value="${esc(free)}">`}
    <label>Model</label><input name="model" list="models" autocomplete="off" value="${esc(from?.model || (starters[key.provider] || [])[0] || "")}" placeholder="Loading models…"><datalist id="models"></datalist>
    <div class="hint" id="model-score" hidden></div>
    <label>Role</label><textarea name="role" rows="3" placeholder="What this agent is for">${esc(from?.role || "")}</textarea>
    <details class="extra" ${edit || tpl?.extra ? "open" : ""}><summary>More options<span class="set"></span></summary>
    <label>Thinking</label><select name="think">${Object.entries(thinks).map(([v, t]) => `<option value="${v}" ${v === (from?.think || "medium") ? "selected" : ""}>${t}</option>`).join("")}</select>
    <div class="hint">Less thinking costs less and answers faster. A model that can't turn thinking off uses its lowest level.</div>
    <div id="cheap"><label>Cheap model for easy steps</label><input name="cheap" list="models" autocomplete="off" value="${esc(from?.cheap || "")}" placeholder="Off">
    <div class="hint">When set, the main model reads each new message and fixes failed steps, and this model does the follow-up steps in between with low thinking. It has to be on the same key, like a Haiku next to an Opus, or a small local model next to a big one.</div></div>
    <label>Budget</label><div class="money"><span>$</span><input name="cap" type="number" min="0" step="0.5" value="${from?.cap || ""}" placeholder="No cap"></div>
    <div class="hint">It stops when it has spent this much in total, and warns you at 80%. Free and local models cost $0.</div>
    <label>Folder</label><div class="pick"><input name="folder" autocomplete="off" value="${esc(from?.folder || "")}" placeholder="New folder in ~/.mun/sandboxes">${window.mun ? `<button type="button" class="btn" data-act="pick-folder">Choose…</button>` : ""}</div>
    <div class="hint">${edit ? "Moving it doesn't copy files over." : "Leave empty and mun makes one. The agent works freely inside it."}</div>
    ${edit?.git ? `<div class="hint">Works on the branch <span class="mono">${esc(edit.git.branch)}</span> of <span class="mono">${esc(edit.git.repo)}</span>.</div>` : `<label>Git repo</label><input name="repo" autocomplete="off" placeholder="Optional, like ~/code/myapp">
    <div class="hint">mun gives the agent its own branch, mun/name, in a separate copy of the repo, and commits after each change. You merge it from its side panel. This replaces the folder above.</div>`}
    <label class="check"><input type="checkbox" name="lead" ${edit?.lead || (!edit && !here("agents").length) ? "checked" : ""}>Lead</label>
    <div class="hint">The router sends the lead messages to everyone only when it's unclear whose part they are, so the lead doesn't spend tokens on every message.</div>
    <label class="check"><input type="checkbox" name="screen" ${from?.screen ? "checked" : ""}>Screen</label>
    <div class="hint">Gives it a Linux desktop in its box that you can watch and take over. ${app.settings.boxes ? "" : "Turn on boxes in Settings first. "}It needs a model that reads images, like Claude, GPT or Gemini. Each screenshot it reads costs about 900 tokens, so screen work costs more than files and commands. With Full access on, its commands run on this computer, but its screen still stays in its box.</div>
    ${app.mcp.length ? `<label>MCP servers</label><div class="checks">${app.mcp.map((s) => `<label class="check"><input type="checkbox" name="mcp" value="${s.id}" ${from?.mcp?.includes(s.id) ? "checked" : ""}>${esc(s.name)}</label>`).join("")}</div>` : ""}
    <label class="check"><input type="checkbox" name="plan" ${from?.plan ? "checked" : ""}>Plan first</label>
    <div class="hint">Before it changes anything, it shows you its plan and waits for your OK.</div>
    <label class="check danger"><input type="checkbox" name="full" ${from?.full ? "checked" : ""}>Full access</label>
    <div class="hint danger">It runs any command and reaches any file or site on this computer without asking. Only turn this on for an agent you trust.</div>
    </details>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">${edit ? "Save" : "Create Agent"}</button></div>
  </form>`);
  if (tpl?.lead !== undefined) $('input[name="lead"]', sheet).checked = tpl.lead;
  if (tpl?.repo) $('input[name="repo"]', sheet).value = tpl.repo;
  paintExtra();
  appNote(key.id);
  loadModels(key.id);
  loadScores().catch(() => {});
}

// what is set under More options still shows when it's closed
function paintExtra() {
  const box = $(".extra .set", sheet);
  if (!box) return;
  const f = box.closest("form").elements;
  const on = [];
  if (f.think.value !== "medium") on.push(`Thinking ${thinks[f.think.value]}`);
  for (const [k, name] of [["cheap", "Cheap model"], ["cap", "Budget"], ["folder", "Folder"], ["repo", "Git repo"]]) if (f[k]?.value.trim() && !f[k].closest("#cheap[hidden]")) on.push(name);
  if (f.lead.checked !== f.lead.defaultChecked) on.push(f.lead.checked ? "Lead" : "Not the lead");
  if (f.screen.checked) on.push("Screen");
  if ($('input[name="mcp"]:checked', sheet)) on.push("MCP servers");
  if (f.plan.checked) on.push("Plan first");
  box.innerHTML = [...on.map(esc), ...(f.full.checked ? [`<b class="red">Full access</b>`] : [])].join(", ");
}

document.addEventListener("input", paintExtra);
// the browser can't point at a wrong value in a closed part, so Create did nothing
document.addEventListener("invalid", (ev) => {
  const box = ev.target.closest(".extra");
  if (box) box.open = true;
}, true);

function appNote(keyId) {
  const box = $("#app-note", sheet);
  if (!box) return;
  const key = app.keys.find((k) => k.id === keyId);
  const ready = app.clis[keyId]?.status === "ready";
  box.hidden = !key?.app;
  $("#cheap", sheet).hidden = !!key?.app;
  paintExtra();
  if (!key?.app) return;
  box.classList.toggle("danger", !ready && app.clis[keyId]?.status !== "unknown");
  box.innerHTML = ready
    ? `Runs the ${esc(key.label)} you have, with ${app.clis[keyId].plan === false ? "its own API key" : "its own sign-in and plan"}. It gets mun's tools in place of its own, so its folder and your asks hold.`
    : `${esc(appLine(keyId))} <button type="button" class="link" data-act="check-apps">Check Again</button>`;
}

async function loadModels(keyId) {
  const list = $("#models", sheet);
  const input = $('input[name="model"]', sheet);
  if (!list) return;
  const key = app.keys.find((k) => k.id === keyId);
  list.innerHTML = (starters[key.provider] || []).map((m) => `<option value="${m}">`).join("");
  try {
    const { models, best } = await api("GET", `/api/keys/${keyId}/models`);
    if ($("#models", sheet) !== list) return;
    if (best && !input.value) input.value = best;
    list.innerHTML = models.map((m) => `<option value="${esc(m)}">`).join("");
    input.placeholder = models.length ? "Pick or type a model" : key.local ? "None yet, get one in Local Models" : "Type a model name";
    paintScore();
  } catch (err) {
    input.placeholder = "Type a model name";
    showErr(`Couldn't load models: ${err.message}`);
  }
}

function showErr(text, form) {
  const e = (form && $(".err", form)) || $(".err", sheet);
  if (!e) return toast(text);
  e.textContent = text;
  e.hidden = false;
}

const whyField = (label) => `<label for="ask-why">${label}</label><input id="ask-why" maxlength="500" autocomplete="off" placeholder="Optional">`;

function showRequest() {
  const was = asking();
  if (was === "sure") return;
  if (was && !app.requests.some((r) => r.id === was)) closeAsk();
  const r = app.requests[0] && unhide(app.requests[0]);
  if (asking()) return;
  if (!r || !sheet.hidden) return was && handBack();
  const on = document.activeElement;
  if (on !== document.body) keep(on);
  if (inText()) say(`${r.agent} ${askLine(r)}. Press Tab to answer.`, true);
  if (r.kind === "plan") {
    openAsk(r.id, `<h2 id="ask-title">${esc(r.agent)} has a plan</h2><p>It waits until you say go ahead.</p><div class="plan md">${md(r.detail)}</div>
    ${whyField("If not yet, say what to change")}
    <div class="actions" data-req="${r.id}"><button class="btn" data-act="answer" data-c="deny">Not Yet</button><button class="btn blue" data-act="answer" data-c="once">Go Ahead</button></div>`, { click: pickAsk, keydown: askKey }, !inText());
    return;
  }
  if (r.guide) {
    const text = r.guide.lines ? r.guide.lines.map((l) => `<div class="${{ "+": "add", "-": "del" }[l.t] || ""}">${esc(l.text) || "&nbsp;"}</div>`).join("") : esc(r.detail);
    openAsk(r.id, `<h2 id="ask-title">${esc(r.agent)} ${esc(askLine(r))}</h2><p>The file is part of the project, and anyone who can change the project can write in it. Read it first.</p>
    <dl><dt>Project</dt><dd class="mono">${esc(r.guide.at)}</dd></dl>
    ${guideNotes(r).map((l) => `<div class="warn">${esc(l)}</div>`).join("")}
    <div class="guide mono" tabindex="0" role="region" aria-label="${esc(r.target)}">${text}</div>
    <div class="muted">If you allow it, every agent in this project gets this text and works by it. It can't give them access or skip an ask. mun asks again when the file changes.</div>
    <div class="actions" data-req="${r.id}"><button class="btn" data-act="answer" data-c="off">Turn Off Here</button><button class="btn" data-act="answer" data-c="deny">Don't Use</button><button class="btn blue" data-act="answer" data-c="once">Allow</button></div>`, { click: pickAsk, keydown: askKey }, !inText());
    return;
  }
  const what = { web: "Website", command: "Command", path: "Path", open: "Sites", helper: "Covers", mcp: "Tool", text: "Tool" }[r.kind] || "What";
  openAsk(r.id, `<h2 id="ask-title">${esc(r.agent)} ${esc(askLine(r))}</h2><p>${r.test ? `Your test runs the code ${esc(r.agent)} just wrote.` : "It's paused until you answer."}</p>
  <dl><dt>${what}</dt><dd class="mono">${esc(r.target)}</dd>${r.kind === "web" && r.detail ? `<dt>URL</dt><dd class="mono">${esc(r.detail)}</dd>` : ""}${["mcp", "text"].includes(r.kind) ? `<dt>Input</dt><dd class="mono">${esc(r.detail)}</dd>` : ""}${r.kind === "open" ? `<dt>Links</dt><dd class="mono">${r.detail.split("\n").map(esc).join("<br>")}</dd>` : ""}${r.test ? "" : `<dt>Reason</dt><dd>${esc(r.reason || "No reason given")}</dd>`}${r.rule ? `<dt>Your rule</dt><dd>Ask first: ${ruleText(r.rule)}</dd>` : ""}<dt>Agent</dt><dd>${esc(r.agent)}${r.race ? ", in the race" : ""}</dd></dl>
  ${r.kind === "command" ? `<div class="warn">${r.act ? "Its box is still setting up, so this runs on this computer, not in the box. " : ""}Commands run with your user's access, so they can reach outside the folder.</div>` : ""}
  ${r.again ? `<div class="warn">You always allow this, but what it runs in package.json changed since then, so mun asks again.</div>` : ""}
  ${r.test && r.detail ? `<div class="warn">${esc(r.detail)}</div>` : ""}
  ${r.test ? `<div class="muted">${r.race ? "" : "mun asks before each try. "}Allow Always also lets ${esc(r.agent)} run this command itself without asking.</div>` : ""}
  ${r.kind === "helper" ? `<div class="muted">The helper uses the same API key and model, so it spends from the same account. Allow Always lets ${esc(r.agent)} make more without asking.</div>` : ""}
  ${r.kind === "text" ? `<div class="warn">Local models can copy a tool call from a page or file they read. Check that you expected this one.</div>` : ""}
  ${r.git ? `<div class="warn">Git can run code from these files the next time you use it in this folder.</div>` : ""}
  ${r.kind === "path" && !r.rule ? `<div class="muted">Allow always covers this path and everything inside it, for ${esc(r.agent)} only.</div>` : ""}
  ${r.test ? "" : whyField("If you deny, say why")}
  <div class="actions" data-req="${r.id}"><button class="btn" data-act="answer" data-c="deny">Deny</button>${r.rule ? "" : `<button class="btn" data-act="answer" data-c="always">Allow Always</button>`}<button class="btn blue" data-act="answer" data-c="once">Allow Once</button></div>`, { click: pickAsk, keydown: askKey }, !inText());
}

async function copy(el) {
  const was = el.textContent;
  await el.ownerDocument.defaultView.navigator.clipboard.writeText(el.dataset.text ?? el.nextElementSibling.textContent);
  el.textContent = "Copied";
  setTimeout(() => (el.textContent = was), 1200);
}

function askKey(ev) {
  if (palKey(ev) || ev.key !== "Enter" || ev.isComposing || ev.repeat || ev.target.id !== "ask-why") return;
  if (ev.target.value.trim()) ev.target.ownerDocument.querySelector('[data-c="deny"]').click();
}

async function pickAsk(ev) {
  const el = ev.target.closest("[data-act]");
  if (el?.dataset.act === "copy") return copy(el);
  if (el?.dataset.act !== "answer") return;
  await api("POST", `/api/requests/${el.parentElement.dataset.req}`, { choice: el.dataset.c, why: el.ownerDocument.getElementById("ask-why")?.value }).catch((err) => toast(err.message));
}

// router
function render() {
  const hash = location.hash.slice(2) || "agents";
  stopPlay();
  const moved = app.view && app.view !== hash;
  app.view = hash;
  if (moved) main.scrollTop = 0;
  if (moved) app.rows = PAGE;
  app.live = null;
  app.find = "";
  app.tray = [];
  if (hash.startsWith("agent/") && hash.endsWith("/changes")) {
    const id = hash.split("/")[1];
    main.innerHTML = changesPage(id);
    if (agentById(id)) loadChanges(id).catch((e) => toast(e.message));
  } else if (hash.startsWith("agent/") && hash.endsWith("/branch")) {
    const id = hash.split("/")[1];
    main.innerHTML = branchPage(id);
    if (agentById(id)?.git) loadBranch(id).catch((e) => toast(e.message));
  } else if (hash.startsWith("agent/") && hash.endsWith("/replay")) {
    const id = hash.split("/")[1];
    main.innerHTML = replayPage(id);
    if (agentById(id)) loadReplay(id).catch((e) => toast(e.message));
  } else if (hash.startsWith("agent/") && hash.endsWith("/log")) {
    const id = hash.split("/")[1];
    main.innerHTML = logPage(id);
    if (agentById(id)) loadLog(id).catch((e) => toast(e.message));
  } else if (hash.startsWith("agent/")) {
    const id = hash.split("/")[1];
    main.innerHTML = livePage(id);
    if (agentById(id)) loadLive(id).catch((e) => toast(e.message));
  } else if (hash === "chat") {
    main.innerHTML = chatPage();
    paintDemo();
    paintBusy();
    fillStarter();
    scrollEnd(true);
  } else if (hash === "race") {
    main.innerHTML = racePage();
    loadRace().catch((e) => toast(e.message));
  } else if (hash === "debate") {
    main.innerHTML = debatePage();
    scrollEnd(true);
    loadDebate().catch((e) => toast(e.message));
  } else if (hash === "dashboard") {
    main.innerHTML = dashPage();
    paintDash();
  } else if (hash === "tasks") main.innerHTML = tasksPage();
  else if (hash === "rules") {
    main.innerHTML = rulesPage();
    loadRules().catch((e) => toast(e.message));
  } else if (hash === "scores") {
    main.innerHTML = scoresPage();
    loadScores().catch((e) => toast(e.message));
  } else if (hash === "plugins") {
    main.innerHTML = shelfPage();
    loadShelf().catch((e) => toast(e.message));
  } else if (hash === "projects") main.innerHTML = projectsPage();
  else if (hash === "keys") {
    main.innerHTML = keysPage();
    for (const k of app.keys) if (k.provider === "ollama" && !k.local) loadOllama(k.id);
  } else if (hash === "local") {
    main.innerHTML = localPage();
    loadOllama("local");
  } else if (hash === "settings") {
    main.innerHTML = settingsPage();
    routerModels(app.settings.router?.keyId);
    loadMemory().catch((e) => toast(e.message));
  } else if (hash === "router") {
    main.innerHTML = routerPage();
    loadRoutes().catch((e) => toast(e.message));
  } else if (hash.startsWith("p/")) plugPage(hash);
  else if (hash === "boxlog") {
    main.innerHTML = boxLogPage();
    loadBoxLog().catch((e) => toast(e.message));
  }
  else {
    main.innerHTML = agentsPage();
    graniteBanner().catch(() => {});
  }
  paintPanels(hash);
  side();
  if (hash === "debate" || hash === "race") label(main);
  const h = $("h1", main);
  document.title = h ? `${($("[data-agent]", h) || h).textContent} · mun` : "mun";
  if (moved && sheet.hidden) focusPage();
}

function rerender() {
  if (app.view === "dashboard") dashSoon(), side();
  else if (!/^(agent\/|p\/)/.test(app.view || "") && !["chat", "debate", "race", "rules", "scores", "plugins"].includes(app.view)) render();
  else side();
}

// live updates
const ROWS = 600;
const due = new Map();
let drawing = 0;
let took = 0;

// every new word drew the whole thought again, and a long one froze the window for seconds
function drawSoon(key, draw) {
  due.set(key, draw);
  drawing ||= setTimeout(() => {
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

function drawText(n) {
  const text = app.live?.raw.get(n);
  const el = text !== undefined && $(`#feed > .ev-think[data-n="${n}"], #feed > .ev-text[data-n="${n}"]`, main);
  if (!el || el.open === false) return;
  const stick = atEnd();
  (el.querySelector(".body") || el).innerHTML = md(text);
  scrollEnd(stick);
}

document.addEventListener("toggle", (ev) => {
  if (ev.target.matches?.(".ev-think") && ev.target.open) drawText(Number(ev.target.dataset.n));
}, true);

const dashSoon = () => app.view === "dashboard" && drawSoon("dash", paintDash);

function feedLive(p) {
  if (p.op === "event") {
    if (!app.live || app.live.id !== p.event.agentId) return;
    document.getElementById("hint")?.remove();
    const html = eventHtml(p.event);
    const old = [...main.querySelectorAll(`#feed > [data-n="${p.event.n}"]`)].at(-1);
    const stick = atEnd() || (!old && p.event.type === "msg" && p.event.from === "user" && p.event.dir !== "out");
    app.live.raw.delete(p.event.n);
    if (old) {
      const open = old.open || !!p.event.why;
      old.insertAdjacentHTML("afterend", html);
      old.nextElementSibling.open = open;
      old.remove();
    } else document.getElementById("feed").insertAdjacentHTML("beforeend", html);
    const feed = document.getElementById("feed");
    if (stick && feed.children.length > ROWS + 100) while (feed.children.length > ROWS) feed.firstChild.remove();
    return scrollEnd(stick);
  }
  if (p.op === "delta") {
    if (!app.live || app.live.id !== p.agentId) return;
    const { raw, events } = app.live;
    raw.set(p.n, (raw.get(p.n) ?? events.find((e) => e.n === p.n)?.text ?? "").slice(0, p.at) + p.text);
    return drawSoon(`feed ${p.n}`, () => drawText(p.n));
  }
}

function onEvent(p) {
  for (const h of [...plug.hears]) if (h.op === p.op || h.op === "*") try {
    h.fn(p);
  } catch {}
  if (p.op === "toast") return toast(p.text);
  if (p.op === "plugins") {
    app.plugins = p.plugins;
    return api("GET", "/api/state").then(async (s) => {
      Object.assign(names, s.names);
      app.providers = s.providers;
      await loadPlugins();
      paintShelf();
      if (["settings", "dashboard"].includes(app.view) || /^(p\/|agent\/\w+$)/.test(app.view || "")) render();
    });
  }
  if (p.op === "rules") {
    const news = p.offers.filter((o) => o.state === "open" && !app.offers.some((x) => x.id === o.id));
    Object.assign(app, { rules: p.rules, offers: p.offers });
    for (const o of news.filter((o) => offersHere().includes(o))) {
      born.set(o.id, Date.now());
      say(`${agentById(o.agentId).name} has a rule for you: ${o.text}`);
    }
    paintOffers(news.filter((o) => offersHere().includes(o)));
    const box = document.getElementById("said");
    if (box) box.innerHTML = saidHtml(app.live?.id || app.view.split("/")[1]);
    if (app.view === "rules") loadRules().catch(() => {});
    dashSoon();
    return side();
  }
  if (p.op === "race") {
    const old = raceNow();
    app.races = app.races.filter((x) => x.id !== p.race.id).concat(p.race).sort((a, b) => a.at - b.at);
    if (inHere(p.race)) p.race.lanes.forEach((l, i) => {
      const was = old?.id === p.race.id && old.lanes[i].state;
      if (p.race.status === "open" && was === "running" && l.state !== was) say(`${l.name}: ${laneWords[l.state]}`);
      const ran = old?.id === p.race.id && old.lanes[i].test?.state;
      if (p.race.status === "open" && ran === "running" && l.test?.how) say(`${l.name}'s test: ${testWords[l.test.state]}`);
    });
    paintRace(old);
    dashSoon();
    return side();
  }
  if (p.op === "scores") return app.view === "scores" && loadScores().catch(() => {});
  if (p.op === "agent" && p.agent.race) {
    const r = app.races.find((r) => r.id === p.agent.race);
    const i = r?.status === "open" ? r.lanes.findIndex((l) => l.id === p.agent.id) : -1;
    if (i < 0) return;
    const l = r.lanes[i];
    const on = p.agent.status === "working" && !p.agent.line;
    if (on && !l.since) l.since = Date.now();
    if (!on && l.since) Object.assign(l, { ms: l.ms + Date.now() - l.since, since: 0 });
    Object.assign(l, { spent: p.agent.spent, now: { status: p.agent.status, line: p.agent.line, until: p.agent.until } });
    const box = app.view === "race" && raceNow() === r && !app.newRace && $(`.lane[data-lane="${i}"]`, main);
    if (!box) return;
    $(".lane-pill", box).innerHTML = lanePill(l);
    $(".lane-nums", box).innerHTML = laneNums(l);
    return;
  }
  if (p.op === "agent") {
    const i = app.agents.findIndex((a) => a.id === p.agent.id);
    if (["error", "budget", "limit"].includes(p.agent.status) && app.agents[i]?.status !== p.agent.status) say(`${p.agent.name}: ${words[p.agent.status]}`);
    if (i < 0) app.agents.push(p.agent);
    else app.agents[i] = p.agent;
    if (app.view === "agent/" + p.agent.id) {
      const box = document.getElementById("live-pill");
      if (box) box.innerHTML = pill(doing(p.agent), p.agent.until);
      const ctl = $(`[data-ctl="${p.agent.id}"]`, main);
      if (ctl) ctl.innerHTML = controls(p.agent);
      const sc = main.querySelectorAll(".screen-ctl");
      if (sc.length) {
        for (const el of sc) el.innerHTML = screenCtl(p.agent);
        $(".screen", main).classList.toggle("held", p.agent.held);
        document.getElementById("screen-note").innerHTML = screenNote(p.agent);
      }
    }
    paintCmp();
    paintBusy();
    return rerender();
  }
  if (p.op === "usage") {
    const k = app.keys.find((x) => x.id === p.keyId);
    if (!k) return;
    k.usage = p.usage;
    const el = $(`[data-usage="${k.id}"]`, main);
    if (el) el.textContent = usageLine(k);
    return;
  }
  if (p.op === "signin") {
    if (p.error) return toast(`ChatGPT sign-in didn't finish: ${p.error}`);
    refresh().then(() => {
      const next = p.key.plan && backTo();
      render();
      if (next) next(p.key.id);
    });
    return toast(p.key.plan ? `Signed in to ChatGPT as ${p.key.label}` : "Signed in, but plan usage wasn't shared");
  }
  if (p.op === "clis") {
    const had = cloud().length;
    app.clis = p.clis;
    appNote($('select[name="keyId"]', sheet)?.value);
    if (app.view === "keys" || (app.view === "agents" && !here("agents").length && cloud().length !== had)) render();
    return;
  }
  if (p.op === "budget") return toast(p.text);
  if (p.op === "spend") {
    const a = agentById(p.agentId);
    if (!a) return laneSpend(p);
    a.spent = p.spend.total;
    const el = $(`[data-spent="${a.id}"]`, main);
    if (el) el.textContent = spentLine(a);
    if (app.view === "agent/" + a.id) showSpend(a, p.spend);
    return dashSoon();
  }
  if (p.op === "demo") {
    app.demo = p.demo?.status === "ready" ? null : p.demo;
    paintDemo();
    if (p.demo?.status !== "ready") return;
    app.starter = p.demo.project;
    fillStarter();
    return toast("The demo team is ready");
  }
  if (p.op === "pull") {
    app.pulls[`${p.keyId} ${p.model}`] = p;
    if (p.keyId === "local" && p.model === app.demo?.model) paintDemo();
    if (p.error) toast(p.error);
    if (app.view === "keys" || app.view === "local") loadOllama(p.keyId);
    return;
  }
  if (p.op === "boxlog") {
    if (app.view !== "boxlog" || !app.boxlog) return;
    app.boxlog.push(p.entry);
    if (app.boxlog.length > 400) app.boxlog.shift();
    return paintBoxLog();
  }
  if (p.op === "box") {
    app.box = p.box;
    const row = document.getElementById("box");
    if (row) row.innerHTML = boxHtml();
    for (const w of document.querySelectorAll(".box-wait")) w.innerHTML = setting(p.box) ? boxBar(p.box) : "";
    paintScreen();
    dashSoon();
    if (p.box.status === "ready") retryScreen();
    return;
  }
  if (p.op === "local") {
    const was = app.local.status;
    app.local = p.local;
    const box = document.getElementById("runtime");
    if (box) box.innerHTML = runtimeHtml();
    if (app.view === "local" && was !== p.local.status && ["running", "outside"].includes(p.local.status)) loadOllama("local");
    if (app.demo) paintDemo();
    return;
  }
  if (p.op === "routing") {
    if (p.project !== app.project) return;
    app.routing[p.on ? "add" : "delete"](p.id);
    return paintBusy();
  }
  if (p.op === "route") {
    if (!app.routes) return;
    app.routes.push(p.entry);
    const box = document.getElementById("routes");
    if (!box) return;
    if (app.routes.length === 1) box.innerHTML = "";
    box.insertAdjacentHTML("afterbegin", routeHtml(p.entry));
    trim(app.routes, box);
    return;
  }
  if (p.op === "goal") {
    app.goals = app.goals.filter((g) => g.agentId !== p.goal.agentId).concat(p.goal);
    return paintGoal(p.goal);
  }
  if (p.op === "removed") {
    app.agents = app.agents.filter((a) => a.id !== p.agentId);
    app.goals = app.goals.filter((g) => g.agentId !== p.agentId);
    paintBusy();
    return app.view === "agent/" + p.agentId ? (location.hash = "#/agents") : rerender();
  }
  if (p.op === "event" || p.op === "delta") {
    missed?.push(p);
    if (app.view === "debate") return debateLive(p);
    if (app.view === "race") return raceLive(p);
    return feedLive(p);
  }
  if (p.op === "log") {
    if (app.view !== `agent/${p.agentId}/log` || !app.logs) return;
    app.logs.push(p.entry);
    if (!found(p.entry, app.find)) return;
    const box = document.getElementById("log");
    if (!box.querySelector(".logrow")) box.innerHTML = "";
    box.insertAdjacentHTML("afterbegin", logHtml(p.entry));
    trim(app.logs, box);
    return;
  }
  if (p.op === "comments") return lines.hear(p);
  if (p.op === "changes") {
    lines.stale(p.agentId);
    if (app.view === `agent/${p.agentId}` || app.view === `agent/${p.agentId}/changes`) loadChanges(p.agentId);
    return;
  }
  if (p.op === "files") {
    if (app.live?.id === p.agentId) refreshFiles(p.agentId);
    return;
  }
  if (p.op === "pr") {
    if (app.live?.id !== p.agentId) toast(`${p.name}'s pull request: ${p.text}`);
    return;
  }
  if (p.op === "git") {
    if (app.view === `agent/${p.agentId}/branch`) loadBranch(p.agentId).catch((e) => toast(e.message));
    if (app.live?.id === p.agentId) loadGit(p.agentId);
    return;
  }
  if (p.op === "mcp") {
    app.mcp = p.servers;
    const box = document.getElementById("mcp");
    if (box) box.innerHTML = mcpHtml();
    return;
  }
  if (p.op === "bridge") {
    app.bridge = p.bridge;
    const box = document.getElementById("bridge");
    if (box) box.innerHTML = bridgeHtml();
    return;
  }
  if (p.op === "triggers") {
    if (app.live?.id === p.agentId) document.getElementById("triggers").innerHTML = triggersHtml(p.triggers);
    return;
  }
  if (p.op === "schedules") {
    if (app.live?.id === p.agentId) document.getElementById("schedules").innerHTML = schedulesHtml(p.schedules);
    return;
  }
  if (p.op === "guide") {
    if (app.live) loadGuide(app.live.id).catch(() => {});
    if (app.view === "rules") loadRules().catch(() => {});
    return;
  }
  if (p.op === "memory") {
    if (app.live?.id === p.agentId) document.getElementById("notes").innerHTML = notesHtml(p.notes);
    return;
  }
  if (p.op === "cleared") {
    if (app.live?.id === p.agentId) loadLive(p.agentId);
    return;
  }
  if (p.op === "task" || p.op === "task-removed") {
    app.tasks = app.tasks.filter((t) => t.id !== (p.task?.id || p.id));
    if (p.task) app.tasks.push(p.task);
    if (app.view === "tasks") render();
    else side();
    return;
  }
  if (p.op === "chat") {
    if (app.chat.some((m) => m.id === p.msg.id)) return;
    app.chat.push(p.msg);
    if (p.msg.from !== "user" && ["user", "everyone"].includes(p.msg.to) && inHere(p.msg)) say(`${p.msg.from}: ${plain(p.msg.text).slice(0, 300)}`);
    const id = p.msg.project || "main";
    if (p.msg.from === "user" && app.seen[id] !== undefined) app.seen[id]++;
    const grid = p.msg.re && document.querySelector(`#room .cmp[data-cmp="${p.msg.re}"]`);
    const stick = app.view === "chat" && (atEnd() || p.msg.from === "user");
    if (app.view === "chat" && grid) {
      grid.outerHTML = cmpHtml(app.chat.find((x) => x.id === p.msg.re));
      scrollEnd(stick);
    } else if (app.view === "chat" && inHere(p.msg) && found([p.msg.from, p.msg.to, p.msg.text], app.find)) {
      const room = document.getElementById("room");
      const chat = here("chat").length;
      if (room.querySelector(".empty")) room.innerHTML = "";
      room.insertAdjacentHTML("beforeend", chatHtml(p.msg));
      if (stick && room.children.length > app.rows + 100) showChat();
      app.seen[app.project] = chat;
      scrollEnd(stick);
    }
    dashSoon();
    return side();
  }
  if (p.op === "debate") {
    const d = debateNow();
    const turn = d?.id === p.debate.id && d.turn !== p.debate.turn;
    app.debates = app.debates.filter((x) => x.id !== p.debate.id).concat(p.debate);
    if (app.view !== "debate" || !inHere(p.debate)) return;
    if (turn || !d || d.status !== p.debate.status) app.dlive = {};
    if (!d || d.status !== p.debate.status) return render();
    return paintDebate();
  }
  if (p.op === "projects") {
    const moved = p.project !== app.project;
    Object.assign(app, { projects: p.projects, project: p.project });
    if (moved) app.routing.clear();
    return moved ? render() : rerender();
  }
  if (p.op === "request") {
    if (app.requests.some((r) => r.id === p.request.id)) return;
    app.requests.push(p.request);
    if (!sheet.hidden) say(`${p.request.agent} ${askLine(p.request)}`, true);
    showRequest();
    return rerender();
  }
  if (p.op === "answered") {
    app.requests = app.requests.filter((r) => r.id !== p.id);
    showRequest();
    if (app.live) api("GET", `/api/agents/${app.live.id}/files`).then((d) => {
      const box = document.getElementById("rules");
      if (app.live && box) box.innerHTML = rulesHtml(d.rules);
    });
    if (app.view === "rules") loadRules().catch(() => {});
    return rerender();
  }
}

const pile = [];
let loads = 0;

async function refresh() {
  loads++;
  try {
    Object.assign(app, await api("GET", "/api/state"));
  } finally {
    if (!--loads) pile.splice(0).forEach(onEvent);
  }
}

function connect(on) {
  return new Promise((ok, fail) => {
    const src = new EventSource(`/api/events?token=${token}`);
    let open = false;
    src.onopen = () => {
      open = true;
      ok(src);
    };
    src.onmessage = (m) => on(JSON.parse(m.data));
    src.onerror = () => {
      src.close();
      open ? setTimeout(again, 2000) : api("GET", "/api/state").then(() => fail(new Error("mun isn't answering.")), fail);
    };
  });
}

// one failed try after sleep or a restart left the window frozen on old news
async function again() {
  try {
    await boot();
  } catch (err) {
    if (err.message === "Reload the page.") return toast(err.message);
    setTimeout(again, 2000);
  }
}

async function boot() {
  const early = [];
  let hear = (p) => early.push(p);
  const src = await connect((p) => hear(p));
  const s = await api("GET", "/api/state").catch((err) => {
    src.close();
    throw err;
  });
  Object.assign(app, s);
  app.routing.clear();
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
  showRequest();
  hear = (p) => (loads ? pile.push(p) : onEvent(p));
  early.forEach(onEvent);
  if (Object.values(app.clis).some((c) => c.status === "unknown")) api("POST", "/api/clis").catch(() => {});
}

// input
document.addEventListener("click", async (ev) => {
  if (sheet.dataset.pal) {
    const row = ev.target.closest("[data-pal]");
    if (row) return runPalette(+row.dataset.pal);
    if (ev.target === sheet) return closePalette();
    return;
  }
  const el = ev.target.closest("[data-act]");
  if (ev.target.closest("#menu")) closeMenu();
  const seg = ev.target.closest(".seg[data-seg] button");
  if (seg) {
    seg.parentElement.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.classList.toggle("on", b === seg)));
    $(`input[name="${seg.parentElement.dataset.seg}"]`, sheet).value = seg.dataset.v;
    if (seg.closest("form")?.dataset.form === "key") keyFields(seg.dataset.v);
    if (seg.closest("form")?.dataset.form === "rule") rulePart();
    return;
  }
  if (ev.target === sheet) return closeSheet();
  if (!el) return;
  const act = el.dataset.act;
  const id = el.dataset.id || app.live?.id;
  if (el.closest("a")) ev.preventDefault();
  try {
    if (act === "add-task") taskSheet();
    else if (act === "add-rule") ruleSheet();
    else if (act === "offer") {
      if (!ev.detail || !fresh(id)) await takeOffer(el);
    } else if (act === "said-drop") await api("DELETE", `/api/rules/${id}`);
    else if (act === "calls") await callsSheet(agentById(id));
    else if (act === "all") await api("POST", `/api/projects/${app.project}/${el.dataset.do}`);
    else if (act === "add-project") projectSheet();
    else if (act === "open-project") {
      await api("PATCH", `/api/projects/${el.dataset.project}`, { current: true });
      location.hash = "#/agents";
    } else if (act === "rename-project") projectSheet(app.projects.find((p) => p.id === el.dataset.project));
    else if (act === "del-project") {
      const n = app.agents.filter((a) => (a.project || "main") === el.dataset.project).length;
      if (confirm(`Delete this project${n ? ` and its ${n} agent${n === 1 ? "" : "s"}` : ""}? Its chat and tasks go too. Agent folders stay on disk.`)) await api("DELETE", `/api/projects/${el.dataset.project}`);
    }
    else if (act === "move-task") await api("PATCH", `/api/tasks/${el.dataset.task}`, { status: el.dataset.to });
    else if (act === "drop-task") await api("DELETE", `/api/tasks/${el.dataset.task}`);
    else if (act === "add-key") keySheet();
    else if (act === "check-apps") await api("POST", "/api/clis");
    else if (act === "chatgpt") {
      const { url } = await api("POST", "/api/chatgpt", { keyId: el.dataset.key });
      window.open(url, "_blank");
      toast("Finish signing in to ChatGPT in your browser.");
    }
    else if (act === "local-start") await api("POST", "/api/local");
    else if (act === "skip-granite") {
      Object.assign(app.settings, await api("PATCH", "/api/settings", { skipGranite: true }));
      document.getElementById("granite").innerHTML = "";
    }
    else if (act === "older") showOlder();
    else if (act === "more") {
      const k = el.dataset.k;
      app.open.has(k) ? app.open.delete(k) : app.open.add(k);
      el.previousElementSibling.classList.toggle("open", app.open.has(k));
      el.textContent = app.open.has(k) ? "Show less" : "Show more";
      el.setAttribute("aria-expanded", app.open.has(k));
    } else if (act === "attach") el.nextElementSibling.click();
    else if (act === "view") openSheet(`<img class="full" src="${src(el.dataset.id)}" alt="${esc(el.dataset.name)}"><div class="actions"><button class="btn blue" data-act="close">Done</button></div>`, { name: el.dataset.name });
    else if (act === "peek") openSheet(`<h2>Pasted text</h2><pre class="peek">${esc(app.tray[el.dataset.i].text)}</pre><div class="actions"><button class="btn blue" data-act="close">Done</button></div>`);
    else if (act === "unpaste") {
      app.tray.splice(el.dataset.i, 1);
      $(".composer .tray", main).innerHTML = tray();
    }
    else if (act === "pull") {
      app.pulls[`${el.dataset.key} ${el.dataset.model}`] = { status: "starting", total: 0, done: 0 };
      await api("POST", `/api/keys/${el.dataset.key}/pull`, { model: el.dataset.model });
      if (el.dataset.go) location.hash = "#/" + el.dataset.go;
      else loadOllama(el.dataset.key);
    }
    else if (act === "add-agent") agentSheet(el.dataset.key);
    else if (act === "issue") issueSheet();
    else if (act === "demo") {
      const form = el.closest("form");
      $(".err", form).hidden = true;
      el.disabled = true;
      try {
        await api("POST", "/api/demo");
        await refresh();
        location.hash = "#/chat";
        app.starter = app.project;
        render();
      } catch (err) {
        el.disabled = false;
        $(".err", form).textContent = err.message;
        $(".err", form).hidden = false;
      }
    }
    else if (act === "demo-retry") {
      app.demo = (await api("POST", "/api/demo/retry")).demo;
      paintDemo();
    }
    else if (["diff", "race-diff", "pr-diff", "pr-old", "branch-diff"].includes(act)) await flip(el);
    else if (act === "undo" || act === "rollback") {
      const owner = app.view.split("/")[1];
      const out = await api("POST", `/api/agents/${owner}/undo`, { change: el.dataset.id, back: act === "rollback" });
      toast(`Undid ${out.done} change${out.done === 1 ? "" : "s"}${out.skipped.length ? `. Left alone: ${out.skipped.join(", ")}` : ""}`);
    } else if (act === "use-tpl") agentSheet(null, null, app.templates.find((t) => t.id === el.dataset.id));
    else if (act === "del-tpl") {
      await api("DELETE", `/api/templates/${el.dataset.id}`);
      app.templates = app.templates.filter((t) => t.id !== el.dataset.id);
      render();
    } else if (act === "save-tpl") openSheet(`<h2>Save as Template</h2><p>Keeps the key, model, role, folder and access so you can make agents like this one. Chats and files stay with ${esc(agentById(id).name)}.</p>
      <form data-form="tpl"><input type="hidden" name="agentId" value="${id}"><label>Name</label><input name="name" value="${esc(agentById(id).name)}" autocomplete="off"><div class="err" role="alert" hidden></div>
      <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Save</button></div></form>`);
    else if (act === "edit-agent") agentSheet(null, agentById(id));
    else if (act === "move-agent") openSheet(`<h2>Move ${esc(agentById(id).name)}</h2><p>It keeps its folder, history and cost. Anything it's doing now stops, and it leaves this project's chat.</p>
      <form data-form="move"><input type="hidden" name="id" value="${id}"><label>Project</label><select name="project">${app.projects.filter((p) => p.id !== (agentById(id).project || "main")).map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join("")}</select><div class="err" role="alert" hidden></div>
      <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Move</button></div></form>`);
    else if (act === "menu") {
      const box = el.getBoundingClientRect();
      menu(id, box.right - 160, box.bottom + 4);
    } else if (act === "actions") {
      const box = el.getBoundingClientRect();
      actions(id, box.right - 180, box.bottom + 4);
    }
    else if (act === "edit-msg") openSheet(`<h2>Edit Message</h2><p>${esc(agentById(app.live.id).name)} goes back to this message and runs again from there. Files it changed since then stay as they are.</p>
      <form data-form="rewind"><input type="hidden" name="n" value="${el.dataset.n}"><textarea name="text" rows="5" aria-label="Message">${esc(el.dataset.text)}</textarea><div class="err" role="alert" hidden></div>
      <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Save and Rerun</button></div></form>`);
    else if (act === "retry") await api("POST", `/api/agents/${app.live.id}/retry`);
    else if (act === "close") {
      const next = $('form[data-form="key"]', sheet) && app.next;
      closeSheet();
      if (next) next();
    }
    else if (act === "pick-folder") {
      const dir = await window.mun.pickFolder();
      if (dir) $(`input[name="${el.dataset.into || "folder"}"]`, el.closest("form")).value = dir;
      paintExtra();
    }
    else if (act === "show") {
      if (!(await window.mun.show(app.live.id, el.dataset.path || ""))) toast("That file is gone.");
    }
    else if (act === "idea") {
      const box = $('form[data-form="say"] textarea', main);
      box.value = el.textContent;
      fit(box);
      box.focus();
    }
    else if (act === "until") untilRow(document.getElementById("until").hidden);
    else if (act === "goal-again") await api("POST", `/api/agents/${id}/goal/again`);
    else if (act === "copy") await copy(el);
    else if (act === "screen") await api("POST", `/api/agents/${app.view.split("/")[1]}/screen/control`, { on: el.dataset.on === "1" });
    else if (act === "full") {
      const el = $(".screen[data-id]", main);
      await el.requestFullscreen();
      el.focus();
    } else if (act === "unfull") await leaveFull();
    else if (act === "box-setup") app.box = await api("POST", "/api/box");
    else if (act === "box-cancel") app.box = await api("POST", "/api/box/cancel");
    else if (act === "copy-boxlog") {
      await navigator.clipboard.writeText(boxLogText());
      toast("Copied the box log");
    }
    else if (act === "calm") await calm();
    else if (act === "review") showRequest();
    else if (["stop", "pause", "resume"].includes(act)) await api("POST", `/api/agents/${id}/${act}`);
    else if (act === "export") {
      const { name, text } = await api("GET", `/api/agents/${id}/export`);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
      a.download = `${name} chat ${new Date().toISOString().slice(0, 10)}.md`;
      a.click();
      URL.revokeObjectURL(a.href);
    }
    else if (act === "debate-stop") await api("POST", `/api/debates/${id}/stop`);
    else if (act === "debate-share") await shareSheet(id, undefined, true);
    else if (act === "race-new" || act === "race-back") {
      app.newRace = act === "race-new";
      render();
    }
    else if (act === "race-stop") await api("POST", `/api/races/${raceNow().id}/stop`);
    else if (act === "race-retry") await api("POST", `/api/races/${raceNow().id}/${el.dataset.lane}/retry`);
    else if (act === "race-test") await api("POST", `/api/races/${raceNow().id}/${el.dataset.lane}/test`);
    else if (act === "race-untest") await api("DELETE", `/api/races/${raceNow().id}/${el.dataset.lane}/test`);
    else if (act === "race-out") {
      const k = el.dataset.k;
      if (app.diffs.delete(k)) return el.nextElementSibling.remove();
      const { text } = await api("GET", `/api/races/${raceNow().id}/${el.dataset.lane}/test`);
      const html = `<pre>${esc(text.trim() || "It printed nothing.")}</pre>`;
      app.diffs.set(k, html);
      el.insertAdjacentHTML("afterend", html);
    }
    else if (act === "race-drop") {
      if (confirm("Delete every copy? Your folder stays as it is.")) await api("POST", `/api/races/${raceNow().id}/drop`);
    }
    else if (act === "race-keep") {
      const r = raceNow();
      const l = r.lanes[el.dataset.lane];
      if (raceOn(r) && !confirm(`Keep ${l.name}'s copy and stop the others? Their copies get deleted.`)) return;
      el.disabled = true;
      await api("POST", `/api/races/${r.id}/${el.dataset.lane}/keep`).finally(() => (el.disabled = false));
    }
    else if (act === "race-undo") {
      const out = await api("POST", `/api/races/${raceNow().id}/undo`);
      if (out.skipped.length) toast(`Left alone: ${out.skipped.join(", ")}`);
    }
    else if (act === "race-files") {
      const r = raceNow();
      const i = Number(el.dataset.lane);
      const l = r.lanes[i];
      app.files.set(`${r.id}/${i}/${r.status}/${l.sum}`, (await api("GET", `/api/races/${r.id}/files/${i}`)).files);
      $(`.lane[data-lane="${i}"] .lane-files`, main).innerHTML = laneFiles(r, l, i);
    }
    else if (act === "debate-new" || act === "debate-back") {
      app.newDebate = act === "debate-new";
      render();
    }
    else if (act === "gif-run") await gifSheet(id, app.view?.endsWith("/replay") && app.replay?.id === id ? app.replay.run : undefined);
    else if (act === "share-run") await shareSheet(id, app.view?.endsWith("/replay") && app.replay?.id === id ? app.replay.run : undefined);
    else if (act === "clear") {
      if (confirm("Clear this agent's history and live view? Its folder stays.")) await api("POST", `/api/agents/${id}/clear`);
    } else if (act === "del-agent") {
      if (confirm("Delete this agent? Its folder stays on disk.")) await api("DELETE", `/api/agents/${id}`);
    } else if (act === "del-key") {
      if (confirm("Remove this key from mun?")) {
        await api("DELETE", `/api/keys/${el.dataset.key}`);
        await refresh();
        render();
      }
    } else if (act === "expand") {
      el.setAttribute("aria-expanded", el.classList.toggle("open"));
    } else if (act === "merge") {
      const g = await api("POST", `/api/agents/${app.live.id}/git/merge`);
      toast(`Merged into ${g.base}`);
      loadGit(app.live.id);
    } else if (act === "pr") {
      await prSheet(app.live.id);
    } else if (act === "pr-files") {
      const had = app.pr.files.length;
      app.pr.files = (await api("GET", `/api/agents/${app.pr.agent}/pr/${app.pr.id}/files`)).files;
      el.insertAdjacentHTML("beforebegin", app.pr.files.slice(had).map((f, i) => fileRow(f, had + i)).join(""));
      $(`[data-act="pr-diff"][data-n="${had}"]`, sheet).focus();
      el.remove();
    } else if (act === "pr-out") {
      await api("DELETE", "/api/github");
      await prSheet(app.pr.agent);
    } else if (act === "pr-check") {
      const id = app.live.id;
      el.textContent = "Checking…";
      await checkPr(id, true);
      await loadGit(id);
    } else if (act === "pr-signin") {
      const id = app.live.id;
      prSign({ repo: app.git.pr.repo }, () => (closeSheet(), checkPr(id, true)));
    } else if (act === "pr-fix") {
      fixSheet(app.live.id);
    } else if (act === "pr-back") {
      fixSheet(app.fix.agent, app.fix.ids);
    } else if (act === "pr-coming") {
      await comingSheet(app.live.id);
    } else if (act === "pr-send") {
      const form = el.closest("form");
      const { title, text } = Object.fromEntries(new FormData(form));
      el.disabled = true;
      $(".err", form).hidden = true;
      const out = await api("POST", `/api/agents/${app.pr.agent}/pr/send`, { id: app.pr.id, title, text }).catch((err) => showErr(err.message, form)).finally(() => (el.disabled = false));
      if (!out) return;
      if (form.isConnected) closeSheet();
      toast(app.pr.pr ? `Added to pull request #${out.number}` : `Opened pull request #${out.number}`);
    } else if (act === "step") {
      stopPlay();
      showStep(app.replay.step + Number(el.dataset.by));
    } else if (act === "play") {
      if (app.replay.timer) return stopPlay();
      if (app.replay.step === app.replay.runs[app.replay.run].events.length - 1) showStep(0);
      el.textContent = "Pause";
      app.replay.timer = setInterval(() => showStep(app.replay.step + 1), 1000);
    } else if (act === "team") {
      teamSheet(app.teams.find((t) => t.id === el.dataset.id));
    } else if (act === "import-team") {
      importSheet();
    } else if (act === "export-team") {
      await exportTeam();
    } else if (act === "add-mcp") {
      mcpSheet();
    } else if (act === "bring-mcp") {
      openSheet(bringHtml((await api("POST", "/api/mcp/look")).apps));
    } else if (act === "drop-mcp") {
      app.mcp = (await api("DELETE", `/api/mcp/${el.dataset.id}`)).servers;
    } else if (act === "retry-mcp") {
      app.mcp = (await api("POST", `/api/mcp/${el.dataset.id}/retry`)).servers;
      signIn(app.mcp.find((s) => s.id === el.dataset.id));
    } else if (act === "signin-mcp") {
      window.open(el.dataset.url);
    } else if (act === "bridge") {
      bridgeSheet(el.dataset.kind);
    } else if (act === "plug-add") plugAddSheet();
    else if (act === "shelf-get") await getPlugin(el);
    else if (act === "plug-cancel") {
      closeSheet();
      await api("DELETE", `/api/plugins/stage/${el.dataset.stage}`);
    } else if (act === "plug-install") {
      el.disabled = true;
      el.textContent = "Adding…";
      try {
        const p = await api("POST", "/api/plugins/install", { stage: el.dataset.stage });
        closeSheet();
        addedToast(p);
      } catch (err) {
        el.disabled = false;
        el.textContent = "Add Plugin";
        const box = $(".err", sheet);
        box.textContent = err.message;
        box.hidden = false;
      }
    } else if (act === "plug-set") plugSetSheet(app.plugins.find((p) => p.id === el.dataset.id));
    else if (act === "plug-log") {
      const p = app.plugins.find((x) => x.id === el.dataset.id);
      openSheet(`<h2>${esc(p.name)} Log</h2><pre class="peek">${p.log.map((l) => `${new Date(l.at).toLocaleTimeString()}  ${esc(l.text)}`).join("\n")}</pre><div class="actions"><button class="btn blue" data-act="close">Done</button></div>`);
    } else if (act === "plug-drop") {
      const p = app.plugins.find((x) => x.id === el.dataset.id);
      if (confirm(`Remove ${p.name}? Its settings and saved data go too.`)) await api("DELETE", `/api/plugins/${p.id}`);
    } else if (act === "unbridge") {
      app.bridge = (await api("DELETE", `/api/bridge/${el.dataset.kind}`)).bridge;
      render();
    } else if (act === "add-trigger") {
      triggerSheet();
    } else if (act === "add-hook") {
      hookSheet();
    } else if (act === "drop-trigger") {
      await api("DELETE", `/api/agents/${app.live.id}/triggers/${el.dataset.id}`);
    } else if (act === "add-schedule") {
      scheduleSheet();
    } else if (act === "drop-schedule") {
      await api("DELETE", `/api/agents/${app.live.id}/schedules/${el.dataset.id}`);
    } else if (act === "forget") {
      await api("DELETE", `/api/agents/${app.live.id}/memory/${el.dataset.i}`);
    } else if (act === "guide-turn") await api("PATCH", "/api/guide", { at: el.dataset.dir, off: !!el.dataset.off });
    else if (act === "guide-drop") await api("DELETE", "/api/guide", { at: el.dataset.dir, path: el.dataset.path });
    else if (act === "drop-rule") {
      const d = await api("DELETE", `/api/agents/${id}/rules/${el.dataset.i}`);
      const box = document.getElementById("rules");
      box ? (box.innerHTML = rulesHtml(d.rules)) : await loadRules();
    }
  } catch (err) {
    toast(err.message);
  }
});

document.getElementById("req-pill").onclick = showRequest;
document.getElementById("skip").onclick = focusTop;

document.addEventListener("focusout", async (ev) => {
  const el = ev.target;
  if (!el.matches("input.tag")) return;
  const models = app.settings.models.map((m) => ({ ...m }));
  const m = models[el.dataset.tag];
  if (!el.value.trim() || el.value.trim() === m.tag) return (el.value = m.tag);
  m.tag = el.value.trim();
  try {
    Object.assign(app.settings, await api("PATCH", "/api/settings", { models }));
    const id = el.closest("[data-models]").dataset.models;
    loadOllama(id);
  } catch (err) {
    toast(err.message);
  }
});

setInterval(() => app.view === "settings" && loadMemory().catch(() => {}), 5000);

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

document.addEventListener("change", (ev) => {
  if (ev.target.matches(".to select")) ev.target.previousElementSibling.previousElementSibling.textContent = ev.target.selectedOptions[0].text;
  if (ev.target.name === "pick" && ev.target.form?.dataset.form === "bring") return pickRow(ev.target);
  if (ev.target.name === "into") {
    const { title, text } = Object.fromEntries(new FormData(ev.target.form));
    return prSheet(app.pr.agent, ev.target.value, { title, text });
  }
  if (ev.target.name === "how" && ev.target.form?.dataset.form === "trigger") {
    $(".trg-poll", sheet).hidden = ev.target.value !== "poll";
    $(".trg-hook", sheet).hidden = ev.target.value !== "hook";
    return;
  }
  if (ev.target.name === "spot") {
    const row = ev.target.nextElementSibling;
    row.hidden = !!ev.target.value;
    if (!row.hidden) $("input", row).focus();
    return;
  }
  if (ev.target.name === "repeat" && ev.target.form?.dataset.form === "schedule") {
    const v = ev.target.value;
    $(".sch-time", sheet).hidden = v === "once";
    $(".sch-day", sheet).hidden = v !== "week";
    $(".sch-at", sheet).hidden = v !== "once";
    return;
  }
  if (ev.target.form?.dataset.form === "rule") return rulePart();
  if (ev.target.matches(".rule-for select")) {
    const tick = $('[name="open"]', ev.target.closest(".rule-card"));
    if (tick) tick.parentElement.hidden = !!ev.target.value;
    return;
  }
  if (ev.target.name === "tpl") return agentSheet(null, null, app.templates.find((t) => t.id === ev.target.value));
  if (ev.target.name === "keyId" && ev.target.form?.dataset.form === "router") return routerModels(ev.target.value);
  if (ev.target.id === "run") return showRun(Number(ev.target.value));
  if (ev.target.form?.dataset.form === "share") return sharePreview().catch((e) => showErr(e.message));
  if (ev.target.form?.dataset.form === "gif") return gifPreview().catch((e) => showErr(e.message));
  if (ev.target.name === "keyId" && ev.target.form?.dataset.form === "team") return teamModel(ev.target.value);
  if (ev.target.name === "model" && ev.target.form?.dataset.form === "team") return showNeeds(ev.target.form.elements.keyId.value);
  if (ev.target.name === "file" && ev.target.form?.dataset.form === "import") {
    const file = ev.target.files[0];
    if (!file) return;
    file.text().then((text) => api("POST", "/api/teams", { check: true, team: text })).then(teamSheet, (err) => showErr(err.message));
    return;
  }
  if (ev.target.name === "keyId" && $("#models", sheet)) {
    $('input[name="model"]', sheet).value = app.clis[ev.target.value] ? "default" : "";
    appNote(ev.target.value);
    if (ev.target.value) loadModels(ev.target.value);
  }
});

document.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const form = ev.target;
  const data = Object.fromEntries(new FormData(form));
  const kind = form.dataset.form;
  if (form.elements.full) data.full = form.elements.full.checked;
  if (form.elements.screen) data.screen = form.elements.screen.checked;
  if (form.elements.plan) data.plan = form.elements.plan.checked;
  if (form.dataset.form === "agent" || form.dataset.form === "edit") data.mcp = [...form.querySelectorAll('input[name="mcp"]:checked')].map((i) => i.value);
  if (form.elements.lead) data.lead = form.elements.lead.checked;
  // a slow save closed whatever the user had opened since
  const shut = () => form.isConnected && closeSheet();
  try {
    if (kind === "try") {
      $(".err", form).hidden = true;
      form.querySelector("button").disabled = true;
      const a = await api("POST", "/api/try", data).finally(() => (form.querySelector("button").disabled = false));
      await refresh();
      location.hash = `#/agent/${a.id}`;
      render();
    } else if (kind === "github") {
      await api("POST", "/api/github", data);
      if (form.isConnected) await app.next();
    } else if (kind === "pr-fix") {
      const go = form.querySelector(".btn.blue");
      go.disabled = true;
      $(".err", form).hidden = true;
      await fixRead(app.live.id, new FormData(form).getAll("ids")).finally(() => (go.disabled = false));
    } else if (kind === "pr-go") {
      await api("POST", `/api/agents/${app.fix.agent}/pr/fix`, { id: app.fix.id });
      shut();
    } else if (kind === "pr-take") {
      const go = form.querySelector(".btn.blue");
      go.disabled = true;
      $(".err", form).hidden = true;
      await api("POST", `/api/agents/${app.pr.agent}/pr/take`, { id: app.pr.id }).finally(() => (go.disabled = false));
      shut();
    } else if (kind === "issue") {
      const go = form.querySelector(".btn.blue");
      go.disabled = true;
      $(".err", form).hidden = true;
      await issueLook(data.link).finally(() => (go.disabled = false));
    } else if (kind === "issue-go") {
      const go = form.querySelector(".btn.blue");
      go.disabled = true;
      $(".err", form).hidden = true;
      const a = await api("POST", "/api/issues/start", { ...data, project: app.project }).finally(() => (go.disabled = false));
      if (a.old) {
        form.elements.old.value = "1";
        go.textContent = "Start Anyway";
        return showErr(`Your ${a.base} is missing commits that GitHub has, so the agent would work on old code. Pull them first, or start anyway.`, form);
      }
      await refresh();
      shut();
      location.hash = `#/agent/${a.id}`;
    } else if (kind === "key") {
      const next = form.isConnected && app.next;
      const { id } = await api("POST", "/api/keys", data);
      await refresh();
      shut();
      render();
      if (next) next(id);
      toast("Key added");
    } else if (kind === "team") {
      const need = await teamNeeds(data.keyId, data.model);
      const { agents } = await api("POST", "/api/teams", { team: app.team, keyId: data.keyId, model: data.model });
      for (const m of need) {
        app.pulls[`${data.keyId} ${m}`] = { status: "starting", total: 0, done: 0 };
        await api("POST", `/api/keys/${data.keyId}/pull`, { model: m });
      }
      await refresh();
      shut();
      toast(need.length ? `Added ${agents.length} agents. Their models are downloading in Local Models.` : `Added ${agents.length} agents`);
      location.hash = "#/agents";
      render();
    } else if (kind === "agent") {
      const a = await api("POST", "/api/agents", data);
      await refresh();
      shut();
      location.hash = `#/agent/${a.id}`;
    } else if (kind === "router") {
      Object.assign(app.settings, await api("PATCH", "/api/settings", { router: data.keyId ? { keyId: data.keyId, model: data.model || data.typed } : null }));
      toast(data.keyId ? `The router now uses ${data.model || data.typed}` : "The router is back to automatic");
      render();
    } else if (kind === "box") {
      Object.assign(app.settings, await api("PATCH", "/api/settings", { boxes: data.boxes === "on", boxMemory: Number(data.boxMemory) }));
      toast(app.settings.boxes ? `Boxes on, ${app.settings.boxMemory} GB each` : "Boxes off");
      render();
    } else if (kind === "cap") {
      Object.assign(app.settings, await api("PATCH", "/api/settings", { cap: Number(data.cap) }));
      toast(`Memory cap set to ${app.settings.cap} GB`);
      render();
    } else if (kind === "mcp") {
      app.mcp = (await api("POST", "/api/mcp", data)).servers;
      shut();
      signIn(app.mcp.find((s) => s.name === data.name.trim()));
    } else if (kind === "bring") {
      const picks = picksOf(form);
      app.mcp = (await api("POST", "/api/mcp/bring", { picks })).servers;
      shut();
      toast(broughtText(picks.length));
      const box = document.getElementById("mcp");
      if (box) box.innerHTML = mcpHtml();
    } else if (kind === "plug-look") {
      plugReviewSheet(await api("POST", "/api/plugins/inspect", { from: data.from }));
    } else if (kind === "plug-set") {
      const p = app.plugins.find((x) => x.id === form.dataset.id);
      for (const x of p.settings) if (x.type === "switch") data[x.key] = form.elements[x.key].checked;
      await api("PATCH", `/api/plugins/${p.id}`, { settings: data });
      shut();
      toast("Saved");
    } else if (kind === "bridge") {
      app.bridge = (await api("POST", `/api/bridge/${form.dataset.kind}`, data)).bridge;
      shut();
      render();
    } else if (kind === "hook") {
      await api("POST", `/api/agents/${app.live.id}/triggers`, { source: "web", text: data.text });
      shut();
    } else if (kind === "trigger") {
      data.on = [...form.querySelectorAll('input[name="on"]:checked')].map((i) => i.value);
      await api("POST", `/api/agents/${app.live.id}/triggers`, data);
      shut();
    } else if (kind === "schedule") {
      if (data.at) data.at = new Date(data.at).toISOString();
      await api("POST", `/api/agents/${app.live.id}/schedules`, data);
      shut();
    } else if (kind === "share") {
      const { name, html, at } = app.share.out;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
      a.download = `${name}${app.share.debate ? "" : " run"} ${new Date(at).toISOString().slice(0, 10)}.html`;
      a.click();
      URL.revokeObjectURL(a.href);
      shut();
      toast("Saved");
    } else if (kind === "gif") {
      const a = document.createElement("a");
      a.href = app.gif.url;
      a.download = `${app.gif.out.name} run ${new Date(app.gif.out.at).toISOString().slice(0, 10)}.gif`;
      a.click();
      shut();
      toast("Saved");
    } else if (kind === "rule") {
      const open = data.how === "go" && !!data.kind && !!data.target.trim();
      if (!data.text.trim()) throw new Error("Write the rule first.");
      if (open && !(await sure(agentById(data.agentId).name, data))) return;
      await api("POST", "/api/rules", { ...data, open });
      shut();
    } else if (kind === "note") {
      await api("POST", `/api/agents/${app.live.id}/memory`, { note: data.note });
      form.reset();
    } else if (kind === "rewind") {
      await api("POST", `/api/agents/${app.live.id}/rewind`, { n: Number(data.n), text: data.text });
      shut();
    } else if (kind === "tpl") {
      const t = await api("POST", "/api/templates", data);
      app.templates.push(t);
      shut();
      render();
      toast(`Saved ${t.name} as a template`);
    } else if (kind === "move") {
      await api("PATCH", `/api/agents/${data.id}`, { project: data.project });
      await api("PATCH", `/api/projects/${data.project}`, { current: true });
      shut();
      location.hash = `#/agent/${data.id}`;
    } else if (kind === "project") {
      const p = data.id ? { id: data.id } : await api("POST", "/api/projects", { name: data.name });
      await api("PATCH", `/api/projects/${p.id}`, { name: data.name, cap: Number(data.cap) || 0 });
      shut();
      if (!data.id) location.hash = "#/agents";
    } else if (kind === "task") {
      await api("POST", "/api/tasks", data);
      shut();
    } else if (kind === "edit") {
      await api("PATCH", `/api/agents/${data.id}`, data);
      shut();
      render();
    } else if (kind === "debate") {
      await api("POST", "/api/debates", { ...data, project: app.project });
      app.newDebate = false;
      app.dlive = {};
      render();
    } else if (kind === "race") {
      const go = form.querySelector(".btn.blue");
      go.disabled = true;
      $(".err", form).hidden = true;
      await api("POST", "/api/races", { job: data.job, ids: new FormData(form).getAll("ids"), folder: data.spot || data.folder, test: data.test, project: app.project }).finally(() => (go.disabled = false));
      app.newRace = false;
      render();
    } else if (kind === "debate-say") {
      const text = data.text.trim();
      if (!text) return;
      form.querySelector("textarea").value = "";
      fit(form.querySelector("textarea"));
      await api("POST", "/api/chat", { to: "everyone", text, project: app.project });
    } else if (kind === "say" || kind === "post") {
      if (!data.text.trim() && !app.tray.length) return;
      if (kind === "post" && loading()) return toast("The model is still downloading.");
      const to = kind === "say" ? agentById(app.live.id).name : data.to;
      if (app.tray.some((t) => t.kind === "file" && !t.id)) return toast("Wait for the files to finish adding.");
      const text = [data.text.trim(), ...app.tray.filter((t) => t.kind === "paste").map((t) => t.text)].filter(Boolean).join("\n\n");
      const files = app.tray.filter((t) => t.id).map((t) => t.id);
      const until = kind === "say" && data.command && { command: data.command, tries: data.tries };
      if (until) app.live.command = data.command.trim();
      if (until) untilRow(false);
      form.querySelector("textarea").value = "";
      fit(form.querySelector("textarea"));
      app.tray = [];
      app.starter = null;
      $(".tray", form).innerHTML = "";
      if (until) await api("POST", `/api/agents/${app.live.id}/goal`, { text, files, ...until });
      else await api("POST", "/api/chat", { to: to === "all" ? "everyone" : to, all: to === "all", text, files, project: kind === "say" ? agentById(app.live.id).project : app.project });
    }
  } catch (err) {
    showErr(err.message, form);
  }
});

// menu
let menuFrom = null;

function placeMenu(box, x, y) {
  menuFrom = hold(document.activeElement);
  menuFrom.el.setAttribute("aria-expanded", true);
  for (const el of box.querySelectorAll("a, button")) {
    el.setAttribute("role", "menuitem");
    el.tabIndex = -1;
  }
  box.hidden = false;
  box.style.left = Math.min(x, innerWidth - box.offsetWidth - 8) + "px";
  box.style.top = Math.min(y, innerHeight - box.offsetHeight - 8) + "px";
  $("a, button", box).focus();
}

function closeMenu() {
  document.getElementById("menu").hidden = true;
  menuFrom.el.removeAttribute("aria-expanded");
  giveBack(menuFrom);
}

document.getElementById("menu").addEventListener("keydown", (ev) => {
  const all = [...ev.currentTarget.querySelectorAll("a, button")];
  const at = all.indexOf(document.activeElement);
  const to = { ArrowDown: (at + 1) % all.length, ArrowUp: (at - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[ev.key];
  if (to !== undefined) all[to].focus();
  else if (ev.key === "Escape" || ev.key === "Tab") closeMenu();
  else return;
  ev.preventDefault();
  ev.stopPropagation();
});

function actions(id, x, y) {
  const box = document.getElementById("menu");
  box.innerHTML = `<button data-act="edit-agent" data-id="${id}">Edit…</button><button data-act="save-tpl" data-id="${id}">Save as Template…</button><button data-act="export" data-id="${id}">Export Chat</button><button data-act="share-run" data-id="${id}">Share Run…</button><button data-act="gif-run" data-id="${id}">Save as GIF…</button><button data-act="clear" data-id="${id}">Clear</button><hr><button class="red" data-act="del-agent" data-id="${id}">Delete</button>`;
  placeMenu(box, x, y);
}

function menu(id, x, y) {
  const a = agentById(id);
  const box = document.getElementById("menu");
  box.innerHTML = `<a href="#/agent/${id}">Open</a><button data-act="edit-agent" data-id="${id}">Edit…</button><button data-act="save-tpl" data-id="${id}">Save as Template…</button>${app.projects.length > 1 ? `<button data-act="move-agent" data-id="${id}">Move to Project…</button>` : ""}<a href="#/agent/${id}/log">Log</a>${a.paused ? `<button data-act="resume" data-id="${id}">Resume</button>` : a.status === "working" || a.status === "waiting" ? `<button data-act="pause" data-id="${id}">Pause</button>` : ""}<hr><button class="red" data-act="del-agent" data-id="${id}">Delete</button>`;
  placeMenu(box, x, y);
}

document.addEventListener("contextmenu", (ev) => {
  const el = ev.target.closest("[data-agent]");
  if (!el) return;
  ev.preventDefault();
  menu(el.dataset.agent, ev.clientX, ev.clientY);
});

document.addEventListener("dblclick", (ev) => {
  const el = ev.target.closest("[data-agent]");
  if (!el || ev.target.closest("button")) return;
  getSelection().removeAllRanges();
  agentSheet(null, agentById(el.dataset.agent));
});

document.addEventListener("mousedown", (ev) => {
  const box = document.getElementById("menu");
  if (!box.hidden && !ev.target.closest("#menu")) closeMenu();
});

document.addEventListener("keydown", (ev) => {
  if (palKey(ev)) return;
  if (sheet.dataset.pal) {
    if (ev.key === "Escape") return closePalette();
    if (ev.key === "Tab") return ev.preventDefault();
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      pal.at += ev.key === "ArrowDown" ? 1 : -1;
      return drawPalette();
    }
    if (ev.key === "Enter") {
      ev.preventDefault();
      return runPalette(pal.at);
    }
    return;
  }
  if (ment.box === ev.target && $(".mention", ev.target.form) && !ev.isComposing) {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      ment.at = (ment.at + (ev.key === "ArrowDown" ? 1 : -1) + ment.list.length) % ment.list.length;
      return showMention(ev.target, true);
    }
    if ((ev.key === "Enter" && !ev.shiftKey) || ev.key === "Tab") {
      ev.preventDefault();
      return pickMention(ment.at);
    }
    if (ev.key === "Escape") {
      ev.preventDefault();
      return hideMention(ev.target.form);
    }
  }
  if (ev.key === "Enter" && !ev.shiftKey && ev.target.matches(".composer textarea")) {
    ev.preventDefault();
    ev.target.form.requestSubmit();
  }
  if (ev.key.length === 1) typing();
  if (ev.key === "Tab" && asking()) return ev.preventDefault(), focusAsk();
  if (ev.key === "Tab" && !sheet.hidden) return tab(ev);
  if (ev.key === "Escape" && !sheet.hidden) closeSheet();
  if (ev.key === "Escape" && document.fullscreenElement && !ev.target.matches?.(".screen.held")) {
    ev.preventDefault();
    leaveFull().catch(() => {});
  }
  if (app.replay && app.view?.endsWith("/replay") && sheet.hidden && ["ArrowLeft", "ArrowRight"].includes(ev.key) && !ev.target.matches("input, select, textarea")) {
    stopPlay();
    showStep(app.replay.step + (ev.key === "ArrowRight" ? 1 : -1));
  }
});

function fit(box = $(".composer textarea", main)) {
  if (!box) return;
  box.style.height = "";
  if (box.value) box.style.height = box.scrollHeight + "px";
}

document.addEventListener("input", (ev) => {
  if (ev.target.id === "pal-q") {
    pal.at = 0;
    return drawPalette();
  }
  if (ev.target.id === "step") {
    stopPlay();
    showStep(Number(ev.target.value));
  }
  if (ev.target.matches(".composer textarea")) {
    fit(ev.target);
    showMention(ev.target);
  }
});

// mentions
const ment = { list: [], at: 0, start: 0, box: null };

function showMention(box, keep) {
  const hit = box.selectionStart === box.selectionEnd && mentionAt(box.value, box.selectionStart);
  const list = hit ? mentionList(here("agents").map((a) => a.name), hit.query) : [];
  if (!list.length) return hideMention(box.form);
  let pop = $(".mention", box.form);
  if (!pop) {
    pop = document.createElement("div");
    pop.className = "mention";
    pop.id = "mention";
    pop.setAttribute("role", "listbox");
    pop.setAttribute("aria-label", "Agents");
    box.form.append(pop);
  }
  ment.at = keep && ment.box === box ? Math.min(ment.at, list.length - 1) : 0;
  Object.assign(ment, { list, start: hit.start, box });
  pop.innerHTML = list.map((n, i) => `<button type="button" class="mention-row ${i === ment.at ? "on" : ""}" role="option" id="mention-${i}" aria-selected="${i === ment.at}" tabindex="-1" data-mention="${i}"><span class="mention-dot ${shade(n)}" aria-hidden="true">${esc(n[0].toUpperCase())}</span><span>${esc(n)}</span></button>`).join("");
  $(".mention-row.on", pop).scrollIntoView({ block: "nearest" });
  box.setAttribute("aria-controls", "mention");
  box.setAttribute("aria-activedescendant", `mention-${ment.at}`);
}

function hideMention(form) {
  $(".mention", form)?.remove();
  ment.box?.removeAttribute("aria-activedescendant");
  ment.box = null;
}

function pickMention(i) {
  const box = ment.box;
  const r = putMention(box.value, ment.start, box.selectionStart, ment.list[i]);
  box.value = r.text;
  box.setSelectionRange(r.caret, r.caret);
  box.focus();
  fit(box);
  hideMention(box.form);
}

document.addEventListener("mousedown", (ev) => {
  const row = ev.target.closest(".mention-row");
  if (!row) return;
  ev.preventDefault();
  pickMention(Number(row.dataset.mention));
});
document.addEventListener("click", (ev) => ev.target.matches?.(".composer textarea") && showMention(ev.target, true));
document.addEventListener("keyup", (ev) => ["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key) && ev.target.matches?.(".composer textarea") && showMention(ev.target, true));
document.addEventListener("focusout", (ev) => ev.target.matches?.(".composer textarea") && hideMention(ev.target.form));

addEventListener("resize", () => fit());
new ResizeObserver(() => document.body.style.setProperty("--bar", `${main.offsetWidth - main.clientWidth}px`)).observe(main);

document.addEventListener("paste", (ev) => {
  if (!ev.target.matches(".composer textarea")) return;
  if (ev.clipboardData.files.length) {
    ev.preventDefault();
    return attach(ev.target.form, [...ev.clipboardData.files]);
  }
  const text = ev.clipboardData.getData("text");
  if (!long(text)) return;
  ev.preventDefault();
  app.tray.push({ kind: "paste", text });
  $(".tray", ev.target.form).innerHTML = tray();
});

document.addEventListener("change", async (ev) => {
  if (ev.target.matches("[data-plug]")) {
    await api("PATCH", `/api/plugins/${ev.target.dataset.plug}`, { on: ev.target.checked }).catch((err) => toast(err.message));
    return;
  }
  if (ev.target.matches("[data-theme]")) {
    Object.assign(app.settings, await api("PATCH", "/api/settings", { theme: ev.target.value }));
    for (const h of [...plug.hears]) if (h.op === "theme") try {
      h.fn({ op: "theme", theme: ev.target.value });
    } catch {}
    return theme();
  }
  if (ev.target.matches("[data-alerts]")) {
    Object.assign(app.settings, await api("PATCH", "/api/settings", { alerts: ev.target.checked }));
    return toast(app.settings.alerts ? "Alerts on" : "Alerts off");
  }
  if (ev.target.matches("[data-boxnet]")) {
    Object.assign(app.settings, await api("PATCH", "/api/settings", { boxNet: ev.target.checked }));
    return toast(app.settings.boxNet === false ? "Boxes are offline. Running boxes restart offline next time they're used." : "Boxes have internet. Running boxes restart online next time they're used.");
  }
  if (!ev.target.matches(".composer input[type=file]")) return;
  attach(ev.target.form, [...ev.target.files]);
  ev.target.value = "";
});

function retryScreen() {
  for (const img of document.querySelectorAll(".screen.off img")) {
    img.closest(".screen").classList.remove("off");
    img.src = img.src.replace(/&t=\d+$/, "") + `&t=${Date.now()}`;
  }
}

document.addEventListener("error", (ev) => {
  if (!ev.target.matches?.(".screen img")) return;
  ev.target.closest(".screen").classList.add("off");
  ev.target.closest(".screen").classList.remove("on");
}, true);
document.addEventListener("load", (ev) => ev.target.matches?.(".screen img") && ev.target.closest(".screen").classList.add("on"), true);
setInterval(retryScreen, 5000);

const screenAt = (ev) => {
  const img = ev.target.closest(".screen.held img");
  if (!img) return null;
  const r = img.getBoundingClientRect();
  return { x: Math.round(((ev.clientX - r.left) / r.width) * 1280), y: Math.round(((ev.clientY - r.top) / r.height) * 800) };
};
const sendScreen = (b) => api("POST", `/api/agents/${app.view.split("/")[1]}/screen/input`, b).catch((e) => toast(e.message));
const keysyms = { Enter: "Return", Backspace: "BackSpace", Escape: "Escape", Tab: "Tab", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", Delete: "Delete", Home: "Home", End: "End", PageUp: "Prior", PageDown: "Next", " ": "space" };

document.addEventListener("mousedown", (ev) => {
  const at = screenAt(ev);
  if (!at) return;
  ev.preventDefault();
  ev.target.closest(".screen").focus();
  sendScreen({ type: "click", ...at, button: ev.button, double: ev.detail === 2 });
});

document.addEventListener("contextmenu", (ev) => {
  if (screenAt(ev)) ev.preventDefault();
});

document.addEventListener("keydown", (ev) => {
  if (!ev.target.matches?.(".screen.held")) return;
  if (ev.key === "Escape" && ev.shiftKey) return $('[data-act="screen"]', ev.target.closest(".box")).focus();
  ev.preventDefault();
  let k = keysyms[ev.key] || (ev.key.length === 1 ? ev.key : null);
  if (!k) return;
  if (ev.key.length === 1 && !/^\w$/.test(ev.key)) k = `0x${ev.key.codePointAt(0).toString(16)}`;
  const mods = [ev.ctrlKey && "ctrl", ev.altKey && "alt", ev.metaKey && "super"].filter(Boolean);
  sendScreen({ type: "key", key: [...mods, k].join("+") });
});

document.addEventListener("dragover", (ev) => {
  const form = $(".composer form", main);
  if (!form || !ev.dataTransfer.types.includes("Files")) return;
  ev.preventDefault();
  form.classList.add("drop");
});

document.addEventListener("dragleave", (ev) => {
  if (!ev.relatedTarget) $(".composer form", main)?.classList.remove("drop");
});

document.addEventListener("drop", (ev) => {
  const form = $(".composer form", main);
  if (!form || !ev.dataTransfer.files.length) return;
  ev.preventDefault();
  form.classList.remove("drop");
  attach(form, [...ev.dataTransfer.files]);
});

window.addEventListener("hashchange", () => app.settings && render());
boot().catch((e) => (main.innerHTML = `<div class="page"><div class="empty"><h2>mun isn't reachable</h2><div>${esc(e.message)}</div></div></div>`));

document.addEventListener("input", (ev) => {
  const el = ev.target;
  if (el.name === "target" && el.form?.dataset.form === "rule") return rulePart();
  if (!el.dataset.search) return;
  app.find = el.value.trim().toLowerCase();
  if (el.dataset.search === "chat") {
    app.rows = PAGE;
    showChat();
  } else if (app.logs) showLog();
});
