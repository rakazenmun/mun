import { asking, closeAsk } from "../ask.js";
import { app, api, here } from "../state.js";
import { $, esc } from "../text.js";
import { main, sheet, say, toast, later } from "../draw.js";
import { keep } from "../focus.js";
import { closeSheet } from "../sheet.js";
import { ruleSheet } from "../pages/rules.js";
import { plug } from "../plug.js";
import { projectSheet } from "../pages/projects.js";
import { agentSheet } from "../sheets/agent.js";
import { issueSheet } from "../sheets/issue.js";
import { importSheet, exportTeam } from "../sheets/team.js";
import { keySheet } from "../sheets/key.js";
import { plugAddSheet } from "../pages/plugins.js";
import { closeMenu } from "./menu.js";

export const pal = { items: [], at: 0 };

function palItems() {
  const out = [];
  for (const a of app.agents) {
    const p = app.projects.find((x) => x.id === (a.project || "main"));
    out.push({ label: a.name, hint: p ? p.name : "Agent", run: async () => {
      if ((a.project || "main") !== app.project) await api("PATCH", `/api/projects/${a.project || "main"}`, { current: true });
      location.hash = `#/agent/${a.id}`;
    } });
  }
  for (const p of app.projects) if (p.id !== app.project) out.push({ label: `Switch to ${p.name}`, hint: "Project", run: async () => {
    await api("PATCH", `/api/projects/${p.id}`, { current: true });
    location.hash = "#/agents";
  } });
  const busy = here("agents").filter((a) => a.status === "working" || a.status === "waiting" || a.paused);
  if (busy.length) {
    const paused = busy.every((a) => a.paused);
    out.push({ label: paused ? "Resume All" : "Pause All", hint: "Action", run: () => api("POST", `/api/projects/${app.project}/${paused ? "resume" : "pause"}`) });
    out.push({ label: "Stop All", hint: "Action", run: () => api("POST", `/api/projects/${app.project}/stop`) });
  }
  out.push({ label: "Add Rule", hint: "Action", run: () => ruleSheet() });
  out.push({ label: "Add Agent", hint: "Action", run: () => agentSheet() });
  out.push({ label: "Fix a GitHub Issue", hint: "Action", run: issueSheet });
  out.push({ label: "Add API Key", hint: "Action", run: () => keySheet() });
  out.push({ label: "New Project", hint: "Action", run: () => projectSheet() });
  out.push({ label: "Import Team", hint: "Action", run: () => importSheet() });
  if (here("agents").length) out.push({ label: "Export Team", hint: "Action", run: exportTeam });
  document.querySelectorAll("[data-nav]").forEach((a) => out.push({ label: a.textContent.trim(), hint: "Page", run: () => (location.hash = a.getAttribute("href")) }));
  for (const h of ["Router", "Alerts", "Sandbox", "Phone", "Plugins", "MCP Servers", "Memory cap"]) out.push({ label: `${h} Settings`, hint: "Settings", run: () => openSettings(h) });
  out.push({ label: "Add Plugin", hint: "Action", run: plugAddSheet });
  out.push({ label: "Report a Problem", hint: "Action", report: true, run: () => {} });
  for (const c of plug.commands) out.push({ label: c.title, hint: c.hint || c.name, run: c.run });
  return out;
}

function openSettings(h) {
  location.hash = "#/settings";
  setTimeout(() => {
    const el = [...main.querySelectorAll(".group-head h2")].find((x) => x.textContent.trim().startsWith(h));
    if (!el) return;
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, 50);
}

function openPalette() {
  if (asking()) closeAsk();
  pal.items = palItems();
  pal.at = 0;
  const on = document.activeElement;
  if (on !== document.body && !sheet.contains(on)) keep(on);
  sheet.innerHTML = `<div class="pal" role="dialog" aria-modal="true" aria-label="Search"><input id="pal-q" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list" aria-label="Search agents, projects, pages and actions" placeholder="Search agents, projects, pages and actions" autocomplete="off" spellcheck="false"><div class="pal-list" id="pal-list" role="listbox" aria-label="Results"></div></div>`;
  sheet.hidden = false;
  sheet.dataset.pal = "1";
  drawPalette();
  $("#pal-q", sheet).focus();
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
  if (!q) return pal.items;
  return pal.items
    .map((it) => {
      const t = `${it.label} ${it.hint}`.toLowerCase();
      let i = 0;
      for (const c of q) {
        i = t.indexOf(c, i);
        if (i < 0) return null;
        i++;
      }
      return { it, score: t.startsWith(q) ? 0 : t.includes(q) ? 1 : 2 };
    })
    .filter(Boolean)
    .sort((a, b) => a.score - b.score)
    .map((x) => x.it);
}

export function drawPalette() {
  const list = palFound();
  pal.at = Math.max(0, Math.min(pal.at, list.length - 1));
  $("#pal-list", sheet).innerHTML = list.length
    ? list.map((it, i) => `<button class="pal-row ${i === pal.at ? "on" : ""}" role="option" id="pal-${i}" aria-selected="${i === pal.at}" tabindex="-1" data-pal="${i}"${it.report ? " data-report" : ""}><span>${esc(it.label)}</span><span class="muted">${esc(it.hint)}</span></button>`).join("")
    : `<div class="pal-none muted">Nothing matches</div>`;
  const q = $("#pal-q", sheet);
  if (list.length) q.setAttribute("aria-activedescendant", `pal-${pal.at}`);
  else {
    if (q.hasAttribute("aria-activedescendant")) say("Nothing matches");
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
