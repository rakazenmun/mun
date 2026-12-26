import { app, api } from "../state.js";
import { tint, esc, nick } from "../text.js";
import { routerName } from "./settings.js";

export function routerPage() {
  return `<div class="page">
    <div class="head"><div><h1>Router</h1><div class="sub">${routerName()}</div></div><div class="tools"><a class="btn" href="#/settings">Change</a></div></div>
    <div class="routes" id="routes"><div class="muted">Loading…</div></div>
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
