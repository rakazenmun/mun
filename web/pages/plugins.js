import { shelfHtml, accessHtml, needsHtml } from "../shelf.js";
import { app, api } from "../state.js";
import { esc, aria } from "../text.js";
import { sheet, toast } from "../draw.js";
import { pin, up } from "../places.js";
import { plug } from "../plug.js";
import { openSheet } from "../sheet.js";

export function shelfPage() {
  return `<div class="page">
    <div class="head"><div>${up("settings", "Settings")}<h1>Plugins</h1><div class="sub">You see what each one can do before you add it.</div></div>
    <div class="tools"><button class="btn" data-act="plug-add">Add Your Own</button></div>${pin("plugins")}</div>
    ${app.plugins.length ? `<section class="group"><div class="group-head"><h2>Installed</h2></div><div class="list" id="plugins">${pluginsHtml()}</div></section>` : ""}
    <div class="group-head"><h2>More Plugins</h2></div>
    <div id="shelf"><div class="muted">Loading…</div></div>
  </div>`;
}

export function paintShelf() {
  const box = document.getElementById("shelf");
  if (box && app.shelf) box.innerHTML = shelfHtml(app.shelf, app.plugins, { esc, aria });
}

export async function loadShelf() {
  paintShelf();
  app.shelf = await api("GET", "/api/shelf");
  paintShelf();
}

export async function getPlugin(el) {
  if (app.getting) return;
  const { id, commit } = app.shelf.plugins.find((x) => x.id === el.dataset.id);
  app.getting = true;
  el.textContent = "Getting it…";
  try {
    const look = await api("POST", "/api/shelf", { id, commit });
    if (look.quiet) addedToast(await api("POST", "/api/plugins/install", { stage: look.stage }));
    else if (app.view === "plugins" && sheet.hidden) plugReviewSheet(look);
    else await api("DELETE", `/api/plugins/stage/${look.stage}`);
  } finally {
    app.getting = false;
    paintShelf();
  }
}

export const addedToast = (p) => toast(p.error ? `${p.name} was added but didn't start` : p.on ? `${p.name} is on` : `${p.name} is updated but still off`);

// settings
const wanted = { files: "open files outside its own folder", network: "use the internet", commands: "run programs" };

export function pluginsHtml() {
  if (!app.plugins.length) return `<div class="row muted">No plugins yet.</div>`;
  return app.plugins.map((p) => `<div class="row plug"><span class="grow"><b>${esc(p.name)}</b> <span class="muted">${esc(p.version)}${p.author ? ` · ${esc(p.author)}` : ""}</span>${p.description ? `<br><span class="small">${esc(p.description)}</span>` : ""}
    ${accessHtml(p, esc)}${p.wants.map((w) => `<span class="wants small">It tried to ${wanted[w]}, which it doesn't list. <button class="link" data-act="plug-allow" data-id="${p.id}" data-what="${w}" ${aria(`Allow ${p.name} to ${wanted[w]}`)}>Allow</button></span>`).join("")}${p.on && p.themes.length ? `<div class="small muted">Pick it in <a class="link" href="#/settings/general">General</a>, under Appearance.</div>` : ""}${p.error || plug.bad.has(p.id) ? `<span class="danger small">${esc(p.error || plug.bad.get(p.id))}</span>` : ""}</span>
    ${p.settings.length ? `<button class="btn small" data-act="plug-set" data-id="${p.id}" ${aria(`Settings for ${p.name}`)}>Settings</button>` : ""}${p.log.length ? `<button class="btn small" data-act="plug-log" data-id="${p.id}" ${aria(`Log for ${p.name}`)}>Log</button>` : ""}<label class="check"><input type="checkbox" data-plug="${p.id}" ${aria(`${p.name} on`)} ${p.on ? "checked" : ""}>On</label><button class="btn small" data-act="plug-drop" data-id="${p.id}" ${aria(`Remove ${p.name}`)}>Remove</button></div>`).join("");
}

export function themeHtml() {
  const list = app.plugins.filter((p) => p.on).flatMap((p) => p.themes.map((t) => ({ id: `${p.id}/${t.id}`, name: t.name, from: p.name })));
  if (!list.length) return "";
  return `<section class="group"><div class="group-head"><h2>Appearance</h2></div><div class="list"><label class="row"><span class="grow">Theme</span><select data-theme><option value="">mun</option>${list.map((t) => `<option value="${esc(t.id)}" ${t.id === app.settings.theme ? "selected" : ""}>${esc(t.name)} · ${esc(t.from)}</option>`).join("")}</select></label></div></section>`;
}

export function plugAddSheet() {
  openSheet(`<h2>Add Plugin</h2><p>Plugins add tools, pages and more to mun. Give the plugin's folder or its git URL.</p>
  <form data-form="plug-look">
    <label>Folder or git URL</label><div class="pick"><input name="from" required autocomplete="off" placeholder="~/code/my-plugin or https://github.com/you/plugin">${window.mun ? `<button type="button" class="btn" data-act="pick-folder" data-into="from">Choose…</button>` : ""}</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Next</button></div>
  </form>`);
}

const lists = (p, id) => p.access.some((a) => a.id === id && !a.free);

function heldText(p) {
  if (lists(p, "commands")) return "It can run programs, so it can do anything you can on this computer.";
  if (p.page) return "Its window code can do anything you can do in mun.";
  if (p.access.some((a) => a.free)) return "mun keeps it from your files and programs if they aren't listed, but can't keep it off the internet on this computer.";
  return p.code ? "mun keeps it to this list." : "";
}

export function plugReviewSheet(look) {
  const p = look.plugin;
  openSheet(`<h2>${look.update ? "Update" : "Add"} ${esc(p.name)}?</h2><p>${p.version ? `Version ${esc(p.version)}` : ""}${p.author ? ` · by ${esc(p.author)}` : ""}${p.description ? `<br>${esc(p.description)}` : ""}</p>
  <label>It can</label>${needsHtml(look, esc)}
  ${look.was ? `<div class="hint danger">This replaces the ${esc(p.name)} ${look.was === "built in" ? "that came with mun" : `you added from ${esc(look.was)}`}, and gets its settings and saved data. Secrets you saved for it are deleted.</div>` : ""}
  <div class="muted small">${heldText(p)} Only add ones you trust.</div>
  <div class="err" role="alert" hidden></div>
  <div class="actions"><button type="button" class="btn" data-act="plug-cancel" data-stage="${look.stage}">Cancel</button><button class="btn blue" data-act="plug-install" data-stage="${look.stage}">${look.update ? "Update" : "Add Plugin"}</button></div>`, { plain: true });
}

export function plugSetSheet(p) {
  const field = (x) => {
    const name = `name="${esc(x.key)}"`;
    if (x.type === "switch") return `<label class="check"><input type="checkbox" ${name} ${x.value ? "checked" : ""}>${esc(x.label)}</label>`;
    const input = x.type === "select" ? `<select ${name}>${x.options.map((o) => `<option ${o === x.value ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>` : x.type === "secret" ? `<input type="password" ${name} autocomplete="off" placeholder="${x.set ? "Saved. Leave empty to keep it." : ""}">` : `<input ${x.type === "number" ? `type="number" step="any"` : ""} ${name} value="${esc(x.value)}" autocomplete="off">`;
    return `<label>${esc(x.label)}</label>${input}`;
  };
  openSheet(`<h2>${esc(p.name)} Settings</h2><form data-form="plug-set" data-id="${p.id}">
    ${p.settings.map((x) => field(x) + (x.hint ? `<div class="muted small">${esc(x.hint)}</div>` : "")).join("")}
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Save</button></div>
  </form>`);
}
