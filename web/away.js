import { app, api } from "./state.js";
import { $, esc } from "./text.js";
import { main } from "./draw.js";
import { asksYou, costLine, filesLine, headline, rowsOf, some, span, when } from "./catchup.js";

const FIRST = 6;
const dots = { needs: "waiting", stuck: "error", done: "good", wrote: "" };
let all = false;
let sent = 0;

const story = () => (app.catchup?.rows ? rowsOf(app.catchup, app) : null);
export const away = () => !!story()?.rows.length;

const hashOf = (r) => ({ race: "#/race", debate: "#/debate" })[r.how] || `#/agent/${r.id}`;
const link = (r, hash, cls, html) => `<a class="${cls}" href="${hash}" data-act="catchup-go" data-to="${hash}" data-project="${esc(r.project)}">${html}</a>`;

function rowHtml(r) {
  const files = r.files?.length ? link(r, `#/agent/${r.id}/changes`, "link", esc(filesLine(r))) : "";
  const place = r.project !== app.project && app.projects.find((p) => p.id === r.project);
  const end = r.how === "ask" ? `<button class="btn blue small" data-act="review" data-id="${r.ask}" aria-label="Review ${esc(r.name)}'s request">Review</button>` : `<span class="muted">${when(r.at)}</span><span class="chev" aria-hidden="true">›</span>`;
  return `<div class="row go"><span class="dot ${r.empty ? "end-empty" : dots[r.group]}"></span><div class="grow">${link(r, hashOf(r), "open", `<b>${esc(r.name)}</b> ${esc(r.text)}`)}${place ? ` <span class="tag">${esc(place.name)}</span>` : ""}${r.more || files ? `<div class="muted">${esc(r.more)} ${files}</div>` : ""}</div>${end}</div>`;
}

export function awayHtml() {
  const s = story();
  if (!s?.rows.length) return "";
  const { rows, busy, helped, files } = s;
  const few = all || rows.length <= FIRST + 1 ? rows : rows.slice(0, FIRST);
  const rest = rows.length - few.length;
  const quiet = [
    helped.length && `${esc(some(helped))} helped${files ? ` and changed ${files} file${files === 1 ? "" : "s"}` : ""}.`,
    busy.length && `${esc(some(busy))} ${busy.length > 1 ? "are" : "is"} still working.`,
  ].filter(Boolean).join(" ");
  return `<section class="group catchup"><div class="group-head"><h2>While You Were Away</h2><span class="muted">${esc(span(app.catchup))}</span><button class="x" data-act="catchup-close" title="Close" aria-label="Close">×</button></div>
    <p>${esc(headline(rows))} ${esc(costLine(app.catchup.cost))}</p>
    <div class="list">${few.map(rowHtml).join("")}${rest ? `<button class="row more" data-act="catchup-all">Show ${rest} More</button>` : ""}${quiet ? `<div class="row muted">${quiet}</div>` : ""}</div></section>`;
}

// what it says already isn't said again under Needs You
export function told() {
  const rows = story()?.rows || [];
  const has = new Set(rows.map((r) => r.id));
  const names = new Set(rows.map((r) => `${r.project} ${r.name}`));
  return {
    ask: (q) => rows.some((r) => r.ask === q.id),
    agent: (a) => rows.some((r) => r.id === a.id && ["error", "budget", "shut"].includes(r.how)),
    race: rows.some((r) => r.how === "race" && r.project === app.project),
    msg: (m) => m.at > app.catchup?.from && m.at <= app.catchup.to && (has.has(m.about || m.agentId) || names.has(`${m.project || "main"} ${m.from}`) || (m.from === "mun" && rows.some((r) => r.project === (m.project || "main") && (m.text.startsWith(`${r.name}: `) || m.text.startsWith(`${r.name} `))))),
  };
}

// you closed it, so plain answers from then don't come back
export const read = (m) => m.at <= (app.catchup?.read || 0) && m.from !== "mun" && !asksYou(m.text);

export function paintAway() {
  const box = $("#dash-catchup", main);
  if (!box) return;
  const html = awayHtml();
  if (box.dataset.html !== html) box.innerHTML = box.dataset.html = html;
  if (!html || app.catchup.seen || sent === app.catchup.to || document.hidden || !document.hasFocus()) return;
  sent = app.catchup.to;
  api("POST", "/api/catchup/seen").catch(() => (sent = 0));
}

export function awayPill() {
  const pill = document.getElementById("catchup-pill");
  const s = app.view === "dashboard" ? null : story();
  pill.hidden = !s?.rows.length;
  if (s?.rows.length) $("span", pill).textContent = headline(s.rows);
}

export function showAll() {
  all = true;
  paintAway();
}

export const closeAway = () => api("POST", "/api/catchup/close");

export function onCatchup(catchup) {
  if (catchup.to !== app.catchup?.to) all = false;
  app.catchup = catchup;
  if (!location.hash && away()) location.hash = "#/dashboard";
}
