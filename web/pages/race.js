import { odd, sign } from "../asks.js";
import * as lines from "../lines.js";
import { here, short, app, agentById, raceNow, api, reposOf } from "../state.js";
import { esc, pill, isFree, planned, spentText, span, kilo, many, aria, bubble, filesOf, tint, $, md } from "../text.js";
import { main, render, drawSoon } from "../draw.js";
import { pin, up } from "../places.js";
import { readyHtml } from "../sheets/ready.js";
import { eventHtml, catchUp, liveOutput, steps } from "../events.js";

const paged = (r) => r.status === "open" && app.rpages?.id === r.id && app.rpages;

async function findRace(r) {
  const ids = r.lanes.filter((l) => l.id).map((l) => l.id);
  const got = await Promise.all(ids.map((id) => api("GET", `/api/agents/${id}/page`).catch(() => ({}))));
  if (raceNow()?.id !== r.id || !got.some((x) => x.ready && x.pages?.length)) return;
  app.rpages = { on: false, ...paged(r), id: r.id };
  const box = app.view === "race" && document.getElementById("race-tools");
  if (box) box.innerHTML = raceTools(raceNow());
}

export function flipRace() {
  const r = raceNow();
  const now = paged(r);
  now.on = !now.on;
  if (!now.on) for (const l of r.lanes) api("DELETE", `/api/agents/${l.id}/page`).catch(() => {});
  r.lanes.forEach((l, i) => ($(`.lane[data-lane="${i}"] .lane-page`, main).innerHTML = lanePage(r, l)));
  document.getElementById("race-tools").innerHTML = raceTools(r);
  $('[data-act="race-pages"]', main).focus();
}

const lanePage = (r, l) => (paged(r)?.on && l.id ? `<mun-page data-agent="${l.id}" data-name="${esc(l.name)}"></mun-page>` : "");

const testing = (l) => ["ask", "line", "running"].includes(l.test?.state);
export const raceOn = (r) => r.status === "open" && r.lanes.some((l) => ["ready", "running"].includes(l.state) || testing(l));
export const raceWaits = () => here("races").some((r) => r.status === "open" && !raceOn(r));
export const testWords = { ask: "Waiting for your OK", line: "Getting ready", running: "Running", pass: "Passed", fail: "Failed", late: "Took too long", stopped: "Stopped", denied: "Not allowed", error: "Didn't run" };
export const laneWords = { ready: "Starting", done: "Done", stopped: "Stopped", cut: "Stopped", error: "Error", budget: "Over budget" };

function raceForm() {
  const list = here("agents");
  if (list.length < 2) return `<div class="empty"><h2>Add two agents first</h2><div>A race needs at least two agents in this project.</div><a class="btn blue" href="#/agents">Agents</a></div>`;
  const all = list.flatMap((a) => reposOf(a).map((r) => ({ folder: r.folder, name: r.name ? `${a.name} in ${r.name}` : a.name })));
  const spots = [...new Set(all.map((x) => x.folder))];
  return `<form class="debate-new" data-form="race">
    <label>Job</label><textarea name="job" rows="3" placeholder="Fix the date bug in report.py" required></textarea>
    <label>Agents</label><div class="checks racers">${list.map((a, i) => `<label class="check"><input type="checkbox" name="ids" value="${a.id}" ${i < 2 ? "checked" : ""}><span>${esc(a.name)} <span class="muted mono">${esc(a.model)}</span>${a.full ? ` <span class="tag danger">Full access</span>` : ""}</span></label>`).join("")}</div>
    <div class="hint">Each one does the whole job, so three agents use about three times the tokens. Local models take turns.</div>
    <div class="fits" id="fits" hidden></div>
    <label>Folder</label><select name="spot">${spots.map((f) => `<option value="${esc(f)}">${esc(all.filter((x) => x.folder === f).map((x) => x.name).join(", "))} · ${esc(short(f))}</option>`).join("")}<option value="">Another folder…</option></select>
    <div class="pick" hidden><input name="folder" autocomplete="off" spellcheck="false" aria-label="Folder path" placeholder="~/code/myapp">${window.mun ? `<button type="button" class="btn" data-act="pick-folder">Choose…</button>` : ""}</div>
    <div class="hint">Every agent gets its own copy. Your folder stays as it is until you keep one.</div>
    ${list.some((a) => a.full) ? `<div class="hint danger">An agent with full access can still change your real folder with a command.</div>` : ""}
    <label>Test command</label><input name="test" class="mono" autocomplete="off" spellcheck="false" placeholder="Optional, like npm test">
    <div class="hint">When an agent is done, mun runs this on its copy and shows if it passed.</div>
    <details class="extra"><summary>More options<span class="set ready-set"></span></summary>${readyHtml()}</details>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button class="btn blue">Start Race</button></div>
  </form>`;
}

export function lanePill(l) {
  const now = l.state === "running" && l.now;
  if (now) return now.line && now.status === "working" ? `<span class="pill"><span class="dot"></span>Waiting its turn</span>` : pill(now.status, now.until);
  return `<span class="pill ${["error", "budget"].includes(l.state) ? l.state : ""}">${laneWords[l.state] || ""}</span>`;
}

export function laneNums(l) {
  const s = l.spent;
  const price = isFree(l) ? "Free" : planned(l, s) ? "In your plan" : s ? spentText(s) : "$0";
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

export function laneFiles(r, l, i) {
  const n = l.count || 0;
  const can = r.status === "open" || (r.status === "kept" && r.winner === i);
  const row = (f, k) => {
    const id = `race/${r.id}/${i}/${f.path}`;
    const num = f.plus === undefined ? "" : `<span class="muted nums">${f.plus ? `<span class="plus">+${f.plus}</span>` : ""}${f.minus ? ` <span class="minus">−${f.minus}</span>` : ""}</span>`;
    const body = `${sign(f.how)}<span class="mono">${odd(f.path)}</span>${num}`;
    return can ? `<button class="cf ${f.how}" data-act="race-diff" data-lane="${i}" data-n="${k}" data-k="${esc(id)}" data-file="${esc(f.path)}" aria-expanded="${app.diffs.has(id)}">${body}</button>${app.diffs.get(id) ?? ""}` : `<div class="cf ${f.how}">${body}</div>`;
  };
  const all = app.files.get(`${r.id}/${i}/${r.status}/${l.sum}`) || l.files;
  const out = [];
  if (l.left?.some((x) => x.why !== "ignored")) out.push(`Left out: ${l.left.filter((x) => x.why !== "ignored").map((x) => `${odd(x.path)} (${x.why === "link" ? "a link" : "a file that became a folder, or the other way"})`).join(", ")}`);
  if (r.status === "kept" && l.joined?.length) out.push(`Your own changes stayed in ${l.joined.map((f) => odd(f)).join(", ")}`);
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
    <div class="lane-page">${lanePage(r, l)}</div>
    ${r.status === "open" ? `<div class="lane-feed" tabindex="0" role="group" ${aria(`${l.name}'s steps`)}>${laneSteps(l, i)}</div>` : ""}
    <div class="lane-end">${laneEnd(r, l, i)}</div>
  </section>`;
}

function raceLine(r) {
  const where = `<span class="mono">${esc(short(r.folder))}</span>`;
  if (r.status === "copying" && r.setup) return `Running <span class="mono">${esc(r.setup)}</span> in ${r.lanes.length} copies of ${where}…`;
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
  const now = paged(r);
  const see = now ? `<button class="btn ${now.on || raceOn(r) ? "" : "blue"}" data-act="race-pages">${now.on ? "Hide Pages" : "See Pages"}</button>` : "";
  if (r.status === "open") return raceOn(r) ? `${see}<button class="btn" data-act="race-stop">Stop All</button>` : `${see}<button class="btn" data-act="race-drop">Keep None</button>`;
  return `${r.change && !r.undone ? `<button class="btn" data-act="race-undo">Undo</button>` : ""}<button class="btn blue" data-act="race-new">New Race</button>`;
}

export function racePage() {
  const r = raceNow();
  if (!r || app.newRace) return `<div class="page">
    <div class="head"><div>${up("chat", "Chat")}<h1>Race</h1><div class="sub">A few agents do the same job, each in its own copy of a folder. You keep the best one.</div></div>${r ? `<div class="tools"><button class="btn" data-act="race-back">Last Race</button></div>` : ""}${pin("race")}</div>
    ${raceForm()}
  </div>`;
  return `<div class="page wide">
    <div class="head sticky"><div>${up("chat", "Chat")}<h1 class="question">${esc(r.job.split("\n")[0].slice(0, 200))}</h1><div class="sub"><span id="race-line">${raceLine(r)}</span><span id="race-sum">${raceSum(r)}</span></div></div>
    <div class="tools" id="race-tools">${raceTools(r)}</div>${pin("race")}</div>
    ${r.status === "copying" ? `<div class="meter busy"><span style="width:30%"></span></div>` : `<div class="lanes">${r.lanes.map((l, i) => laneHtml(r, l, i)).join("")}</div>`}
  </div>`;
}

export async function loadRace() {
  const r = raceNow();
  if (!r || r.status !== "open" || app.newRace) return;
  findRace(r);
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

export function paintRace(old) {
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
  if (r.status === "open" && r.lanes.some((l, i) => l.state !== old.lanes[i].state)) findRace(r);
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

export function laneSpend(p) {
  const r = raceNow();
  const i = r?.status === "open" ? r.lanes.findIndex((l) => l.id === p.agentId) : -1;
  if (i < 0) return;
  r.lanes[i].spent = p.spend.total;
  const box = app.view === "race" && $(`.lane[data-lane="${i}"] .lane-nums`, main);
  if (!box) return;
  box.innerHTML = laneNums(r.lanes[i]);
  document.getElementById("race-sum").textContent = raceSum(r);
}

export function raceOutput(p) {
  const i = raceNow()?.lanes.findIndex((l) => l.id === p.agentId) ?? -1;
  if (i >= 0) liveOutput($(`.lane[data-lane="${i}"] .lane-feed`, main), p);
}

export function raceLive(p) {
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
