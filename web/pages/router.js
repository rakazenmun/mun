import { app, api } from "../state.js";
import { tint, esc, nick } from "../text.js";
import { routerForm } from "./settings.js";
import { pin, up } from "../places.js";

export function routerPage() {
  return `<div class="page">
    <div class="head"><div>${up("settings", "Settings")}<h1>Router</h1><div class="sub">When a message goes to everyone, it picks who answers.</div></div>${pin("router")}</div>
    <section class="group">${routerForm()}</section>
    <section class="group"><div class="group-head"><h2>Log</h2></div><div class="routes" id="routes"><div class="muted">Loading…</div></div></section>
  </div>`;
}

export function routeHtml(e) {
  return `<div class="route"><div class="top"><span class="who"><b class="${tint(e.from)}">${esc(nick(e.from))}</b> to ${esc(nick(e.to))}</span><span class="muted">${e.model ? `${esc(e.model)}${e.ms ? ` · ${(e.ms / 1000).toFixed(1)}s` : ""} · ` : ""}${new Date(e.at).toLocaleTimeString()}</span></div>
    <div class="route-text">${esc(e.text)}</div>
    ${e.decisions.map((d) => `<div class="turn ${d.yes ? "yes" : ""}"><span class="turn-how">${d.yes ? "Steps in" : "Quiet"}</span><b title="${esc(d.name)}">${esc(d.name)}</b><span class="muted">${esc(d.reason)}</span></div>`).join("")}
    ${e.error ? `<div class="turn"><span class="turn-how">No one</span><span class="muted">${esc(e.error)}</span></div>` : ""}
    ${e.raw ? `<details><summary>Raw answer</summary><pre>${esc(e.raw)}</pre></details>` : ""}</div>`;
}

export async function loadRoutes() {
  app.routes = (await api("GET", "/api/router")).log;
  const box = document.getElementById("routes");
  if (box) box.innerHTML = app.routes.length ? app.routes.slice().reverse().map(routeHtml).join("") : `<div class="empty"><h2>No decisions yet</h2><div>They show up here when someone writes to everyone.</div></div>`;
}
