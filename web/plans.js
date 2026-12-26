import { app, api, names, here, agentById } from "./state.js";
import { $, esc } from "./text.js";
import { main } from "./draw.js";
import { back, rest, rowsOf, says, warning, when } from "./left.js";

const reads = ["claudecode", "codex", "openrouter"];
const keyOf = (id) => app.keys.find((k) => k.id === id);

// a row for one model only shows when an agent here uses that model
function rowsFor(id, agents) {
  const mine = agents.filter((a) => a.keyId === id);
  return rowsOf(app.left?.[id]).filter((r) => !r.model || mine.some((a) => rowsOf(app.left[id], a.model).includes(r)));
}

const limit = (r) => `<div class="plan-row ${rest(r) <= 10 ? "low" : ""}"><div>${esc(r.name)} <b>${esc(says(r))}</b></div><div class="meter" aria-hidden="true"><span style="width:${rest(r)}%"></span></div>${r.until ? `<div class="muted">${esc(back(r).replace("resets", "Resets"))}</div>` : ""}</div>`;

export function limitsHtml() {
  const agents = here("agents");
  const list = [...new Set(agents.map((a) => a.keyId))].map((id) => [keyOf(id), rowsFor(id, agents)]).filter(([k, rows]) => k && rows.length);
  if (!list.length) return "";
  return `<section class="group"><div class="group-head"><h2>Limits</h2></div><div class="list">${list.map(([k, rows]) => `<div class="row limits"><div class="who"><b>${esc(k.label)}</b><div class="muted">Read ${when(app.left[k.id].at)}</div></div>${rows.map(limit).join("")}</div>`).join("")}</div></section>`;
}

export function leftHtml(id, agents = app.agents) {
  const rows = rowsFor(id, agents);
  return rows.length ? `<div class="limits">${rows.map(limit).join("")}<div class="muted">Read ${when(app.left[id].at)}</div></div>` : "";
}

const warnFor = (a, more) => warning(app.left?.[a.keyId], { model: a.model, who: app.clis[a.keyId] ? a.keyLabel : names[a.provider], ...more });

function warnings() {
  const race = $('form[data-form="race"]', main);
  if (race) {
    const on = [...race.querySelectorAll('[name="ids"]:checked')].map((x) => agentById(x.value)).filter(Boolean);
    return [...new Set(on.map((a) => a.keyId))].map((id) => on.filter((a) => a.keyId === id)).map((l) => warnFor(l[0], { times: l.length })).find(Boolean) || "";
  }
  const form = $(".composer form", main);
  if (!form) return "";
  if (app.view.startsWith("agent/")) return warnFor(agentById(app.view.split("/")[1]) || {}, { goal: document.getElementById("until")?.hidden === false });
  const to = form.to?.value;
  return here("agents").filter((a) => !a.race && (["everyone", "all"].includes(to) || a.name === to)).map((a) => warnFor(a)).find(Boolean) || "";
}

let next = 0;

export function paintPlans() {
  for (const el of main.querySelectorAll("[data-left]")) el.innerHTML = leftHtml(el.dataset.left, el.dataset.of ? [agentById(el.dataset.of)].filter(Boolean) : app.agents);
  const box = document.getElementById("dash-limits");
  if (box) box.innerHTML = limitsHtml();
  const fits = document.getElementById("fits");
  if (fits) {
    const text = warnings();
    if (fits.textContent !== text) fits.textContent = text;
    fits.hidden = !text;
  }
  clearTimeout(next);
  const ends = Object.values(app.left || {}).flatMap((x) => x.rows.map((r) => r.until)).filter((t) => t > Date.now());
  if (ends.length) next = setTimeout(paintPlans, Math.min(Math.min(...ends) - Date.now() + 500, 2e9));
}

export function askLeft() {
  if (app.agents.some((a) => reads.includes(a.provider))) api("POST", "/api/left").catch(() => {});
}

document.addEventListener("change", (ev) => ["ids", "to"].includes(ev.target.name) && paintPlans());
