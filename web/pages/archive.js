import { api, app, agentById, names, short } from "../state.js";
import { $, aria, date, esc, gbs, many } from "../text.js";
import { main, toast } from "../draw.js";
import { closeSheet, openSheet } from "../sheet.js";
import { eventHtml } from "../events.js";
import { odd } from "../asks.js";
import { up } from "../places.js";

const sizes = {};
const SMALL = 1e6;
const mine = () => app.archived.filter((a) => a.project === app.project);
const byId = (id) => app.archived.find((a) => a.id === id);
const sum = (list) => list.reduce((n, a) => n + (sizes[a.id]?.all || 0), 0);
const weight = (n) => (n < SMALL ? "under 1 MB" : gbs(n));

export function shelfRow() {
  const list = mine();
  return list.length ? `<section class="group shelf-row"><div class="list"><a class="row" href="#/archived"><span class="grow"><b>Archive</b></span><span class="muted">${many(list.length, "agent")}</span><span class="chev" aria-hidden="true">›</span></a></div></section>` : "";
}

const about = (a) => [`Archived ${date(a.archived)}`, a.freed && "Folder removed", ...a.repos.map((r) => `<span class="mono">${esc(r.branch)}</span>`)].filter(Boolean).join(" · ");
const freeBtn = (a) => (!a.freed && sizes[a.id]?.free >= SMALL ? `<button class="btn small" data-act="free-agent" data-id="${a.id}" ${aria(`Free ${gbs(sizes[a.id].free)} from ${a.name}`)}>Free ${gbs(sizes[a.id].free)}</button>` : "");

const rowHtml = (a) => `<div class="row shelved"><a class="grow" href="#/archived/${a.id}"><b>${esc(a.name)}</b><span class="muted">${about(a)}</span></a><span class="muted nums">${sizes[a.id] ? weight(sizes[a.id].all) : ""}</span><span class="acts">${freeBtn(a)}<button class="btn small" data-act="unarchive" data-id="${a.id}" ${aria(`Bring ${a.name} back`)}>Bring Back</button><button class="link red" data-act="del-agent" data-id="${a.id}" ${aria(`Delete ${a.name}`)}>Delete</button></span></div>`;

export function archivePage() {
  return `<div class="page"><div class="head"><div>${up("agents", "Agents")}<h1>Archive</h1><div class="sub" id="shelf-sub"></div></div></div><div id="shelf"></div></div>`;
}

export function paintArchive() {
  const box = document.getElementById("shelf");
  if (!box) return;
  const list = mine().toSorted((a, b) => b.archived - a.archived);
  const all = list.every((a) => sizes[a.id]) && sum(list);
  document.getElementById("shelf-sub").textContent = list.length ? `${many(list.length, "agent")}${all ? ` · ${weight(all)} on disk` : ""}` : "";
  box.innerHTML = list.length ? `<div class="list">${list.map(rowHtml).join("")}</div>` : `<div class="empty"><h2>Nothing in the archive</h2><div>Archive an agent from its menu to put it away. Its chat and branch stay, and you can bring it back anytime.</div></div>`;
}

export async function loadShelved() {
  paintArchive();
  Object.assign(sizes, (await api("GET", "/api/archived")).sizes);
  if (app.view === "archived") paintArchive();
}

// one of them
export function shelvedPage(id) {
  const a = byId(id);
  if (!a) return `<div class="page"><div class="empty"><h2>That agent isn't in the archive</h2></div></div>`;
  return `<div class="page"><div class="head sticky"><div>${up("archived", "Archive")}<h1>${esc(a.name)} <span class="tag">Archived</span></h1><div class="sub mono">${esc(a.model)} · ${esc(app.clis[a.keyId]?.name || names[app.keys.find((k) => k.id === a.keyId)?.provider] || "")}</div></div>
    <div class="tools"><button class="btn red" data-act="del-agent" data-id="${id}">Delete</button><button class="btn blue" data-act="unarchive" data-id="${id}">Bring Back</button></div></div>
    <div class="split"><div class="col-feed"><div class="feed shelved" id="shelved"><div class="ev-note">Loading…</div></div></div>
    <div class="panel"><div class="box"><h3 aria-level="2">Archived</h3><div>${date(a.archived)}</div></div>
    ${a.repos.map((r) => `<div class="box"><h3 aria-level="2">${r.name ? `Git in ${r.name}` : "Git"}</h3><div class="mono">${esc(r.branch)}</div><div class="muted">from ${esc(r.base)} in <span class="mono">${esc(short(r.repo))}</span></div></div>`).join("")}
    <div class="box"><h3 aria-level="2">Disk</h3><div id="shelved-size"><span class="muted">Loading…</span></div></div></div></div></div>`;
}

export async function loadShelvedOne(id) {
  if (!byId(id)) return;
  const [data, all] = await Promise.all([api("GET", `/api/archived/${id}`), sizes[id] ? { sizes } : api("GET", "/api/archived")]);
  Object.assign(sizes, all.sizes);
  if (app.view !== `archived/${id}`) return;
  document.getElementById("shelved").innerHTML = data.events.map((e) => eventHtml(e, data.agent.name)).join("") || `<div class="ev-note">No messages yet.</div>`;
  paintSize(id);
  main.scrollTop = main.scrollHeight;
}

function paintSize(id) {
  const a = byId(id);
  const box = document.getElementById("shelved-size");
  if (box && a) box.innerHTML = `<div>${weight(sizes[id].all)}</div><div class="muted mono path" title="${esc(a.folder)}">${a.freed ? "" : esc(short(a.folder))}</div>${a.freed ? `<div class="muted">Its folder was removed.</div>` : ""}${freeBtn(a)}`;
}

// news
export function onArchived(p) {
  delete sizes[p.agentId];
  app.archived = app.archived.filter((a) => a.id !== p.agentId).concat(p.agent || []);
  if (p.agent) {
    app.agents = app.agents.filter((a) => a.id !== p.agentId);
    app.goals = app.goals.filter((g) => g.agentId !== p.agentId);
  }
  if (app.view === "archived") loadShelved().catch((e) => toast(e.message));
}

// acts
export async function putAway(id) {
  const a = agentById(id);
  if (["working", "waiting", "limit"].includes(a.status) && !confirm(`${a.name} is still working. Archive it anyway? It stops, and you can resume it when you bring it back.`)) return;
  await api("POST", `/api/agents/${id}/archive`);
  toast(`${a.name} is in the archive`, { text: "Undo", run: () => bringBack(id) });
}

export async function bringBack(id) {
  const a = await api("POST", `/api/agents/${id}/unarchive`);
  location.hash = `#/agent/${id}`;
  toast(`${a.name} is back`);
}

const left = ({ lost, more }) => (lost.length ? `<div class="warn">${lost.map(odd).join(", ")}${more ? ` and ${more} more` : ""} ${lost.length + more > 1 ? "aren't" : "isn't"} in git, so ${lost.length + more > 1 ? "they go" : "it goes"} too.</div>` : "");

async function ask(title, id, html) {
  openSheet(`<h2>${esc(title)}</h2><p>Checking what's in its folder…</p><div class="actions"><button class="btn" data-act="close">Cancel</button></div>`);
  const box = $(".sheet", document.getElementById("sheet"));
  const loss = await api("GET", `/api/agents/${id}/loss`).catch((err) => ({ error: err.message }));
  if (!box.isConnected) return;
  if (loss.error) return void ($("p", box).textContent = loss.error);
  openSheet(html(loss));
  // Enter keeps what's only there
  if (loss.lost.length) $('[data-act="close"]', document.getElementById("sheet")).focus();
}

export const deleteSheet = (id) => {
  const a = agentById(id) || byId(id);
  return ask(`Delete ${a.name}?`, id, (loss) => `<h2>Delete ${esc(a.name)}?</h2><p>Its chat, memory and undo history are deleted for good.${loss.folder ? ` Its folder stays at <span class="mono">${esc(short(loss.folder))}</span>.` : ""}</p>
    ${loss.repos.filter((r) => r.ahead).map((r) => `<div class="warn">${many(r.ahead, "commit")} on <span class="mono">${esc(r.branch)}</span> ${r.ahead > 1 ? "aren't" : "isn't"} in ${esc(r.base)} yet. The branch stays in <span class="mono">${esc(short(r.repo))}</span>.</div>`).join("")}${left(loss)}
    <div class="actions"><button class="btn" data-act="close">Cancel</button>${a.archived ? "" : `<button class="btn" data-act="archive" data-id="${id}">Archive Instead</button>`}<button class="btn red" data-act="del-now" data-id="${id}">Delete</button></div>`);
};

export const freeSheet = (id) => {
  const a = byId(id);
  return ask(`Free ${gbs(sizes[id].free)}?`, id, (loss) => `<h2>Free ${gbs(loss.size.free)}?</h2><p>This removes ${esc(a.name)}'s folder. Its chat and ${loss.repos.map((r) => `<span class="mono">${esc(r.branch)}</span>`).join(", ") || "memory"} stay, and mun makes the folder again when you bring ${esc(a.name)} back.</p>${left(loss)}
    <div class="actions"><button class="btn" data-act="close">Cancel</button><button class="btn ${loss.lost.length ? "red" : "blue"}" data-act="free-now" data-id="${id}">Remove Folder</button></div>`);
};

export async function dropFolder(id, at, sure) {
  const { name } = agentById(id);
  const stays = at.git ? `The branch ${at.git.branch} stays in your repo.` : "The folder stays as it is.";
  const loss = at.git && !sure ? await api("GET", `/api/agents/${id}/loss/${at.name}`) : { lost: [] };
  if (loss.lost.length) {
    openSheet(`<h2>Remove ${esc(at.name)} from ${esc(name)}?</h2><p>${esc(stays)}</p>${left(loss)}
    <div class="actions"><button class="btn" data-act="close">Cancel</button><button class="btn red" data-act="drop-now" data-repo="${esc(at.name)}" data-id="${id}">Remove</button></div>`);
    return void $('[data-act="close"]', document.getElementById("sheet")).focus();
  }
  if (!sure && !confirm(`Remove ${at.name} from ${name}? ${stays}`)) return;
  await api("DELETE", `/api/agents/${id}/folders/${at.name}`);
  return true;
}

export async function freeNow(id) {
  const a = await api("POST", `/api/agents/${id}/free`);
  closeSheet();
  sizes[id] = a.size;
  if (app.view === `archived/${id}`) paintSize(id);
}
