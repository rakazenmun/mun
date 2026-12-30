import { odd } from "../asks.js";
import { goalButton, goalBox, goalLine } from "../goal.js";
import { agentById, names, app, goalOf, short, api, reposOf, editor } from "../state.js";
import { esc, statusPill, doing, controls, aria, thinks, span, $, md, src } from "../text.js";
import { scrollEnd, main, rerender, atEnd, drawSoon, toast } from "../draw.js";
import { openSheet } from "../sheet.js";
import { screenCtl, shown, screenState, screenNote } from "../screen.js";
import { clip } from "../composer.js";
import { saidHtml, rulesHtml, showGuide, showSkills } from "./rules.js";
import { catchUp, eventHtml, wasOpen } from "../events.js";
import { loadChanges, stepLines } from "./changes.js";
import { schedulesHtml, triggersHtml } from "../sheets/schedule.js";
import { loadGit, checkPr } from "../sheets/pr.js";
import { showSpend } from "../sheets/spend.js";
import { paintBusy } from "./chat.js";
import { paintPlans } from "../plans.js";
import { nowLine, put, slow, slowLine } from "../now.js";
import { paintGetting } from "../free.js";
import { findPages, isOpen, showPage } from "../page.js";
import { canTerm, termOpen, showTerm } from "../terminal.js";

const repoIdeas = ["Tell me how this repo is laid out and where to start", "Run the tests and fix what fails", "Find a bug, show me where it is and fix it"];
const ideas = ["Make a page called todo.html with a todo list I can use", "Find the 5 biggest files in my Downloads folder", "Read news.ycombinator.com and tell me the top 5 stories"];

export function livePage(id) {
  const a = agentById(id);
  if (!a) return `<div class="page"><div class="empty"><h2>That agent is gone</h2></div></div>`;
  return `<div class="page">
    <div class="head sticky"><div><h1><span data-agent="${a.id}" title="Double-click to edit">${esc(a.name)}</span> <span id="live-pill">${statusPill(a)}</span>${a.lead ? `<span class="tag">Lead</span>` : ""}${a.full ? `<span class="tag danger">Full access</span>` : ""}</h1><div class="sub mono" id="live-model">${esc(a.model)} · ${esc(app.clis[a.keyId] ? a.keyLabel : names[a.provider] || "")}</div></div>
    <div class="tools"><span class="ctl" data-ctl="${a.id}">${controls(a)}</span><button class="btn look-for" data-act="find-here" title="Search this chat" aria-label="Search this chat"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/></svg></button><button class="btn" id="page-btn" data-act="page" aria-pressed="false" title="See the page it makes" hidden>Page</button>${canTerm() ? `<button class="btn" id="term-btn" data-act="shell" aria-pressed="false" title="Open a terminal in its folder (Ctrl+\`)">Terminal</button>` : ""}<a class="btn" href="#/agent/${a.id}/log">Log</a><a class="btn" href="#/agent/${a.id}/replay">Replay</a><button class="btn" data-act="actions" aria-haspopup="menu">Actions <span class="caret" aria-hidden="true">▾</span></button></div></div>
    <div class="split ${a.screen && app.settings.boxes ? "has-screen" : ""}">
      <div class="col-feed"><div class="feed" id="feed"><div class="ev-note">Loading…</div></div><div class="busy" id="now" hidden></div></div>
      <div class="panel">
        ${a.screen && app.settings.boxes ? `<div class="box"><h3 aria-level="2" aria-label="Screen">Screen<span class="screen-tools"><button class="btn small" data-act="full">Fullscreen</button><span class="screen-ctl">${screenCtl(a)}</span></span></h3><div class="screen ${a.held ? "held" : ""} ${shown(a) ? "on" : ""}" tabindex="0" role="group" ${aria(`${a.name}'s screen`)} data-id="${a.id}"><img alt="" src="/api/agents/${a.id}/screen?files=${app.pass}"><div class="screen-state">${screenState(a)}</div><span class="screen-live">Live</span><div class="screen-bar"><span class="screen-ctl">${screenCtl(a)}</span><button class="btn small" data-act="unfull">Exit Fullscreen</button></div></div><div class="muted" id="screen-note">${screenNote(a)}</div></div>` : ""}
        <div class="box" id="goal" ${goalPart(a.id) ? "" : "hidden"}>${goalPart(a.id)}</div>
        ${reposOf(a).filter((r) => r.git).map((r) => `<div class="box"><h3 aria-level="2">${r.name ? `Git in ${r.name}` : "Git"}</h3><div class="git" ${r.name ? "" : `id="git" `}data-repo="${r.name}"><span class="muted">Loading…</span></div></div>`).join("")}
        <div class="box"><h3 aria-level="2" aria-label="Setup">Setup<button class="link" data-act="edit-agent" aria-label="Edit setup">Edit</button></h3><div>${a.role ? esc(a.role) : `<span class="muted">No role yet</span>`}</div></div>
        <div class="box"><h3 aria-level="2" aria-label="Cost">Cost<span class="muted">Thinking: ${thinks[a.think] || "Medium"}</span></h3><div id="spend"><span class="muted">Loading…</span></div><div data-left="${a.keyId}" data-of="${a.id}"></div></div>
        <div class="box"><h3 aria-level="2" aria-label="${a.repos ? "Folders" : "Folder"}">${a.repos ? "Folders" : "Folder"}<span>${window.mun?.show && !a.repos ? `<button class="link" data-act="show" aria-label="Show folder">Show</button> · ` : ""}<button class="link" data-act="add-folder" aria-label="Add folder">Add</button></span></h3>${a.repos ? a.repos.map(repoRow).join("") : `<div class="muted mono path" title="${esc(a.folder)}">${esc(short(a.folder))}</div>`}<div class="files" id="files" style="margin-top:8px"></div></div>
        <div class="box"><h3 aria-level="2" aria-label="Changes">Changes<a class="link" href="#/agent/${a.id}/changes" aria-label="See All changes">See All</a></h3><div id="changes"><span class="muted">Loading…</span></div><mun-notes class="notes-short" data-agent="${a.id}" data-short></mun-notes></div>
        <div class="box"><h3 aria-level="2" aria-label="Schedules">Schedules<button class="link" data-act="add-schedule" aria-label="Add schedule">Add</button></h3><div id="schedules"></div></div>
        <div class="box"><h3 aria-level="2" aria-label="Triggers">Triggers<span><button class="link" data-act="add-hook" aria-label="Webhook trigger">Webhook</button> · <button class="link" data-act="add-trigger" aria-label="Repo trigger">Repo</button></span></h3><div id="triggers"></div></div>
        <div class="box"><h3 aria-level="2">Memory</h3><div id="notes"></div><form class="note-add" data-form="note"><input name="note" placeholder="Add a note it keeps" aria-label="Note" autocomplete="off"><button class="btn small" aria-label="Add note">Add</button></form></div>
        <div class="box"><h3 aria-level="2" aria-label="Rules">Rules<a class="link" href="#/rules" aria-label="See All rules">See All</a></h3><div id="said">${saidHtml(a.id)}</div></div>
        <div class="box" id="guide" hidden></div>
        <div class="box" id="skills" hidden></div>
        <div class="box"><h3 aria-level="2">Allowed always</h3>${a.full ? `<div class="muted">Everything. This agent has full access.</div>` : `<div id="rules"></div>`}</div>
        <div id="plug-panels"></div>
      </div>
    </div>
    <div class="composer"><div id="getting"></div><form data-form="say"><div class="fits" id="fits" hidden></div><div class="tray"></div><fieldset class="until" id="until" disabled hidden></fieldset>${clip}${goalButton}<textarea rows="1" placeholder="Message ${esc(a.name)}" ${aria(`Message ${a.name}`)} aria-autocomplete="list" name="text"></textarea><button class="send" title="Send" aria-label="Send">↑</button></form></div>
  </div>`;
}

export async function loadLive(id) {
  const [data, late] = await catchUp(api("GET", `/api/agents/${id}`));
  if (app.view !== "agent/" + id) return;
  app.live = { id, events: data.events, files: data.files, rules: data.rules, command: data.command, commands: data.commands, prev: new Set(data.files), raw: new Map() };
  const feed = document.getElementById("feed");
  feed.innerHTML = data.events.length ? data.events.map((e) => eventHtml(e, data.agent.name)).join("") : `<div id="hint"><div class="ev-note">Send a message below to give ${esc(data.agent.name)} its first task, or start from one of these.</div><div class="ideas">${(data.agent.git ? repoIdeas : ideas).map((t) => `<button class="btn" data-act="idea">${esc(t)}</button>`).join("")}</div></div>`;
  document.getElementById("files").innerHTML = filesHtml(data.files);
  showSpend(data.agent, data.spend);
  const rules = document.getElementById("rules");
  if (rules) rules.innerHTML = rulesHtml(data.rules);
  document.getElementById("notes").innerHTML = notesHtml(data.notes);
  showGuide(data.guide);
  showSkills(data.skills);
  document.getElementById("schedules").innerHTML = schedulesHtml(data.schedules);
  document.getElementById("triggers").innerHTML = triggersHtml(data.triggers);
  app.git = {};
  loadGit(id).then(() => checkPr(id));
  late.forEach(feedLive);
  linkFiles();
  paintNow();
  paintGetting();
  if (app.place?.view === app.view) for (const n of app.place.open) $(`#feed > details[data-n="${n}"]`, main)?.setAttribute("open", "");
  else scrollEnd(true);
  loadChanges(id);
  if (isOpen(id)) showPage(id);
  findPages(id).catch(() => {});
  if (canTerm() && termOpen(id)) showTerm(id);
}

export function paintNow() {
  const box = document.getElementById("now");
  const a = agentById(app.live?.id);
  if (!box || !a) return;
  const line = nowLine(a);
  const stick = atEnd();
  if (put(box, line ? `<span class="dot ${doing(a)}"></span><span>${line}${slow(a) ? `<br><span class="hint">${slowLine}</span>` : ""}</span>` : "")) scrollEnd(stick);
}

// boxes
const repoRow = (r, i) => `<div class="rule repo"><div class="what"><b>${r.name}</b><div class="muted mono path" title="${esc(r.folder)}">${esc(short(r.git?.repo || r.folder))}</div></div><span>${window.mun?.show ? `<button class="link" data-act="show" data-path="${r.name}:" aria-label="Show ${r.name}">Show</button>` : ""}${i && window.mun?.show ? " · " : ""}${i ? `<button class="link" data-act="drop-folder" data-repo="${r.name}" aria-label="Remove ${r.name}">Remove</button>` : ""}</span></div>`;

function filesHtml(files, fresh = new Set()) {
  if (!files.length) return `<div class="muted">Empty</div>`;
  return files.map((f) => {
    const depth = f.replace(/\/$/, "").split("/").length - 1;
    const name = f.replace(/:?\/$/, "").split("/").pop() + (f.endsWith("/") && !f.endsWith(":/") ? "/" : "");
    const file = !f.endsWith("/") && !/^\([\d,]+ more\)$/.test(name);
    return `<div style="padding-left:${depth * 14}px" class="${fresh.has(f) ? "fresh" : ""}">${file ? `<button class="file" data-act="peek-file" data-path="${esc(f)}" title="Open ${esc(name)}">${odd(name)}</button>` : `<span>${odd(name)}</span>`}${file && editor() ? `<button class="link" data-act="edit-file" data-edit="${esc(f)}" ${aria(`Open ${name} in ${editor()}`)}>Open</button>` : ""}</div>`;
  }).join("");
}

// the file names in what it wrote open the file too
function linkFiles() {
  const own = app.live.files.filter((f) => !f.endsWith("/"));
  for (const el of document.querySelectorAll("#feed :not(pre) > code")) {
    const name = el.textContent.trim().replace(/^\.\//, "");
    const hits = own.filter((f) => f === name || f.endsWith(`/${name}`));
    if (hits.length !== 1 || el.closest("button, a, summary")) continue;
    Object.assign(el, { className: "file-link", tabIndex: 0, title: `Open ${name}` });
    el.setAttribute("role", "button");
    el.dataset.act = "peek-file";
    el.dataset.path = hits[0];
  }
}

export async function peekFile(id, file) {
  const name = file.split("/").pop();
  if (/\.html?$/i.test(name) && app.live?.ready) return showPage(id, file.replace(/^([\w.-]+):\//, "$1:"));
  const show = () => window.mun.show(id, file).then((ok) => ok || toast("That file is gone."));
  if (window.mun?.show && /\.(html?|svg)$/i.test(name)) return show();
  const { text, more } = await api("POST", `/api/agents/${id}/peek`, { path: file });
  if (text === null) return window.mun?.show ? show() : toast(`${name} isn't text, so mun can't show it.`);
  openSheet(`<h2>${odd(name)}</h2><p class="mono">${agentById(id).repos ? "" : `${odd(short(agentById(id).folder))}/`}${odd(file)}</p><pre class="peek whole" tabindex="0">${text ? odd(text) : `<span class="muted">Empty</span>`}</pre>${more ? `<div class="hint">This is the start of it. The file is longer.</div>` : ""}<div class="actions">${window.mun?.show ? `<button class="btn" data-act="show" data-path="${esc(file)}">Show in Folder</button>` : ""}<button class="btn blue" data-act="close">Done</button></div>`);
}

export async function openDoc(id, name) {
  const text = await fetch(src(id)).then((r) => (r.ok ? r.text() : null));
  if (text === null) return toast("That file is gone.");
  if (text.includes("\0") || text.includes("\ufffd")) return toast(`${name} isn't text, so mun can't show it.`);
  openSheet(`<h2>${odd(name)}</h2><pre class="peek whole" tabindex="0">${text ? odd(text.slice(0, 200000)) : `<span class="muted">Empty</span>`}</pre>${text.length > 200000 ? `<div class="hint">This is the start of it. The file is longer.</div>` : ""}<div class="actions"><button class="btn blue" data-act="close">Done</button></div>`);
}

export async function refreshFiles(id) {
  const data = await api("GET", `/api/agents/${id}/files`);
  if (!app.live || app.live.id !== id) return;
  const fresh = new Set(data.files.filter((f) => !app.live.prev.has(f)));
  app.live.files = data.files;
  document.getElementById("files").innerHTML = filesHtml(data.files, fresh);
  linkFiles();
}

export function notesHtml(notes) {
  return notes.map((n, i) => `<div class="rule"><div class="what">${esc(n)}</div><button class="link" data-act="forget" data-i="${i + 1}" ${aria(`Remove ${n}`)}>Remove</button></div>`).join("");
}

// test
const shows = (g) => g && (g.command || g.round || g.state === "check" || g.state === "stop");
const goalPart = (id) => (shows(goalOf(id)) ? `<h3 aria-level="2">${goalOf(id).command ? "Test" : "Check"}</h3>${goalBox(goalOf(id), span)}` : "");

function untilNow() {
  const { id, command, commands } = app.live;
  const g = goalOf(id);
  if (!commands) return { command, tries: g?.most };
  const repos = Object.keys(commands);
  const repo = repos.find((n) => n === g?.repo) || repos.find((n) => commands[n]) || repos[0];
  return { command: commands[repo], tries: g?.most, repo, repos };
}

export function untilRow(on, quiet) {
  const row = document.getElementById("until");
  Object.assign(row, { hidden: !on, disabled: !on, innerHTML: on ? goalLine(untilNow(), true) : "" });
  $(".until-open", main).setAttribute("aria-expanded", on);
  if (on && !quiet) $("input", row).focus();
  paintPlans();
}

export function paintGoal(g) {
  const a = agentById(g.agentId);
  if (!a) return;
  if (app.live?.id === a.id) {
    const box = document.getElementById("goal");
    box.innerHTML = goalPart(a.id);
    box.hidden = !box.innerHTML;
    document.getElementById("live-pill").innerHTML = statusPill(a);
    $(`[data-ctl="${a.id}"]`, main).innerHTML = controls(a);
  }
  paintBusy();
  paintNow();
  rerender();
}

// feed
const ROWS = 600;

function drawText(n) {
  const text = app.live?.raw.get(n);
  const el = text !== undefined && $(`#feed > .ev-think[data-n="${n}"], #feed > .ev-text[data-n="${n}"]`, main);
  if (!el || el.open === false) return;
  const stick = atEnd();
  (el.querySelector(".body") || el).innerHTML = md(text);
  scrollEnd(stick);
}

export function feedLive(p) {
  if (p.op === "event") {
    if (!app.live || app.live.id !== p.event.agentId) return;
    document.getElementById("hint")?.remove();
    if (p.event.type === "msg") app.live.events = app.live.events.filter((e) => e.n !== p.event.n).concat(p.event);
    const html = eventHtml(p.event);
    const old = [...main.querySelectorAll(`#feed > [data-n="${p.event.n}"]`)].at(-1);
    const stick = atEnd() || (!old && p.event.type === "msg" && p.event.from === "user" && p.event.dir !== "out");
    app.live.raw.delete(p.event.n);
    if (old) {
      const open = wasOpen(old) || !!p.event.why;
      old.insertAdjacentHTML("afterend", html);
      old.nextElementSibling.open = open;
      old.remove();
    } else document.getElementById("feed").insertAdjacentHTML("beforeend", html);
    linkFiles();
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

document.addEventListener("toggle", (ev) => {
  if (ev.target.matches?.(".ev-tool[data-change]")) stepLines(ev.target);
  if (ev.target.matches?.(".ev-think") && ev.target.open) drawText(Number(ev.target.dataset.n));
}, true);
