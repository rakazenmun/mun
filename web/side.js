import { listen } from "./report.js";
import { app, projectName, here, api } from "./state.js";
import { esc, left, dotOf, wordOf } from "./text.js";
import { homeOf, pinned, places, svg } from "./places.js";
import { sheet } from "./draw.js";
import { openSheet, closeSheet } from "./sheet.js";
import { offersHere } from "./pages/chat.js";
import { raceWaits } from "./pages/race.js";
import { mergesHere } from "./pages/merge.js";
import { unanswered } from "./pages/dashboard.js";
import { closePalette } from "./input/palette.js";
import { awayPill } from "./away.js";
import { rowsHtml } from "./aside.js";
import { tick } from "./now.js";

matchMedia("(orientation: portrait)").addEventListener("change", () => document.querySelector(".side nav .on")?.scrollIntoView({ block: "nearest", inline: "center" }));

const current = (a, on) => (on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));

function count(id, n, what) {
  document.getElementById(id).innerHTML = n ? `<span class="sr">, </span>${n}<span class="sr"> ${what}</span>` : "";
}

function paintPins() {
  const last = document.querySelector('.side [data-nav="settings"]');
  const html = places().filter(pinned).map((p) => `<a href="#/${esc(p.id)}" data-nav="${esc(p.id)}" data-pinned>${svg(p.icon)}${esc(p.title)}</a>`).join("");
  if (last.parentElement.dataset.pins === html) return;
  last.parentElement.dataset.pins = html;
  document.querySelectorAll("[data-pinned]").forEach((a) => a.remove());
  last.insertAdjacentHTML("beforebegin", html);
}

export function side() {
  document.getElementById("version").textContent = app.version ? `mun ${app.version}${app.device ? ` on ${app.host}` : ""}` : "";
  document.getElementById("sudden").hidden = !app.sudden;
  paintSaves();
  const hash = location.hash;
  paintPins();
  const at = hash.slice(2) || "agents";
  const links = [...document.querySelectorAll("[data-nav]")];
  const own = links.find((a) => a.dataset.nav === at || at.startsWith(`${a.dataset.nav}/`) && a.dataset.nav !== "settings")?.dataset.nav || homeOf(at) || at.split("/")[0];
  for (const a of links) {
    const was = a.classList.contains("on");
    a.classList.toggle("on", a.dataset.nav === own);
    current(a, a.classList.contains("on"));
    if (!was && a.classList.contains("on")) a.scrollIntoView({ block: "nearest", inline: "center" });
  }
  document.getElementById("side-project").textContent = projectName();
  const box = document.getElementById("side-agents");
  const list = here("agents");
  box.innerHTML = list.length
    ? list.map((a) => `<a href="#/agent/${a.id}" data-agent="${a.id}" ${hash.split("/")[2] === a.id ? `class="on" aria-current="page"` : ""}><span>${esc(a.name)}</span>${a.status === "limit" && a.until ? `<span class="wait">${left(a.until)}</span>` : ""}<span class="dot ${dotOf(a)}" title="${wordOf(a)}" aria-hidden="true"></span><span class="sr">${wordOf(a)}</span></a>`).join("")
    : `<div class="none">None yet</div>`;
  const chat = here("chat").length;
  app.seen[app.project] ??= chat;
  const unread = chat - app.seen[app.project];
  count("chat-count", unread > 0 && !hash.startsWith("#/chat") ? unread : 0, "new");
  const open = here("tasks").filter((t) => t.status !== "done").length;
  count("task-count", open, "open");
  const need = app.requests.length + here("agents").filter((a) => a.cut || ["error", "budget"].includes(a.status)).length + unanswered().length + (raceWaits() ? 1 : 0) + mergesHere().length + offersHere().filter((o) => o.state === "open").length;
  count("need-count", hash.startsWith("#/dashboard") ? 0 : need, "waiting on you");
  awayPill();
  paintAsks();
}

let drawn = "";

function paintAsks() {
  const box = document.getElementById("ask-rows");
  document.getElementById("asks").hidden = !app.requests.length;
  document.getElementById("req-pill").textContent = `${app.requests.length} request${app.requests.length === 1 ? "" : "s"} waiting`;
  const html = rowsHtml();
  if (html === drawn) return;
  drawn = html;
  const on = box.contains(document.activeElement) && document.activeElement.dataset.id;
  box.innerHTML = html;
  tick(box);
  if (on) (box.querySelector(`[data-id="${on}"]`) || document.getElementById("req-pill")).focus({ preventScroll: true });
}

export function paintSaves() {
  const { stuck, hurt } = app.saves;
  const box = document.getElementById("saves");
  const html = [stuck, ...hurt].filter(Boolean).map((t) => `<span>${esc(t)}</span>`).join("") + (app.quitting ? `<span>mun quits when everyone is done. <button class="link" data-act="stay-open">Keep it open</button></span>` : "") + (hurt.length ? `<button class="x" data-act="saves-seen" title="Close" aria-label="Close">×</button>` : "");
  if (box.innerHTML !== html) box.innerHTML = html;
  box.hidden = !html;
}

export function calm() {
  app.sudden = false;
  side();
  return api("DELETE", "/api/oops");
}

listen((html, name) => {
  if (sheet.dataset.pal) closePalette();
  if (app.sudden) calm();
  openSheet(html, { name });
}, closeSheet);
