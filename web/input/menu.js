import { agentById, app } from "../state.js";
import { $ } from "../text.js";
import { hold, giveBack } from "../focus.js";
import { canLine } from "../pages/merges.js";
import { agentSheet } from "../sheets/agent.js";

let menuFrom = null;

export const near = () => window.mun && !window.mun.far;

function keepIn(box, x, y) {
  box.style.left = Math.max(8, Math.min(x, innerWidth - box.offsetWidth - 8)) + "px";
  box.style.top = Math.max(8, Math.min(y, innerHeight - box.offsetHeight - 8)) + "px";
}

addEventListener("resize", () => {
  const box = document.getElementById("menu");
  if (!box.hidden) keepIn(box, box.offsetLeft, box.offsetTop);
});

function placeMenu(box, x, y) {
  menuFrom = hold(document.activeElement);
  menuFrom.el.setAttribute("aria-expanded", true);
  for (const el of box.querySelectorAll("a, button")) {
    el.setAttribute("role", "menuitem");
    el.tabIndex = -1;
  }
  box.hidden = false;
  keepIn(box, x, y);
  $("a, button", box).focus();
}

export function closeMenu() {
  document.getElementById("menu").hidden = true;
  menuFrom.el.removeAttribute("aria-expanded");
  giveBack(menuFrom);
}

export function actions(id, x, y) {
  const box = document.getElementById("menu");
  box.innerHTML = `<button data-act="edit-agent" data-id="${id}">Edit…</button>${near() ? `<button data-act="terminal" data-id="${id}">Open in Terminal</button>` : ""}<button data-act="save-tpl" data-id="${id}">Save as Template…</button><button data-act="export" data-id="${id}">Export Chat</button><button data-act="share-run" data-id="${id}">Share Run…</button><button data-act="gif-run" data-id="${id}">Save as GIF…</button><button data-act="clear" data-id="${id}">Clear</button><hr><button data-act="archive" data-id="${id}">Archive</button><button class="red" data-act="del-agent" data-id="${id}">Delete…</button>`;
  placeMenu(box, x, y);
}

export function menu(id, x, y) {
  const a = agentById(id);
  const box = document.getElementById("menu");
  box.innerHTML = `<a href="#/agent/${id}">Open</a><button data-act="edit-agent" data-id="${id}">Edit…</button><button data-act="save-tpl" data-id="${id}">Save as Template…</button>${app.projects.length > 1 ? `<button data-act="move-agent" data-id="${id}">Move to Project…</button>` : ""}<a href="#/agent/${id}/log">Log</a>${a.paused ? `<button data-act="resume" data-id="${id}">Resume</button>` : a.status === "working" || a.status === "waiting" ? `<button data-act="pause" data-id="${id}">Pause</button>` : ""}<hr><button data-act="archive" data-id="${id}">Archive</button><button class="red" data-act="del-agent" data-id="${id}">Delete…</button>`;
  placeMenu(box, x, y);
}

export function moreAgents(x, y) {
  const box = document.getElementById("menu");
  box.innerHTML = `${canLine() ? `<a href="#/merges">Merge Branches</a>` : ""}<button data-act="import-team">Import Team…</button><button data-act="export-team">Export Team</button>`;
  placeMenu(box, x, y);
}

export function openMenu(html, x, y, pick) {
  const box = document.getElementById("menu");
  box.innerHTML = html;
  for (const b of box.querySelectorAll("button")) b.onclick = () => pick(b);
  placeMenu(box, x, y);
}

document.getElementById("menu").addEventListener("keydown", (ev) => {
  const all = [...ev.currentTarget.querySelectorAll("a, button")];
  const at = all.indexOf(document.activeElement);
  const to = { ArrowDown: (at + 1) % all.length, ArrowUp: (at - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[ev.key];
  if (to !== undefined) all[to].focus();
  else if (ev.key === "Escape" || ev.key === "Tab") closeMenu();
  else return;
  ev.preventDefault();
  ev.stopPropagation();
});

document.addEventListener("contextmenu", (ev) => {
  const el = ev.target.closest("[data-agent]");
  if (!el) return;
  ev.preventDefault();
  menu(el.dataset.agent, ev.clientX, ev.clientY);
});

document.addEventListener("dblclick", (ev) => {
  const el = ev.target.closest("[data-agent]");
  if (!el || ev.target.closest("button")) return;
  getSelection().removeAllRanges();
  agentSheet(null, agentById(el.dataset.agent));
});

document.addEventListener("mousedown", (ev) => {
  const box = document.getElementById("menu");
  if (!box.hidden && !ev.target.closest("#menu")) closeMenu();
});
