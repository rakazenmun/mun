import { freeLine } from "../asks.js";
import { app, here, projectName, api } from "../state.js";
import { esc, aria, keyName, keyLinks, $, gbs } from "../text.js";
import { sheet } from "../draw.js";
import { openSheet } from "../sheet.js";
import { setup } from "../demo.js";
import { first, loadModels } from "./agent.js";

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

export function teamSheet(t, keyId) {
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
    ${t.agents.some((a) => /\b(code|repo|tests?)\b/i.test(a.role)) ? `<label>Git repo</label><div class="pick"><input name="repo" autocomplete="off" placeholder="Optional, like ~/code/myapp">${window.mun ? `<button type="button" class="btn" data-act="pick-folder" data-into="repo" aria-label="Choose a git repo">Choose…</button>` : ""}</div>
    <div class="hint">Each agent works on its own branch, in its own copy. You merge it.</div>` : ""}
    <div class="hint">${here("agents").length ? "The team goes in a new project." : `The team goes in ${esc(projectName())}.`} No keys are in a team file.</div>
    <div class="hint" id="team-needs" hidden></div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue" id="team-add">Add Team</button></div>
  </form>`, { plain: true });
  teamModel(key.id);
}

export async function teamNeeds(keyId, model) {
  const key = app.keys.find((k) => k.id === keyId);
  if (key?.provider !== "ollama") return [];
  const { models } = await api("GET", `/api/keys/${keyId}/models`).catch(() => ({ models: [] }));
  const want = new Set(app.team.agents.map((a) => (a.provider === key.provider ? a.model : model)).filter(Boolean));
  return [...want].filter((m) => !models.includes(m));
}

export async function showNeeds(keyId) {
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

export function teamModel(keyId) {
  const key = app.keys.find((k) => k.id === keyId);
  const box = $(".team-model", sheet);
  box.hidden = app.team.agents.every((a) => a.provider === key.provider);
  $('input[name="model"]', sheet).value = first(key)[0] || "";
  if (!box.hidden) loadModels(keyId);
  showNeeds(keyId);
}

export function importSheet() {
  openSheet(`<h2>Import a Team</h2><p>Pick a .mun file someone shared with you. You see its agents before anything is added.</p>
  <form data-form="import"><input type="file" name="file" accept=".mun,application/json" aria-label="Team file"><div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button></div></form>`);
}

export async function exportTeam() {
  const t = await api("GET", `/api/projects/${app.project}/team`);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(t, null, 2)], { type: "application/json" }));
  a.download = `${t.name}.mun`;
  a.click();
  URL.revokeObjectURL(a.href);
}
