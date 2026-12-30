import { askLine, unhide } from "./asks.js";
import { agentById, app, short } from "./state.js";
import { esc } from "./text.js";

// Esc puts off every ask an agent has, until you open one of them
const off = new Set();

export const putOff = (id) => off.add(id);
export const takeUp = (id) => (id ? off.delete(id) : off.clear());

export function onScreen(r) {
  if (!r) return false;
  const [page, id] = (app.view || "").split("/");
  if (r.fix) return page === "merge" && id === r.fix;
  return r.race ? page === "race" : page === "boss" ? !!agentById(r.agentId)?.boss : page === "agent" && id === r.agentId;
}

// a theme can hide the list, and then an ask has to come up by itself
function listed() {
  if (document.body.classList.contains("typing")) return true;
  const el = document.getElementById("req-pill");
  const { width, height, left, top } = el.getBoundingClientRect();
  return el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && width > 40 && height > 10 && left > -width / 2 && left < innerWidth - 20 && top > -height / 2 && top < innerHeight;
}

export const mayShow = (r) => !off.has(r.agentId) && (onScreen(r) || !listed());
export const askOf = (id) => id && (app.requests.find((r) => r.id === id) || app.requests.find((r) => r.agentId === id));

// one row for each agent, so one that asks a lot can't push the others out of sight
export function groups() {
  const all = new Map();
  for (const r of app.requests) all.set(r.agentId, [...(all.get(r.agentId) || []), r]);
  for (const id of off) if (!all.has(id)) off.delete(id);
  return [...all.values()];
}

const last = (p) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
const loose = /[\\/]sandboxes[\\/]/;

const what = (r) => (["command", "path", "guide"].includes(r.kind) && !r.guide?.skill && r.target) || "";

export function whereOf(r, brief) {
  const a = agentById(r.agentId);
  if (a?.boss) return "";
  const from = a && a.project && a.project !== app.project ? app.projects.find((p) => p.id === a.project)?.name : "";
  const repo = a?.repos?.find((x) => x.name === r.repo) || a;
  const place = repo?.git ? `${last(repo.git.repo)}${repo.git.branch && !brief ? `, branch ${repo.git.branch}` : ""}` : repo?.folder && !loose.test(repo.folder) ? short(repo.folder) : "";
  return [r.fix ? "a merge" : r.race ? "the race" : "", place, from && `project ${from}`].filter(Boolean).join(", ");
}

export function rowsHtml() {
  return groups().map((list) => {
    const r = unhide(list[0]);
    const more = list.length > 1 ? ` <em>and ${list.length - 1} more</em>` : "";
    const where = whereOf(r, true);
    return `<button data-act="review" data-id="${r.agentId}"><span class="who"><b><bdi>${esc(r.agent)}</bdi></b>${where ? `<span class="muted">in ${esc(where)}</span>` : ""}<span class="time" data-since="${r.at}"></span></span><span class="line">${esc(askLine(r))}${more}</span>${what(r) && !askLine(r).includes(r.target) ? `<span class="mono">${esc(r.target.slice(0, 200))}</span>` : ""}</button>`;
  }).join("");
}
