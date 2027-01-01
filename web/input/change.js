import { ownHint } from "../sheets/tracker.js";
import { pickRow } from "../bring.js";
import { filterPicks, pickOld } from "../pages/old.js";
import { pickImport } from "../pages/import.js";
import { app, api, PAGE, editor } from "../state.js";
import { $ } from "../text.js";
import { toast, sheet, main, say } from "../draw.js";
import { showErr } from "../sheet.js";
import { attach } from "../composer.js";
import { rulePart } from "../pages/rules.js";
import { plug, theme } from "../plug.js";
import { turn as turnPush } from "../push.js";
import { sample, hush } from "../sound.js";
import { prSheet } from "../sheets/pr.js";
import { showChat } from "../pages/chat.js";
import { showLog } from "../pages/log.js";
import { showRun } from "../pages/replay.js";
import { sharePreview, gifPreview } from "../sheets/share.js";
import { loadOllama } from "../pages/local.js";
import { agentSheet, appNote, checkModels, loadModels } from "../sheets/agent.js";
import { teamModel, showNeeds, teamSheet } from "../sheets/team.js";
import { paintReady } from "../sheets/ready.js";
import { routerModels, developerSheet } from "../pages/settings.js";
import { on, turn } from "../notify.js";
import { retitle } from "../sheets/words.js";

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

document.addEventListener("change", (ev) => {
  if (ev.target.matches(".to select")) ev.target.previousElementSibling.previousElementSibling.textContent = ev.target.selectedOptions[0].text;
  if (ev.target.name === "pick" && ev.target.form?.dataset.form === "bring") return pickRow(ev.target);
  if (ev.target.form?.dataset.form === "switch") return pickImport(ev.target);
  if (ev.target.form?.dataset.form === "old-bring" && ev.target.type === "checkbox") return pickOld(ev.target);
  if (ev.target.name === "into") {
    const { title, text } = Object.fromEntries(new FormData(ev.target.form));
    return prSheet(app.pr.agent, app.pr.spot, ev.target.value, { title, text });
  }
  if (ev.target.name === "app" && ev.target.form?.dataset.form === "tracker") return ownHint(ev.target);
  if (ev.target.name === "how" && ev.target.form?.dataset.form === "trigger") {
    $(".trg-poll", sheet).hidden = ev.target.value !== "poll";
    $(".trg-hook", sheet).hidden = ev.target.value !== "hook";
    return;
  }
  if (ev.target.name === "spot") {
    const row = ev.target.nextElementSibling;
    row.hidden = !!ev.target.value;
    if (!row.hidden) $("input", row).focus();
    paintReady(ev.target.form);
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
  if (ev.target.name === "checkKey") {
    ev.target.form.elements.checkModel.value = "";
    return checkModels();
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

document.addEventListener("change", async (ev) => {
  if (ev.target.matches("[data-plug]")) {
    await api("PATCH", `/api/plugins/${ev.target.dataset.plug}`, { on: ev.target.checked }).catch((err) => toast(err.message));
    return;
  }
  if (ev.target.matches("[data-pr-in]")) {
    const file = ev.target.dataset.prIn;
    app.pr.off = ev.target.checked ? app.pr.off.filter((f) => f !== file) : [...app.pr.off, file];
    return retitle(ev.target.form, app.pr.agent, app.pr, app.pr.off);
  }
  if (ev.target.matches("[data-mg-by]")) {
    if (ev.target.value) await api("POST", `/api/merges/${app.view.split("/")[1]}/again`, { by: ev.target.value }).catch((err) => toast(err.message));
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
  if (ev.target.matches("[data-notify]")) {
    await turn(ev.target.checked).catch((err) => toast(err.message));
    return (ev.target.checked = on());
  }
  if (ev.target.matches("[data-push]")) {
    const want = ev.target.checked;
    ev.target.disabled = true;
    ev.target.checked = await turnPush(want).catch((err) => (toast(err.message), !want));
    ev.target.disabled = false;
    return;
  }
  if (ev.target.matches("[data-sound]")) {
    Object.assign(app.settings, await api("PATCH", "/api/settings", { sound: ev.target.value }));
    $('[data-act="sound"]', main).disabled = app.settings.sound === "off";
    if (app.settings.sound !== "off") return sample();
    hush();
    return toast("Sounds off");
  }
  if (ev.target.matches("[data-editor]")) {
    Object.assign(app.settings, await api("PATCH", "/api/settings", { editor: ev.target.value }));
    return toast(`Files open in ${editor()}`);
  }
  if (ev.target.matches('form[data-form="app"] [name="wall"]')) {
    $("[data-walled]", sheet).hidden = !ev.target.checked;
    $("[data-loose]", sheet).hidden = ev.target.checked;
  }
  if (ev.target.matches('form[data-form="mcp-access"] [name="net"]')) {
    const sites = ev.target.form.elements.sites;
    if (sites) sites.hidden = ev.target.value !== "some";
  }
  if (ev.target.matches("[data-wall]")) {
    Object.assign(app.settings, await api("PATCH", "/api/settings", { [ev.target.dataset.wall]: ev.target.type === "checkbox" ? ev.target.checked : ev.target.value }));
    return;
  }
  if (ev.target.matches("[data-farshell]")) {
    Object.assign(app.settings, await api("PATCH", "/api/settings", { farShell: ev.target.checked }));
    return Object.assign(app, { shell: (await api("GET", "/api/state")).shell });
  }
  if (ev.target.matches("[data-words]")) return void Object.assign(app.settings, await api("PATCH", "/api/settings", { words: ev.target.checked }));
  if (ev.target.matches("[data-keys]")) {
    Object.assign(app.settings, await api("PATCH", "/api/settings", { keys: ev.target.value }));
    return;
  }
  if (ev.target.matches("[data-mcp-all]")) {
    const id = ev.target.dataset.mcpAll;
    const on = ev.target.checked;
    app.mcp = (await api("PATCH", `/api/mcp/${id}`, { all: on })).servers;
    const { name } = app.mcp.find((s) => s.id === id);
    return toast(on ? `Every agent has ${name} from its next step` : `Only agents with ${name} ticked have it now`);
  }
  if (ev.target.matches("[data-askreads]")) {
    Object.assign(app.settings, await api("PATCH", "/api/settings", { askReads: ev.target.checked }));
    return toast(app.settings.askReads ? "mun asks before every command" : "Commands that only read run without asking");
  }
  if (ev.target.matches("[data-developer]")) {
    if (ev.target.checked) {
      // it stays off until you say yes in the sheet
      ev.target.checked = false;
      return developerSheet();
    }
    Object.assign(app.settings, await api("PATCH", "/api/settings", { developer: false }));
    return;
  }
  if (ev.target.matches("[data-boxnet]")) {
    Object.assign(app.settings, await api("PATCH", "/api/settings", { boxNet: ev.target.checked }));
    return toast(app.settings.boxNet === false ? "Boxes are offline. Running boxes restart offline next time they're used." : "Boxes have internet. Running boxes restart online next time they're used.");
  }
  if (!ev.target.matches(".composer input[type=file]")) return;
  attach(ev.target.form, [...ev.target.files]);
  ev.target.value = "";
  $("textarea", ev.target.form).focus();
});

// a space after picking a file opened the file window again
document.addEventListener("cancel", (ev) => ev.target.matches(".composer input[type=file]") && $("textarea", ev.target.form).focus(), true);

let told;
function sayFound() {
  const n = main.querySelectorAll("#room > .msg, #log > .logrow").length;
  if (app.find) say(n ? `${n} ${n === 1 ? "match" : "matches"}` : "Nothing matches");
}

document.addEventListener("input", (ev) => {
  const el = ev.target;
  if (el.name === "target" && el.form?.dataset.form === "rule") return rulePart();
  if (!el.dataset.search) return;
  app.find = el.value.trim().toLowerCase();
  if (el.dataset.search === "chat") {
    app.rows = PAGE;
    showChat();
  } else if (app.logs) showLog();
  clearTimeout(told);
  told = setTimeout(sayFound, 600);
});

document.addEventListener("input", (ev) => {
  if (ev.target.id === "old-q") filterPicks(ev.target.value);
});
