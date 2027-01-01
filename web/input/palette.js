import { app, api, appName, here, short } from "../state.js";
import { $, ago, esc, nick, plain } from "../text.js";
import { odd } from "../asks.js";
import { main, sheet, say, toast, later } from "../draw.js";
import { keep } from "../focus.js";
import { closeSheet, leaveAsk } from "../sheet.js";
import { ruleSheet } from "../pages/rules.js";
import { plug } from "../plug.js";
import { projectSheet } from "../pages/projects.js";
import { openMessage } from "../pages/chat.js";
import { oldSheet } from "../pages/old.js";
import { agentSheet } from "../sheets/agent.js";
import { issueSheet } from "../sheets/issue.js";
import { importSheet, exportTeam } from "../sheets/team.js";
import { keySheet } from "../sheets/key.js";
import { plugAddSheet } from "../pages/plugins.js";
import { canLine } from "../pages/merges.js";
import { goNext, keyHint, waiting } from "../needs.js";
import { places } from "../places.js";
import { closeMenu } from "./menu.js";
import { actions, agentHere, hint, keysSheet } from "./keys.js";
import { changedHere, goFile } from "../pages/review.js";

export const pal = { items: [], at: 0, hits: [], n: 0, files: "" };

function palItems() {
  const out = actions();
  for (const a of app.agents) {
    const p = app.projects.find((x) => x.id === (a.project || "main"));
    out.push({ label: a.name, hint: p ? p.name : "Agent", run: async () => {
      if ((a.project || "main") !== app.project) await api("PATCH", `/api/projects/${a.project || "main"}`, { current: true });
      location.hash = `#/agent/${a.id}`;
    } });
  }
  for (const a of app.archived) out.push({ label: a.name, hint: "Archived", run: () => (location.hash = `#/archived/${a.id}`) });
  if (app.archived.length) out.push({ label: "Archive", hint: "Page", run: () => (location.hash = "#/archived") });
  for (const p of app.projects) if (p.id !== app.project) out.push({ label: `Switch to ${p.name}`, hint: "Project", run: async () => {
    await api("PATCH", `/api/projects/${p.id}`, { current: true });
    location.hash = "#/agents";
  } });
  if (waiting().length) out.push({ label: "Go to the Next Agent Waiting on You", hint: keyHint, run: goNext });
  const busy = here("agents").filter((a) => a.status === "working" || a.status === "waiting" || a.paused);
  if (busy.length) {
    const paused = busy.every((a) => a.paused);
    out.push({ label: paused ? "Resume All" : "Pause All", hint: "Action", run: () => api("POST", `/api/projects/${app.project}/${paused ? "resume" : "pause"}`) });
    out.push({ label: "Stop All", hint: "Action", run: () => api("POST", `/api/projects/${app.project}/stop`) });
  }
  out.push({ label: "Add Rule", hint: "Action", run: () => ruleSheet() });
  out.push({ label: "New Agent", hint: hint("new"), more: "add create", run: () => agentSheet() });
  out.push({ label: "Fix an Issue", hint: "Action", run: issueSheet });
  out.push({ label: "Add API Key", hint: "Action", run: () => keySheet() });
  out.push({ label: "New Project", hint: "Action", run: () => projectSheet() });
  if (canLine()) out.push({ label: "Merge Branches", hint: "Page", run: () => (location.hash = "#/merges") });
  out.push({ label: "Import Team", hint: "Action", run: () => importSheet() });
  if (here("agents").length) out.push({ label: "Export Team", hint: "Action", run: exportTeam });
  out.push({ label: "Import Old Chats", hint: "Action", more: "claude code codex cursor history", run: oldSheet });
  for (const [id, name] of [["cursor", "Cursor"], ["claudecode", "Claude Code"], ["codex", "Codex"], ["windsurf", "Windsurf"], ["vscode", "VS Code"]]) out.push({ label: `Import From ${name}`, hint: "Action", more: "chats rules servers shortcuts", run: () => (location.hash = `#/settings/import/${id}`) });
  out.push({ label: "Old Chats", hint: "Page", run: () => (location.hash = "#/old") });
  document.querySelectorAll(".side [data-nav]:not([data-pinned])").forEach((a) => out.push({ label: a.childNodes[1].data, hint: "Page", run: () => (location.hash = a.getAttribute("href")) }));
  for (const p of places()) out.push({ label: p.title, ...(p.id === "settings/mcp" && { more: "import claude code codex cursor" }), hint: p.home === "settings" ? "Settings" : "Page", run: () => (location.hash = `#/${p.id}`) });
  out.push({ label: "Keyboard Shortcuts", hint: hint("keys"), more: "keys help", run: keysSheet });
  for (const [h, at] of [["Alerts", "general"], ["Editor", "general"], ["Terminal", "general"], ["Walls", "walls"], ["Boxes", "walls"], ["Phone", "devices"], ["Other computers", "devices"]]) out.push({ label: `${h} Settings`, hint: "Settings", run: () => openPart(`settings/${at}`, h) });
  if (app.command) out.push({ label: "Use mun in Your Terminal", hint: "Settings", more: "command line cli shell install path", run: () => openPart("settings/general", "Terminal") });
  out.push({ label: "Memory Cap", hint: "Settings", run: () => openPart("local", "Memory cap") });
  out.push({ label: "Developer Mode", hint: "Settings", run: () => openPart("settings/general", "Developer") });
  out.push({ label: "Add Plugin", hint: "Action", run: plugAddSheet });
  out.push({ label: "Report a Problem", hint: "Action", report: true, run: () => {} });
  for (const c of plug.commands) out.push({ label: c.title, hint: c.hint || c.name, run: c.run });
  return out;
}

export function openPart(at, h) {
  location.hash = `#/${at}`;
  setTimeout(() => {
    const el = [...main.querySelectorAll(".group-head h2")].find((x) => x.textContent.trim().startsWith(h));
    if (!el) return;
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, 50);
}

// files
const fileItem = (id, file, changed) => ({ file, label: file, hint: changed ? "Changed" : "File", run: () => goFile(id, file) });

export function openFiles() {
  const a = agentHere();
  if (!a) return;
  openPalette("", a.id);
}

async function findFiles(id, q) {
  const changed = new Set(changedHere());
  const { files } = await api("POST", `/api/agents/${id}/find`, { q }).catch(() => ({ files: [] }));
  return files.map((f) => fileItem(id, f, changed.has(f))).sort((a, b) => (b.hint === "Changed") - (a.hint === "Changed"));
}

export function openPalette(q = "", files = "") {
  leaveAsk();
  pal.files = files;
  pal.items = files ? changedHere().map((f) => fileItem(files, f, true)) : palItems();
  Object.assign(pal, { at: 0, hits: [], more: false, busy: false });
  const on = document.activeElement;
  if (on !== document.body && !sheet.contains(on)) keep(on);
  sheet.innerHTML = `<div class="pal" role="dialog" aria-modal="true" aria-label="Search"><input id="pal-q" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list" aria-label="Search chats, agents, projects, pages and actions" placeholder="Search chats, agents, projects, pages and actions" autocomplete="off" spellcheck="false"><div class="pal-list" id="pal-list" role="listbox" aria-label="Results"></div><div class="pal-end muted" id="pal-end" hidden></div></div>`;
  if (files) {
    const name = `Find a file of ${app.agents.find((a) => a.id === files).name}`;
    $("#pal-q", sheet).placeholder = name;
    $("#pal-q", sheet).setAttribute("aria-label", name);
  }
  sheet.hidden = false;
  sheet.dataset.pal = "1";
  const box = $("#pal-q", sheet);
  box.value = q;
  box.focus();
  q || files ? typePalette() : drawPalette();
}

const wait = () => new Promise((r) => setTimeout(r, 120));

export async function typePalette() {
  const mine = ++pal.n;
  const q = $("#pal-q", sheet).value.trim();
  const { files } = pal;
  const go = !!files || q.length > 1 || /[^\x00-\x7f]/.test(q);
  Object.assign(pal, { at: 0, busy: go, ...(!go && { hits: [], more: false }) });
  drawPalette();
  if (!go) return;
  await wait();
  if (mine !== pal.n || !sheet.dataset.pal) return;
  const here = files || agentHere()?.id;
  const [got, found] = await Promise.all([files ? { hits: [] } : api("POST", "/api/search", { q }).catch(() => ({ hits: [] })), here && (files || q.length > 2) ? findFiles(here, q) : []]);
  if (mine !== pal.n || !sheet.dataset.pal) return;
  const on = pal.at && palFound()[pal.at];
  Object.assign(pal, { busy: false, more: got.more, hits: [...found.slice(0, files ? 50 : 5), ...got.hits.map((hit) => ({ hit, run: () => openHit(hit) }))] });
  if (on) pal.at = Math.max(0, palFound().indexOf(on));
  drawPalette();
}

function openHit(hit) {
  if (hit.kind === "chat") return openMessage(hit);
  location.hash = `#/old/${hit.id}/${hit.n}`;
}

function lit(text) {
  const words = $("#pal-q", sheet).value.trim().split(/\s+/).filter(Boolean).sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return plain(text).split(new RegExp(`(${words.join("|")})`, "gi")).map((t, i) => (i % 2 ? `<mark>${esc(t)}</mark>` : esc(t))).join("");
}

const said = { user: "You", tool: "Tool call", note: "Summary" };

function hitHtml(h) {
  const who = h.kind === "chat" ? [`${nick(h.from)} to ${nick(h.to)}`, app.projects.find((p) => p.id === h.project)?.name] : [h.from && (said[h.from] || appName(h.app)), h.from !== "" && h.title, appName(h.app), short(h.folder)];
  return `<span class="hit-text">${lit(h.text)}</span><span class="muted">${[...new Set(who.filter(Boolean))].map(esc).join(" · ")} · ${ago(h.at)}</span>`;
}

function palKey(ev) {
  if (ev.key.toLowerCase() !== "k" || !(ev.metaKey || ev.ctrlKey) || ev.shiftKey || ev.altKey) return false;
  ev.preventDefault();
  if (!document.getElementById("menu").hidden) closeMenu();
  sheet.dataset.pal ? closePalette() : openPalette();
  return true;
}

export function closePalette() {
  delete sheet.dataset.pal;
  closeSheet();
}

function palFound() {
  const q = ($("#pal-q", sheet)?.value || "").toLowerCase().trim();
  if (pal.files) {
    const mine = pal.items.filter((it) => it.label.toLowerCase().includes(q));
    const has = new Set(mine.map((it) => it.file));
    return [...mine, ...pal.hits.filter((it) => !has.has(it.file))];
  }
  if (!q) return pal.items;
  const found = pal.items
    .map((it) => {
      const t = `${it.label} ${it.hint} ${it.more || ""}`.toLowerCase();
      if (t.includes(q)) return { it, score: t.startsWith(q) ? 0 : 1 };
      // letters picked out of the hint too made "cost" find every import
      const name = it.label.toLowerCase();
      let i = 0;
      for (const c of q) {
        i = name.indexOf(c, i);
        if (i < 0) return null;
        i++;
      }
      return { it, score: 2 };
    })
    .filter(Boolean)
    .sort((a, b) => a.score - b.score);
  const near = found.filter((x) => x.score < 2);
  return [...near, ...pal.hits.map((it) => ({ it })), ...found.slice(near.length)].map((x) => x.it);
}

export function drawPalette() {
  const list = palFound();
  pal.at = Math.max(0, Math.min(pal.at, list.length - 1));
  $("#pal-list", sheet).innerHTML = list.length
    ? list.map((it, i) => `<button class="pal-row ${it.hit ? "found" : ""} ${i === pal.at ? "on" : ""}" role="option" id="pal-${i}" aria-selected="${i === pal.at}" tabindex="-1" data-pal="${i}"${it.report ? " data-report" : ""}>${it.hit ? hitHtml(it.hit) : `<span${it.file ? ` class="mono pal-file"` : ""}>${it.file ? odd(it.label) : esc(it.label)}</span><span class="muted">${esc(it.hint)}</span>`}</button>`).join("")
    : `<div class="pal-none muted">${pal.busy ? "Searching…" : "Nothing matches"}</div>`;
  const end = $("#pal-end", sheet);
  end.hidden = !pal.more;
  end.textContent = "These are the newest messages that match. Type more to narrow it down.";
  const q = $("#pal-q", sheet);
  if (list.length) q.setAttribute("aria-activedescendant", `pal-${pal.at}`);
  else {
    if (!pal.busy) say("Nothing matches");
    q.removeAttribute("aria-activedescendant");
  }
  $(".pal-row.on", sheet)?.scrollIntoView({ block: "nearest" });
}

export function movePalette(by) {
  const n = palFound().length;
  pal.at = (pal.at + by + n) % n;
  drawPalette();
}

export async function runPalette(i) {
  const it = palFound()[i];
  if (!it) return;
  closePalette();
  try {
    await it.run();
  } catch (err) {
    toast(err.message);
  }
}

later({ palKey });
