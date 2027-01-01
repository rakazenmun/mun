import { here, app, api, goodKey, short } from "../state.js";
import { esc, keyName, keyLinks, thinks, $ } from "../text.js";
import { sheet, toast } from "../draw.js";
import { openSheet, showErr } from "../sheet.js";
import { loadScores, paintScore } from "../pages/scores.js";
import { appLine, signIn, source } from "../pages/keys.js";
import { readyHtml, paintReady, readyWords } from "./ready.js";
import { small } from "../demo.js";
import { named } from "../pages/local.js";
import { called, has, weighs } from "../free.js";

const starters = { anthropic: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"], openai: [], gemini: [], ollama: [], chatgpt: [], openrouter: [], lmstudio: [], custom: [] };
export function serversOf(form) {
  const all = [...form.querySelectorAll('input[name="mcp"]')];
  const ids = (fits) => all.filter(fits).map((i) => i.value);
  return { mcp: ids((i) => i.checked && (!("all" in i.dataset) || "own" in i.dataset)), mcpOff: ids((i) => "all" in i.dataset && !i.checked) };
}

export const first = (key) => (key.app ? ["default"] : starters[key.provider] || []);

let lost = null;

export function tryAgain(data, why) {
  lost = data;
  if (!sheet.hidden) return toast(`That agent didn't start: ${why} Your task is back the next time you open New Agent.`);
  agentSheet();
  showErr(why, $("form", sheet));
}

export function agentSheet(keyId, edit, tpl) {
  if (!edit && !tpl && lost) [tpl, lost] = [lost, null];
  const from = tpl || edit;
  const key = app.keys.find((k) => k.id === (from?.keyId || keyId)) || goodKey();
  const check = from?.check || (from?.checkKey ? { keyId: from.checkKey, model: from.checkModel, rounds: from.checkRounds } : null);
  const free = tpl && !here("agents").some((a) => a.name.toLowerCase() === tpl.name.toLowerCase()) ? tpl.name : "";
  // most people keep adding agents to the repo they're in
  const last = edit || tpl ? "" : here("agents").at(-1)?.git?.repo || "";
  const repoHtml = `<label>Git repo</label><div class="pick"><input name="repo" autocomplete="off" placeholder="Optional, like ~/code/myapp" value="${esc(short(last))}">${window.mun ? `<button type="button" class="btn" data-act="pick-folder" data-into="repo" aria-label="Choose a git repo">Choose…</button>` : ""}</div>
    <div class="hint">It works on its own branch, in its own copy. You merge it.</div>`;
  openSheet(`<h2>${edit ? "Edit Agent" : "New Agent"}</h2><p>${edit ? "Changes apply from its next step." : "It gets its own folder and asks you before going outside it."}</p>
  <form data-form="${edit ? "edit" : "agent"}">${edit ? `<input type="hidden" name="id" value="${edit.id}">` : ""}
    ${!edit && app.templates.length ? `<label>Start from</label><select name="tpl"><option value="">Blank</option>${app.templates.map((t) => `<option value="${t.id}" ${t.id === tpl?.id ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select>` : ""}
    ${edit ? "" : `<label>Task</label><textarea name="task" rows="2" placeholder="What should it do? You can also leave this empty">${esc(tpl?.task || "")}</textarea>
    ${repoHtml}`}
    <label>API key or app</label><select name="keyId">${app.keys.map((k) => `<option value="${k.id}" ${k.id === key.id ? "selected" : ""}>${keyName(k)}</option>`).join("")}</select>
    <div class="hint" id="app-note" hidden></div>
    ${edit ? "" : `<div class="hint">${keyLinks()}</div>`}
    ${edit ? "" : `<label>Name</label><input name="name" placeholder="Optional, picked from the task" autocomplete="off" value="${esc(free)}">`}
    <label>Model</label><input name="model" list="models" autocomplete="off" value="${esc(from?.model || first(key)[0] || "")}" placeholder="Loading models…"><datalist id="models"></datalist>
    <div class="hint" id="model-need" hidden></div>
    <div class="hint" id="model-score" hidden></div>
    <label>Role</label><textarea name="role" rows="${edit ? 3 : 1}" placeholder="What this agent is for">${esc(from?.role || "")}</textarea>
    ${edit?.git ? `<div class="hint">Works on the branch <span class="mono">${esc(edit.git.branch)}</span> of <span class="mono">${esc(edit.git.repo)}</span>.</div>` : edit ? repoHtml : ""}
    <details class="extra" ${edit || tpl?.extra ? "open" : ""}><summary>More options<span class="set"></span></summary>
    <label>Thinking</label><select name="think">${Object.entries(thinks).map(([v, t]) => `<option value="${v}" ${v === (from?.think || "medium") ? "selected" : ""}>${t}</option>`).join("")}</select>
    <div class="hint">Less thinking costs less and answers faster. A model that can't turn thinking off uses its lowest level.</div>
    <div id="cheap"><label>Cheap model for easy steps</label><input name="cheap" list="models" autocomplete="off" value="${esc(from?.cheap || "")}" placeholder="Off">
    <div class="hint">When set, the main model reads each new message and fixes failed steps, and this model does the follow-up steps in between with low thinking. It has to be on the same key, like a Haiku next to an Opus, or a small local model next to a big one.</div></div>
    <label>Budget</label><div class="money"><span>$</span><input name="cap" type="number" min="0" step="any" value="${from?.cap || ""}" placeholder="No cap"></div>
    <div class="hint">It stops when it has spent this much in total, and warns you at 80%. Free and local models cost $0. On a plan, mun counts what the tokens would cost with an API key.</div>
    <label>Folder</label><div class="pick"><input name="folder" autocomplete="off" value="${esc(from?.folder || "")}" placeholder="New folder in ~/.mun/sandboxes">${window.mun ? `<button type="button" class="btn" data-act="pick-folder">Choose…</button>` : ""}</div>
    <div class="hint">${edit ? "Moving it doesn't copy files over." : "Leave empty and mun makes one. The agent works freely inside it. A git repo above is used instead."}</div>
    ${edit ? "" : `<label>More folders</label><textarea name="more" class="mono" rows="2" autocomplete="off" spellcheck="false" placeholder="Optional, like ~/code/server"></textarea>${window.mun ? `<button type="button" class="link" data-act="pick-folder" data-into="more">Choose…</button>` : ""}
    <div class="hint">One on each line. It works in these without asking too. A git repo gets its own branch, like above.</div>`}
    ${edit?.git ? "" : readyHtml(true)}
    <label class="check"><input type="checkbox" name="lead" ${edit?.lead || (!edit && !here("agents").length) ? "checked" : ""}>Lead</label>
    <div class="hint">The router sends the lead messages to everyone only when it's unclear whose part they are, so the lead doesn't spend tokens on every message.</div>
    <label class="check"><input type="checkbox" name="screen" ${from?.screen ? "checked" : ""}>Screen</label>
    <div class="hint">Gives it a Linux desktop in its box that you can watch and take over. ${app.settings.boxes ? "" : "Turn on boxes in Settings first. "}It works best with a model that reads images, like Claude, GPT or Gemini. Other models only get the window names and the terminal's text. Each screenshot it reads costs about 900 tokens, so screen work costs more than files and commands. With Full access on, its commands run on this computer, but its screen still stays in its box.</div>
    ${app.mcp.length ? `<label>MCP servers</label><div class="checks">${app.mcp.map((s) => `<label class="check"><input type="checkbox" name="mcp" value="${s.id}" ${s.all ? "data-all" : ""} ${from?.mcp?.includes(s.id) ? "data-own" : ""} ${from?.mcp?.includes(s.id) || (s.all && !from?.mcpOff?.includes(s.id)) ? "checked" : ""}>${esc(s.name)}</label>`).join("")}</div>${app.mcp.some((s) => s.all) ? `<div class="hint">Ones you turned on for every agent are ticked. Untick one to leave it out here.</div>` : ""}` : ""}
    <label class="check"><input type="checkbox" name="plan" ${from?.plan ? "checked" : ""}>Plan first</label>
    <div class="hint">Before it changes anything, it shows you its plan and waits for your OK.</div>
    <label>Checked by</label><div class="check-by"><select name="checkKey" aria-label="Key for the check"><option value="">Nobody</option>${app.keys.map((k) => `<option value="${k.id}" ${k.id === check?.keyId ? "selected" : ""}>${keyName(k)}</option>`).join("")}</select><input name="checkModel" list="check-models" aria-label="Model for the check" autocomplete="off" value="${esc(check?.model || "")}" placeholder="Pick or type a model"><datalist id="check-models"></datalist><span>Up to<input name="checkRounds" type="number" aria-label="Rounds" min="1" max="5" value="${esc(check?.rounds || 2)}">rounds</span></div>
    <div class="hint">When this agent says it's done, another model reads the lines it changed and sends back what's wrong. It sees your message and those lines, also when it's from another company. It can't change files or allow anything. Each round is one extra call.</div>
    <label class="check danger"><input type="checkbox" name="full" ${from?.full ? "checked" : ""}>Full access</label>
    <div class="hint danger">It runs any command and reaches any file or site on this computer without asking. Only turn this on for an agent you trust.</div>
    </details>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">${edit ? "Save" : "Create Agent"}</button></div>
  </form>`);
  if (tpl?.lead !== undefined) $('input[name="lead"]', sheet).checked = tpl.lead;
  if (tpl?.repo) $('input[name="repo"]', sheet).value = tpl.repo;
  paintExtra();
  if (tpl?.repo || last) paintReady($("form", sheet));
  if (!edit) $("textarea[name=task]", sheet).focus();
  appNote(key.id);
  loadModels(key.id);
  checkModels();
  loadScores().catch(() => {});
}

export function folderSheet(a) {
  openSheet(`<h2>Add a Folder</h2><p>${esc(a.name)} works in it without asking, next to the folder it has. What it's doing now stops.</p>
  <form data-form="folder"><input type="hidden" name="id" value="${a.id}">
    <label>Folder</label><div class="pick"><input name="folder" autocomplete="off" spellcheck="false" placeholder="~/code/server" required>${window.mun ? `<button type="button" class="btn" data-act="pick-folder">Choose…</button>` : ""}</div>
    <div class="hint">In a git repo it gets its own branch in a separate copy, and you merge it from the side panel. Other folders are used as they are.</div>
    ${readyHtml(true)}
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Add Folder</button></div>
  </form>`);
}

// what is set under More options still shows when it's closed
export function paintExtra() {
  const box = $(".extra .set:not(.ready-set)", sheet);
  if (!box) return;
  const form = box.closest("form");
  const f = form.elements;
  const on = [];
  if (f.think.value !== "medium") on.push(`Thinking ${thinks[f.think.value]}`);
  for (const [k, name] of [["cheap", "Cheap model"], ["cap", "Budget"], ["folder", "Folder"], ["more", "More folders"]]) if (f[k]?.value.trim() && !f[k].closest("#cheap[hidden]")) on.push(name);
  on.push(...readyWords(form));
  if (f.lead.checked !== f.lead.defaultChecked) on.push(f.lead.checked ? "Lead" : "Not the lead");
  if (f.screen.checked) on.push("Screen");
  if ([...sheet.querySelectorAll('input[name="mcp"]')].some((i) => i.checked !== ("all" in i.dataset))) on.push("MCP servers");
  if (f.plan.checked) on.push("Plan first");
  if (f.checkKey.value) on.push("Checked");
  box.innerHTML = [...on.map(esc), ...(f.full.checked ? [`<b class="red">Full access</b>`] : [])].join(", ");
}

export function appNote(keyId) {
  const box = $("#app-note", sheet);
  if (!box) return;
  const key = app.keys.find((k) => k.id === keyId);
  const ready = app.clis[keyId]?.status === "ready";
  box.hidden = !key?.app;
  $("#cheap", sheet).hidden = !!key?.app;
  paintExtra();
  if (!key?.app) return;
  box.classList.toggle("danger", !ready && app.clis[keyId]?.status !== "unknown");
  box.innerHTML = ready && key.other
    ? `${esc(key.label)} gets mun's tools, but mun can't switch off the ones it came with. mun says no when it asks to use those, and ${app.clis[keyId].walled ? "the wall keeps it out of your files if it doesn't ask" : "stops it if it sees one used without asking"}.`
    : ready
    ? `Runs the ${esc(key.label)} you have, with ${source(app.clis[keyId])}. It gets mun's tools in place of its own, so its folder and your asks hold.`
    : `${esc(appLine(keyId))} <button type="button" class="link" data-act="check-apps">Check Again</button>${signIn(keyId)}`;
}

let listed = {};

function paintNeed() {
  const box = $("#model-need", sheet);
  if (!box) return;
  const f = box.closest("form").elements;
  // ollama.com copies the whole command
  const copied = /^\s*(?:ollama\s+(?:run|pull)\s+|https?:\/\/ollama\.com\/(?:library\/)?)(\S+)/i.exec(f.model.value);
  if (copied) f.model.value = copied[1];
  const tag = f.model.value.trim();
  const mine = listed.keyId === f.keyId.value;
  const need = mine && tag && !has(listed.models, tag);
  const about = mine && listed.about?.find((m) => m.tag === tag);
  // these models were tested without thinking, with it a step can take minutes on a laptop
  if (about?.think && !f.id && !f.think.dataset.own) f.think.value = about.think;
  const held = about?.bad?.length && !app.settings.developer ? `${about.good.length ? `Good at ${named(about.good)}. ` : ""}mun won't use it for ${named(about.bad)}. ` : "";
  const deep = f.think.value === "off" && Object.keys(about?.thinks || {});
  const note = `${about?.trouble ? `${about.trouble} ` : ""}${held}${deep?.length ? `It still thinks on ${named(deep)} jobs, because it gets them wrong without. ` : ""}`;
  box.hidden = !need && !note;
  if (box.hidden) return;
  box.textContent = note;
  if (!need) return;
  const size = listed.keyId === "local" && weighs(tag);
  box.innerHTML += `${esc(called(tag))} isn't downloaded yet. ${f.id ? "Save" : "Create Agent"} downloads it first${size ? `, about ${size}` : ""}. <button type="button" class="link" data-act="see-models">See all free models</button>`;
}

export async function loadModels(keyId) {
  const list = $("#models", sheet);
  const input = $('input[name="model"]', sheet);
  if (!list) return;
  const key = app.keys.find((k) => k.id === keyId);
  const stale = () => $("#models", sheet) !== list || input.form.elements.keyId.value !== keyId;
  list.innerHTML = first(key).map((m) => `<option value="${m}">`).join("");
  $(".err", sheet).hidden = true;
  listed = {};
  paintNeed();
  try {
    const { models, best } = await api("GET", `/api/keys/${keyId}/models`);
    if (stale()) return;
    // a slow answer landed in the middle of a pasted key once
    const free = () => !input.value && document.activeElement !== input;
    if (best && free()) input.value = best;
    const view = key.provider === "ollama" ? await api("GET", `/api/keys/${keyId}/advice`).catch(() => ({ models: [], suggest: [] })) : null;
    if (stale()) return;
    if (key.local && free()) input.value = view.suggest.find((t) => has(models, t)) || view.suggest[0] || small().tag;
    if (view) listed = { keyId, models, about: view.models };
    list.innerHTML = models.map((m) => `<option value="${esc(m)}">`).join("");
    input.placeholder = models.length ? "Pick or type a model" : "Type a model name";
    paintNeed();
    paintScore();
  } catch (err) {
    if (stale()) return;
    input.placeholder = "Type a model name";
    showErr(`Couldn't load models: ${err.message}`);
  }
}

export async function checkModels() {
  const { checkKey, checkModel, checkRounds } = $("form", sheet).elements;
  const list = $("#check-models", sheet);
  const id = checkKey.value;
  for (const el of [checkModel, checkRounds]) el.disabled = !id;
  checkModel.required = !!id;
  $(".check-by", sheet).classList.toggle("off", !id);
  list.innerHTML = "";
  if (!id) return;
  const { models = [], best } = await api("GET", `/api/keys/${id}/models`).catch(() => ({}));
  if (!list.isConnected || checkKey.value !== id) return;
  list.innerHTML = models.map((m) => `<option value="${esc(m)}">`).join("");
  if (best && !checkModel.value) checkModel.value = best;
}

document.addEventListener("input", paintExtra);
document.addEventListener("input", (ev) => {
  if (ev.target.name === "think") ev.target.dataset.own = "1";
  paintNeed();
});

// the browser can't point at a wrong value in a closed part, so Create did nothing
document.addEventListener("invalid", (ev) => {
  const box = ev.target.closest(".extra");
  if (box) box.open = true;
}, true);
