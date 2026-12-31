import { askLine, unhide } from "../asks.js";
import { projectName, here, app, agentById, api, reposOf } from "../state.js";
import { esc, lastOf, aria, plain, doing, total, kilo, gbs, spentLine, statusPill, dotOf, $ } from "../text.js";
import { main } from "../draw.js";
import { shown, screenState, paintScreen } from "../screen.js";
import { offersHere, chatHtml } from "./chat.js";
import { raceWaits } from "./race.js";
import { mergesHere, waits } from "./merge.js";
import { scoreLine } from "./scores.js";
import { limitsHtml } from "../plans.js";
import { away, paintAway, read, told } from "../away.js";
import { asksYou } from "../catchup.js";

export function dashPage() {
  return `<div class="page">
    <div class="head"><div><h1>Dashboard</h1><div class="sub">Everything in ${esc(projectName())}, and what needs you.</div></div></div>
    <div id="dash-catchup"></div>
    <div id="dash-needs"></div>
    <div class="stats" id="dash-stats"></div>
    <div id="dash-limits"></div>
    <section class="group"><div class="group-head"><h2>Agents</h2></div><div class="list" id="dash-agents"></div></section>
    <section class="group" id="dash-screens-box"><div class="group-head"><h2>Screens</h2></div><div class="grid" id="dash-screens"></div></section>
    <section class="group"><div class="group-head"><h2>Chat</h2><a class="link" href="#/chat">Open Chat</a></div><div class="room dash-chat" id="dash-chat"></div></section>
    <section class="group"><div class="group-head"><h2>Scores</h2></div><div class="list"><a class="row" href="#/scores"><span class="grow" id="dash-scores">${scoreLine(app.scores)}</span><span class="chev" aria-hidden="true">›</span></a></div></section>
    <div id="plug-panels"></div>
  </div>`;
}

// a report you read is done with, a question still waits for you
const reads = JSON.parse(localStorage.getItem("mun-read") || "{}");

export function reading() {
  if (app.view === "boss") for (const j of app.boss?.jobs || []) if (j.agentId) reads[j.agentId] = Date.now();
  const id = app.view === "chat" ? `chat ${app.project}` : /^agent\/\w+$/.test(app.view || "") && app.view.split("/")[1];
  if (id) reads[id] = Date.now();
  if (id || app.view === "boss")
    localStorage.setItem("mun-read", JSON.stringify(reads));
}

function settled(m) {
  if (m.from === "mun") return false;
  const a = here("agents").find((x) => x.name === m.from);
  if (!a) return true;
  if (reposOf(a).some((r) => r.git?.last?.at > m.at)) return true;
  return !asksYou(m.text) && Math.max(reads[a.id] || 0, reads[`chat ${app.project}`] || 0) > m.at;
}

export function unanswered() {
  const told = new Set();
  const out = [];
  for (const m of here("chat").reverse()) {
    if (m.from === "user") told.add(m.to);
    else if (m.to === "user" && !m.quiet && !(m.from === "mun" ? told.size : told.has(m.from)) && !told.has("everyone") && !read(m) && !settled(m)) out.push(m);
  }
  return out.reverse();
}

const WROTE = 50;

function needs() {
  const b = app.box;
  const said = told();
  const out = app.requests.filter((r) => !said.ask(r)).map((r) => `<div class="row"><span class="grow"><b>${esc(r.agent)}</b> ${esc(askLine(unhide(r)))}</span><button class="btn blue small" data-act="review" data-id="${r.id}" ${aria(`Review ${r.agent}'s request`)}>Review</button></div>`);
  for (const a of here("agents")) {
    const go = (text) => out.push(`<a class="row" href="#/agent/${a.id}"><span class="grow"><b>${esc(a.name)}</b> ${esc(text)}</span><span class="chev" aria-hidden="true">›</span></a>`);
    if (a.status === "error" && !said.agent(a)) go(a.last ? `stopped with an error: ${a.last}` : "stopped with an error");
    if (a.status === "budget" && !said.agent(a)) go("is over its budget");
    if (a.cut && !said.agent(a)) go("was working when mun closed");
    if (a.held) go("is waiting for you to hand its screen back");
    const s = b.screens?.[a.id];
    if (a.screen && s?.stage === "error") go(`has a screen error: ${s.error}`);
  }
  for (const o of offersHere()) if (o.state === "open") out.push(`<a class="row" href="#/chat"><span class="grow"><b>${esc(agentById(o.agentId).name)}</b> has a rule for you: ${esc(o.text)}</span><span class="chev" aria-hidden="true">›</span></a>`);
  if (raceWaits() && !said.race) out.push(`<a class="row" href="#/race"><span class="grow"><b>Race</b> is done. Pick the copy to keep.</span><span class="chev" aria-hidden="true">›</span></a>`);
  for (const m of mergesHere()) out.push(`<a class="row" href="#/merge/${m.id}"><span class="grow"><b>${esc(m.name)}</b> ${esc(waits(m))}</span><span class="chev" aria-hidden="true">›</span></a>`);
  const wrote = unanswered().filter((m) => !said.msg(m));
  const older = Math.max(0, wrote.length - WROTE);
  if (older) out.push(`<a class="row" href="#/chat"><span class="grow muted">${older.toLocaleString("en-US")} older message${older === 1 ? "" : "s"}</span><span class="chev" aria-hidden="true">›</span></a>`);
  for (const m of wrote.slice(older)) out.push(`<a class="row" href="#/chat"><span class="grow"><b>${esc(m.from)}</b> wrote to you: ${esc(plain(m.text).slice(0, 140))}</span><span class="chev" aria-hidden="true">›</span></a>`);
  if (app.wall.on && app.wall.status === "error") out.push(`<a class="row" href="#/settings/walls"><span class="grow"><b>Walls</b> ${esc(app.wall.why)}</span><span class="chev" aria-hidden="true">›</span></a>`);
  if (app.settings.boxes && b.status === "error") out.push(`<a class="row" href="#/boxlog"><span class="grow"><b>Boxes</b> ${esc(b.error)}</span><span class="chev" aria-hidden="true">›</span></a>`);
  return out.length ? `<section class="group"><div class="group-head"><h2>Needs You<span class="count">${out.length + Math.max(0, older - 1)}</span></h2></div><div class="list needs">${out.join("")}</div></section>` : away() ? "" : `<div class="banner calm"><span>Nothing needs you right now.</span></div>`;
}

const ramOf = (a) => app.box.boxes?.find((x) => x.name.startsWith(`mun-${a.id}-`))?.size;

function dashStats() {
  const list = here("agents");
  const b = app.box;
  const { past } = app.projects.find((p) => p.id === app.project) || {};
  const all = past ? [...list, { spent: past }] : list;
  const tokens = all.reduce((n, a) => n + (a.spent ? (a.spent.input || 0) + (a.spent.output || 0) : 0), 0);
  const tile = (n, label) => `<div class="stat"><b>${n}</b><span>${label}</span></div>`;
  return [
    tile(`${list.filter((a) => ["working", "testing", "checking"].includes(doing(a))).length} of ${list.length}`, "Agents working"),
    tile(list.filter((a) => ["idle", "paused"].includes(doing(a)) || a.paused).length, "Idle or paused"),
    tile(total(all), `Spent · ${kilo(tokens)} tokens`),
    app.settings.boxes ? tile(gbs(b.used || 0), `RAM in ${b.boxes?.length || 0} box${b.boxes?.length === 1 ? "" : "es"}${b.vm ? ` · Linux VM ${gbs(b.vm)}` : ""}`) : "",
  ].join("");
}

function dashAgent(a) {
  const ram = ramOf(a);
  return `<a class="row mate" href="#/agent/${a.id}"><span class="dot ${dotOf(a)}"></span><span class="grow"><b>${esc(a.name)}</b> <span class="muted mono">${esc(a.model)}</span><div class="muted one">${esc(lastOf(a))}</div></span><span class="muted">${ram ? `${gbs(ram)} RAM` : ""}</span><span class="muted">${spentLine(a)}</span>${statusPill(a)}<span class="chev" aria-hidden="true">›</span></a>`;
}

function dashScreens() {
  const list = here("agents").filter((a) => a.screen && app.settings.boxes);
  $("#dash-screens-box", main).hidden = !list.length;
  const box = $("#dash-screens", main);
  const ids = list.map((a) => a.id).join();
  if (box.dataset.ids !== ids) {
    box.dataset.ids = ids;
    box.innerHTML = list.map((a) => `<div class="card mini go"><div class="top"><b><a class="open" href="#/agent/${a.id}">${esc(a.name)}</a></b>${statusPill(a)}</div><div class="screen ${shown(a) ? "on" : ""}" data-id="${a.id}"><img alt="" src="/api/agents/${a.id}/screen?files=${app.pass}"><div class="screen-state">${screenState(a)}</div><span class="screen-live">Live</span></div></div>`).join("");
  }
  paintScreen();
}

export const countBoxes = () => app.view === "dashboard" && app.settings.boxes && !document.hidden && api("POST", "/api/box/look").catch(() => {});
setInterval(countBoxes, 10000);
document.addEventListener("visibilitychange", countBoxes);

export function paintDash() {
  if (app.view !== "dashboard") return;
  paintAway();
  $("#dash-needs", main).innerHTML = needs();
  $("#dash-stats", main).innerHTML = dashStats();
  const list = here("agents");
  $("#dash-agents", main).innerHTML = list.length ? list.map(dashAgent).join("") : `<div class="row muted">No agents yet.</div>`;
  dashScreens();
  $("#dash-limits", main).innerHTML = limitsHtml();
  const chat = here("chat").slice(-4);
  $("#dash-chat", main).innerHTML = chat.length ? chat.map((m) => chatHtml(m)).join("") : `<div class="muted">No messages yet.</div>`;
}
