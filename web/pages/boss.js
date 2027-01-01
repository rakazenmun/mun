import { odd } from "../asks.js";
import { app, api, agentById, goodKey, names } from "../state.js";
import { $, aria, controls, dotOf, esc, long, md, statusPill, thinks, wordOf } from "../text.js";
import { main, newest, scrollEnd, render, atEnd } from "../draw.js";
import { clip, fit } from "../composer.js";
import { openSheet } from "../sheet.js";
import { showSpend } from "../sheets/spend.js";
import { first, loadModels } from "../sheets/agent.js";
import { mergeSheet } from "../sheets/merge.js";
import { catchUp, eventHtml } from "../events.js";
import { mic } from "../voice.js";
import { feedLive, paintNow } from "./agent.js";

const ideas = ["Start two agents that each fix one bug in my repo", "What is everyone working on?", "Have one agent add a feature, and another one test it after"];

export const bossNow = () => app.boss?.agent;
export const jobById = (id) => app.boss?.jobs.find((j) => j.id === id);

const both = (l) => (l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : l[0] || "");
const baseOf = (p) => String(p || "").split(/[\\/]/).pop();

// how a job stands, live while its agent works
function stand(j) {
  const a = agentById(j.agentId);
  if (j.state === "later") {
    const left = j.after.map(jobById).filter((x) => x && x.state !== "done").map((x) => x.name);
    const never = j.after.some((id) => !["later", "on", "asks", "stuck", "stopped", "done"].includes(jobById(id)?.state));
    return ["later", left.length && !never ? `Starts when ${both(left)} ${left.length > 1 ? "are" : "is"} done` : "Waits for you"];
  }
  if (j.state === "on") return a ? [dotOf(a), wordOf(a)] : ["idle", "Starting"];
  return { done: ["idle end-passed", "Done"], asks: ["waiting", "Has a question for you"], stuck: ["error", "Didn't finish"], stopped: ["idle end-stopped", "Stopped"], dropped: ["idle", "Taken back"], gone: ["idle", "Deleted"], archived: ["idle", "In the archive"] }[j.state] || ["idle", ""];
}

const open = (id, name, text = "Open") => (agentById(id) ? `<a class="btn small" href="#/agent/${id}" ${aria(`${text} ${name}`)}>${text}</a>` : "");

function cardIn(j) {
  const [dot, word] = stand(j);
  return `<div class="line"><span class="dot ${dot}" aria-hidden="true"></span><span class="grow"><b>${esc(j.name)}</b>${j.place && !j.place.includes("sandboxes") ? ` <span class="muted">in ${odd(baseOf(j.place))}</span>` : ""}</span><span class="muted">${esc(word)}</span></div>
    ${j.text ? `<div class="what">${odd(j.text)}</div>` : ""}
    ${j.state === "later" ? `<div class="ctl"><button class="btn small" data-act="boss-now" data-job="${j.id}" ${aria(`Start ${j.name} now`)}>Start Now</button><button class="btn small" data-act="boss-drop" data-job="${j.id}" ${aria(`Take back ${j.name}`)}>Take Back</button></div>` : j.state === "on" && agentById(j.agentId) ? `<div class="ctl">${open(j.agentId, j.name)}</div>` : ""}`;
}

export function jobCard(e) {
  // mun keeps the newest jobs, so an old card knows only the name
  const j = jobById(e.crew) || { id: e.crew, name: e.label, state: "", after: [] };
  return `<div class="ev-job" data-n="${e.n}" data-job="${j.id}">${cardIn(j)}</div>`;
}

const says = { done: "is done", asks: "has a question for you", stuck: "didn't finish", stopped: "was stopped", gone: "was deleted" };

export function endCard(e) {
  const a = agentById(e.id);
  const n = e.files?.length + (e.extra || 0);
  const sub = [n ? `Changed ${n > 3 ? `${n} files` : e.files.map(odd).join(", ")}` : e.empty ? "No files changed" : "", e.bad && `Its last command failed: <span class="mono">${odd(e.bad)}</span>`].filter(Boolean).join(". ");
  const text = e.said || "";
  const body = text && (long(text) ? `<details><summary>What it wrote</summary><div class="md">${md(text)}</div></details>` : `<div class="md">${md(text)}</div>`);
  const git = a && (a.git || a.repos?.some((r) => r.git));
  return `<div class="ev-crew end-${e.state}" data-n="${e.n}"><div class="line"><span class="grow"><b>${esc(e.name)}</b> ${says[e.state] || ""}</span></div>${sub ? `<div class="sub">${sub}</div>` : ""}${e.line ? `<div class="sub">${odd(e.line)}</div>` : ""}${body}${a ? `<div class="ctl">${e.state === "asks" && jobById(e.job)?.state === "asks" ? `<button class="btn small blue" data-act="boss-reply" data-job="${e.job}" data-name="${esc(e.name)}" ${aria(`Answer ${e.name}`)}>Answer</button>` : ""}${open(e.id, e.name)}${n ? `<a class="btn small" href="#/agent/${e.id}/changes" ${aria(`Changes of ${e.name}`)}>Changes</a>` : ""}${n && git && !a.repos && e.state === "done" ? `<button class="btn small" data-act="boss-merge" data-id="${e.id}" ${aria(`Merge ${e.name}`)}>Merge…</button>` : ""}</div>` : ""}</div>`;
}

// page
const sorted = () => [...(app.boss?.jobs || [])].sort((a, b) => busy.includes(b.state) - busy.includes(a.state) || (b.end || b.at) - (a.end || a.at));
const busy = ["on", "later", "asks", "stuck"];

function listHtml() {
  const list = sorted().filter((j) => !["dropped", "gone", "archived"].includes(j.state)).slice(0, 12);
  return list.length ? list.map((j) => {
    const [dot, word] = stand(j);
    const line = `<span class="dot ${dot}" aria-hidden="true"></span><span class="grow one">${esc(j.name)}</span><span class="muted one">${esc(word)}</span>`;
    return agentById(j.agentId) ? `<a class="crew-row" href="#/agent/${j.agentId}">${line}</a>` : `<div class="crew-row">${line}</div>`;
  }).join("") : `<div class="muted">None yet. The ones it starts show here.</div>`;
}

const modelLine = (a) => `${esc(a.model)} · ${esc(app.clis[a.keyId] ? a.keyLabel : names[a.provider] || "")}`;

export function bossPage() {
  const a = bossNow();
  const head = `<div class="head sticky"><div><h1>Boss <span id="live-pill">${a ? statusPill(a) : ""}</span></h1><div class="sub">Say what you want done. It starts your agents, and mun tells you here when each one is done.</div></div>`;
  if (!a) return `<div class="page">${head}</div><div class="empty" id="boss-none"><div>Loading…</div></div></div>`;
  return `<div class="page">
    ${head}<div class="tools"><span class="ctl" data-ctl="${a.id}">${controls(a)}</span><button class="btn" data-act="boss-set">Settings</button><button class="btn" data-act="boss-clear">Clear</button></div></div>
    <div class="split">
      <div class="col-feed"><div class="feed" id="feed"><div class="ev-note">Loading…</div></div><div class="busy" id="now" hidden></div></div>
      <div class="panel">
        <div class="box"><h3 aria-level="2">Its agents</h3><div id="crew">${listHtml()}</div></div>
        <div class="box"><h3 aria-level="2">Cost</h3><div id="spend"><span class="muted">Loading…</span></div><div class="muted" style="margin-top:6px">Only this chat. Each agent has its own cost on its page.</div></div>
        <div class="box"><h3 aria-level="2">Model</h3><div class="mono" id="live-model">${modelLine(a)}</div></div>
      </div>
    </div>
    <div class="composer">${newest}<form data-form="boss"><div class="tray"></div>${clip}<textarea rows="1" placeholder="What do you want done?" aria-label="Message the boss" aria-autocomplete="list" name="text"></textarea>${mic()}<button class="send" title="Send" aria-label="Send">↑</button></form></div>
  </div>`;
}

export async function loadBoss() {
  if (!bossNow()) {
    try {
      app.boss = await api("POST", "/api/boss/open");
    } catch (err) {
      const box = document.getElementById("boss-none");
      if (box) box.innerHTML = `<h2>It needs a model first</h2><div>${esc(err.message)}</div><button class="btn blue" data-act="add-key">Add API Key</button><a class="btn" href="#/agents">Open Agents</a>`;
      return;
    }
    if (app.view !== "boss") return;
    main.innerHTML = bossPage();
  }
  const { id } = bossNow();
  const [data, late] = await catchUp(api("GET", `/api/agents/${id}`));
  if (app.view !== "boss") return;
  app.live = { id, events: data.events, files: [], rules: [], prev: new Set(), raw: new Map(), said: new Map(data.events.map((e) => [e.n, e.text])) };
  document.getElementById("feed").innerHTML = data.events.length ? data.events.map((e) => eventHtml(e, data.agent.name)).join("") : `<div id="hint"><div class="ev-note">Write below, or start from one of these.</div><div class="ideas">${ideas.map((t) => `<button class="btn" data-act="idea">${esc(t)}</button>`).join("")}</div></div>`;
  showSpend(data.agent, data.spend);
  late.forEach(feedLive);
  paintBoss();
  paintNow();
  scrollEnd(true);
}

export function paintBoss() {
  if (app.view !== "boss") return;
  const a = bossNow();
  const pill = document.getElementById("live-pill");
  if (!a || !pill) return;
  pill.innerHTML = statusPill(a);
  const ctl = $(`[data-ctl="${a.id}"]`, main);
  if (ctl && ctl.innerHTML !== controls(a)) ctl.innerHTML = controls(a);
  document.getElementById("live-model").innerHTML = modelLine(a);
  const list = document.getElementById("crew");
  const html = listHtml();
  if (list.dataset.was !== html) {
    list.dataset.was = html;
    list.innerHTML = html;
  }
  const stick = atEnd();
  for (const el of main.querySelectorAll("#feed > [data-job]")) {
    const j = jobById(el.dataset.job);
    const now = j && cardIn(j);
    if (!now || el.dataset.was === now) continue;
    const on = el.contains(document.activeElement) && document.activeElement.dataset.act;
    el.dataset.was = now;
    el.innerHTML = now;
    if (on) ($(`[data-act="${on}"]`, el) || $("a, button", el))?.focus({ preventScroll: true });
  }
  const seen = new Set();
  for (const el of [...main.querySelectorAll('#feed [data-act="boss-reply"]')].reverse()) {
    if (jobById(el.dataset.job)?.state !== "asks" || seen.has(el.dataset.job)) el.remove();
    seen.add(el.dataset.job);
  }
  scrollEnd(stick);
}

export function bossJobs(p) {
  app.boss ||= { agent: null, jobs: [] };
  if (p.all) app.boss.jobs = p.jobs;
  else for (const j of p.jobs) {
    const i = app.boss.jobs.findIndex((x) => x.id === j.id);
    if (i < 0) app.boss.jobs.push(j);
    else app.boss.jobs[i] = j;
  }
  paintBoss();
}

export function bossAgent(a) {
  const fresh = !bossNow();
  app.boss = { jobs: [], ...app.boss, agent: a };
  if (fresh && app.view === "boss") return render();
  paintBoss();
  paintNow();
}

export function bossSheet() {
  const a = bossNow();
  const key = app.keys.find((k) => k.id === a.keyId) || goodKey();
  openSheet(`<h2>Boss Settings</h2><p>A small, cheap model is enough here. The agents it starts use the model your other agents in that folder use, or the one you name.</p>
  <form data-form="boss-set">
    <label>API key or app</label><select name="keyId">${app.keys.map((k) => `<option value="${k.id}" ${k.id === key.id ? "selected" : ""}>${esc(k.label)}</option>`).join("")}</select>
    <label>Model</label><input name="model" list="models" autocomplete="off" value="${esc(a.model || first(key)[0] || "")}" placeholder="Loading models…"><datalist id="models"></datalist>
    <label>Thinking</label><select name="think">${Object.entries(thinks).map(([v, t]) => `<option value="${v}" ${v === a.think ? "selected" : ""}>${t}</option>`).join("")}</select>
    <label>Budget</label><div class="money"><span>$</span><input name="cap" type="number" min="0" step="0.5" value="${a.cap || ""}" placeholder="No cap"></div>
    <div class="hint">This is for the boss's own calls. Its agents don't count.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Save</button></div>
  </form>`);
  loadModels(key.id);
}

export async function bossAct(act, el) {
  const { job, id, name } = el.dataset;
  if (act === "boss-set") return bossSheet();
  if (act === "boss-now") return api("POST", `/api/boss/jobs/${job}/now`);
  if (act === "boss-drop") return api("DELETE", `/api/boss/jobs/${job}`);
  const later = (app.boss?.jobs || []).filter((j) => j.state === "later").map((j) => j.name);
  if (act === "boss-clear") return confirm(`Clear this chat? Your agents stay, and the ones at work go on.${later.length ? ` ${both(later)} ${later.length > 1 ? "haven't" : "hasn't"} started yet and won't start anymore.` : ""}`) && api("POST", "/api/boss/clear");
  if (act === "boss-merge") return mergeSheet(id);
  const box = $(".composer textarea", main);
  box.value = `@${name} ${box.value}`;
  fit(box);
  box.focus();
}
