import { md } from "../md.js";
import { odd } from "../asks.js";
import { app, api, agentById, appName as apps, reposOf, short } from "../state.js";
import { $, ago, bubble, esc, long, many } from "../text.js";
import { main, sheet, toast } from "../draw.js";
import { closeSheet, openSheet } from "../sheet.js";
import { up } from "../places.js";
import { importNews } from "./import.js";

const SOME = 100;
const PART = 300;
const BEFORE = 60;

const date = (at) => (at ? new Date(at).toLocaleDateString() : "");
const lookOf = { app: null, rows: SOME, q: "", picked: new Set() };

// jump
export function point(el) {
  if (!el) return;
  main.querySelectorAll(".hit").forEach((x) => x.classList.remove("hit"));
  el.classList.add("hit");
  el.tabIndex = -1;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "center" });
}

// list
export function oldPage() {
  return `<div class="page">
    <div class="head"><div>${up("chat", "Chat")}<h1>Old Chats</h1><div class="sub">From Claude Code, Codex, Cursor and VS Code. They stay on this computer, and agents only get one when you send it.</div></div>
    <div class="tools"><button class="btn" data-act="find">Search All</button><button class="btn blue" data-act="old-look">Import</button></div></div>
    <div class="muted" id="old-busy" role="status"></div>
    <div id="old-list"><div class="muted">Loading…</div></div>
  </div>`;
}

const rowHtml = (c) => `<a class="row" href="#/old/${c.id}/0"><span class="grow"><b>${esc(c.title || "No name")}</b><span class="muted">${[apps(c.app), short(c.folder), date(c.end)].filter(Boolean).map(esc).join(" · ")}</span></span><span class="chev" aria-hidden="true">›</span></a>`;

export async function loadOldList() {
  const { chats, busy } = await api("GET", "/api/old");
  if (app.view !== "old") return;
  app.olds = chats;
  paintBusy(busy);
  paintList();
}

function paintList() {
  const box = document.getElementById("old-list");
  if (!box) return;
  const all = app.olds;
  if (!all.length) return void (box.innerHTML = `<div class="empty"><h2>No old chats yet</h2><div>Press Import to see what's on this computer. Nothing is copied until you pick it.</div></div>`);
  const more = all.length > app.rows;
  box.innerHTML = `<div class="list">${all.slice(0, app.rows).map(rowHtml).join("")}</div><div class="old-end">${more ? `<button class="btn small" data-act="old-more">Show More</button>` : ""}<button class="link red" data-act="old-clear">Delete All</button></div>`;
}

export function moreOld() {
  const at = app.rows;
  app.rows += PART;
  paintList();
  main.querySelectorAll("#old-list .row")[at]?.focus();
}

function paintBusy(b) {
  const box = document.getElementById("old-busy");
  if (box) box.textContent = b ? `Importing ${b.done.toLocaleString("en-US")} of ${b.total.toLocaleString("en-US")}…` : "";
}

export function oldNews(p) {
  if (p.ended) {
    paintBusy(null);
    toast([p.added && `Imported ${many(p.added, "chat")}.`, p.bad && `Couldn't read ${many(p.bad, "chat")}.`, p.why].filter(Boolean).join(" "));
  } else if (p.total) return /^settings\/import/.test(app.view) ? importNews(p) : paintBusy(p);
  if (app.view === "old") loadOldList().catch(() => {});
  if (/^settings\/import/.test(app.view)) importNews(p);
}

// one chat
export function oldChatPage() {
  return `<div class="page">
    <div class="head sticky"><div>${up("old", "Old Chats")}<h1 class="question" id="old-title">Old chat</h1><div class="sub" id="old-sub"></div></div>
    <div class="tools"><button class="btn blue" data-act="old-go">Go On With an Agent</button><button class="btn" data-act="old-drop">Delete</button></div></div>
    <div class="room old" id="old-room"><div class="muted">Loading…</div></div>
  </div>`;
}

function lineHtml(r) {
  const k = `old ${app.old.chat.id} ${r.n}`;
  if (r.r === "tool") return `<details class="ev-tool done" data-m="${r.n}"><summary><span class="k" title="${esc(r.k)}">${odd(r.k)}</span><span class="what mono">${odd(r.t)}</span><span class="r"></span></summary>${r.o ? `<pre>${esc(r.o)}</pre>` : ""}</details>`;
  if (r.r === "note") return `<details class="ev-tool done" data-m="${r.n}"><summary><span class="k">Summary</span><span class="what">What came before this</span><span class="r"></span></summary><pre>${esc(r.t)}</pre></details>`;
  return `<div class="msg ${r.r === "user" ? "mine" : ""}" data-m="${r.n}"><div class="who" role="heading" aria-level="2"><b>${r.r === "user" ? "You" : esc(apps(app.old.chat.app))}</b>${r.at ? ` · ${ago(r.at)}` : ""}</div>${bubble(r.t, k, (t) => md(t, []))}</div>`;
}

function paintOld() {
  const { chat, from, rows } = app.old;
  const left = chat.n - from - rows.length;
  document.getElementById("old-room").innerHTML = `${from ? `<button class="btn small older" data-act="old-part" data-up>Show older messages</button>` : ""}${rows.map(lineHtml).join("")}${left > 0 ? `<button class="btn small older" data-act="old-part">Show newer messages</button>` : ""}`;
}

export async function loadOld(id, n) {
  const got = await api("GET", `/api/old/${id}/${Math.max(0, n - BEFORE)}`).catch((err) => ({ err }));
  if (app.view !== `old/${id}/${n}`) return;
  if (got.err) return void (main.innerHTML = `<div class="page"><div class="empty"><h2>That chat is gone</h2><a class="btn" href="#/old">Old Chats</a></div></div>`);
  app.old = got;
  const c = got.chat;
  document.getElementById("old-title").textContent = c.title || "Old chat";
  document.title = `${c.title || "Old chat"} · mun`;
  document.getElementById("old-sub").textContent = [apps(c.app), short(c.folder), date(c.end)].filter(Boolean).join(" · ");
  const hit = n && got.rows.find((r) => r.n === n);
  if (hit && long(hit.t)) app.open.add(`old ${c.id} ${n}`);
  paintOld();
  if (n) point($(`#old-room > [data-m="${n}"]`, main));
}

export async function oldPart(up) {
  const { chat, from, rows } = app.old;
  const at = up ? Math.max(0, from - PART) : from + rows.length;
  const got = await api("GET", `/api/old/${chat.id}/${at}`);
  if (app.old?.chat.id !== chat.id || !document.getElementById("old-room")) return;
  const below = main.scrollHeight - main.scrollTop;
  if (up) Object.assign(app.old, { from: at, rows: [...got.rows.filter((r) => r.n < from), ...rows] });
  else app.old.rows = [...rows, ...got.rows];
  paintOld();
  if (up) main.scrollTop = main.scrollHeight - below;
  const next = $(`#old-room > [data-m="${up ? from - 1 : at}"]`, main);
  next.tabIndex = -1;
  next.focus({ preventScroll: true });
}

// go on
export function goSheet() {
  const { chat } = app.old;
  // git writes C:/shop where Windows says C:\shop
  const flat = (p) => String(p || "").replaceAll("\\", "/");
  const works = (a) => !!chat.folder && reposOf(a).some((r) => [r.folder, r.git?.repo].map(flat).includes(flat(chat.folder)));
  const all = [...app.agents].sort((a, b) => works(b) - works(a) || ((b.project || "main") === app.project) - ((a.project || "main") === app.project));
  if (!all.length) return openSheet(`<h2>Go On With an Agent</h2><p>You have no agents yet. Add one, then come back to this chat.</p><div class="actions"><button class="btn" data-act="close">Cancel</button><button class="btn blue" data-act="add-agent">Add Agent</button></div>`);
  const near = works(all[0]);
  const where = (a) => app.projects.find((p) => p.id === (a.project || "main"))?.name || "";
  openSheet(`<h2>Go On With an Agent</h2><p>The agent gets this chat as a file in its folder, then your message. Its model can read all of it.</p>
  <form data-form="old-go"><label>Agent</label><select name="agentId">${all.map((a) => `<option value="${a.id}">${esc(a.name)}${app.projects.length > 1 ? ` · ${esc(where(a))}` : ""}</option>`).join("")}</select>
    ${chat.folder && !near ? `<div class="hint">The old chat worked in <span class="mono">${esc(short(chat.folder))}</span>. No agent works there yet.</div>` : ""}
    <label>What should it do next?</label><textarea name="text" rows="3" placeholder="Finish the last thing we were doing"></textarea>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Send</button></div>
  </form>`);
}

export async function goOn(data, make) {
  await make(`/api/old/${app.old.chat.id}/go`, data);
  const p = agentById(data.agentId)?.project || "main";
  if (p !== app.project) await api("PATCH", `/api/projects/${p}`, { current: true });
  location.hash = `#/agent/${data.agentId}`;
}

// delete
export async function dropOld() {
  const { id, title } = app.old.chat;
  if (!confirm(`Delete "${title || "this chat"}" from mun? The original stays where it is.`)) return;
  await api("DELETE", `/api/old/${id}`);
  location.hash = "#/old";
}

export async function clearOld() {
  if (!confirm("Delete every old chat from mun? The originals stay where they are.")) return;
  await api("DELETE", "/api/old");
}

// import
export async function oldSheet() {
  openSheet(`<h2>Import Old Chats</h2><p>Looking…</p><div class="actions"><button class="btn" data-act="close">Cancel</button></div>`);
  const box = $(".sheet", sheet);
  const got = await api("POST", "/api/old/look").catch((err) => {
    if (box.isConnected) closeSheet();
    throw err;
  });
  if (!box.isConnected) return;
  Object.assign(lookOf, { chats: got.chats, rows: SOME, q: "", picked: new Set() });
  const odd = got.apps.reduce((n, a) => n + a.odd, 0);
  const left = got.apps.flatMap((a) => a.left.map(({ n, why }) => (n ? `${a.name} has ${many(n, "chat")} mun can't read: ${why}.` : why)));
  const some = got.chats.some((c) => c.had !== "same");
  openSheet(`<h2>Import Old Chats</h2><p>${some ? "Pick the ones you want. mun copies them and doesn't change the originals." : "There's nothing new to import."}</p>
  <form data-form="old-bring" class="bring">
    <div class="hint">${got.apps.map((a) => `${esc(a.name)}: ${a.found ? many(a.found, "chat").replace(/^\d+/, (n) => Number(n).toLocaleString("en-US")) : "none found"}`).join(" · ")}</div>
    ${got.chats.length ? `<input type="search" id="old-q" placeholder="Filter by name or folder" aria-label="Filter by name or folder" autocomplete="off"><label class="fix all"><input type="checkbox" name="all" ${some ? "" : "disabled"}><span class="grow" id="old-all"></span></label><div id="old-picks"></div>` : ""}
    <div class="hint">${some ? "mun hides the keys it spots, but an old chat can still have private things in it. " : ""}${odd ? `mun couldn't read ${many(odd, "file")}.` : ""}</div>${left.map((l) => `<div class="hint">${esc(l)}</div>`).join("")}
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">${some ? "Cancel" : "Close"}</button>${some ? `<button class="btn blue">Import</button>` : ""}</div>
  </form>`);
  if (got.chats.length) paintPicks();
}

const fits = (c) => `${c.title} ${c.folder} ${apps(c.app)}`.toLowerCase().includes(lookOf.q);
const free = () => lookOf.chats.filter((c) => c.had !== "same" && fits(c));

function paintPicks() {
  const all = lookOf.chats.filter(fits);
  const tag = { same: "Already in mun", old: "Has new messages" };
  document.getElementById("old-picks").innerHTML = all.length
    ? `${all.slice(0, lookOf.rows).map((c) => `<label class="fix"><input type="checkbox" name="pick" value="${c.id}" ${c.had === "same" ? "disabled" : ""} ${lookOf.picked.has(c.id) ? "checked" : ""}><span class="grow"><b>${esc(c.title || "No name")}</b><span class="muted">${[apps(c.app), short(c.folder), date(c.at)].filter(Boolean).map(esc).join(" · ")}</span></span>${c.had ? `<span class="tag">${tag[c.had]}</span>` : ""}</label>`).join("")}${all.length > lookOf.rows ? `<button type="button" class="btn small" data-act="old-picks">Show More</button>` : ""}`
    : `<div class="hint">Nothing matches</div>`;
  paintCount();
}

function paintCount() {
  const list = free();
  const on = list.filter((c) => lookOf.picked.has(c.id)).length;
  const box = $('[name="all"]', sheet);
  box.checked = !!list.length && on === list.length;
  box.indeterminate = on > 0 && on < list.length;
  box.disabled = !list.length;
  document.getElementById("old-all").textContent = `Pick all ${list.length.toLocaleString("en-US")}`;
  const n = lookOf.picked.size;
  const go = $(".btn.blue", sheet);
  if (go) go.textContent = n ? `Import ${n.toLocaleString("en-US")} ${n === 1 ? "Chat" : "Chats"}` : "Import";
}

export function filterPicks(q) {
  Object.assign(lookOf, { q: q.toLowerCase().trim(), rows: SOME });
  paintPicks();
}

export function morePicks() {
  const at = lookOf.rows;
  lookOf.rows += PART;
  paintPicks();
  sheet.querySelectorAll("#old-picks input")[at]?.focus();
}

export function pickOld(el) {
  const list = el.name === "all" ? free().map((c) => c.id) : [el.value];
  for (const id of list) lookOf.picked[el.checked ? "add" : "delete"](id);
  if (el.name === "all") for (const box of sheet.querySelectorAll('#old-picks [name="pick"]:enabled')) box.checked = el.checked;
  $(".err", sheet).hidden = true;
  paintCount();
}

export async function bringOld() {
  await api("POST", "/api/old/bring", { ids: [...lookOf.picked] });
}
