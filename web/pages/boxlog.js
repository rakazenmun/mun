import { app, api } from "../state.js";
import { esc } from "../text.js";
import { up } from "../places.js";

export function boxLogPage() {
  return `<div class="page">
    <div class="head"><div>${up("settings/walls", "Sandbox")}<h1>Box Log</h1><div class="sub">Setup steps, box commands and their output, and every try to connect a screen.</div></div><div class="tools"><button class="btn" data-act="copy-boxlog">Copy All</button></div></div>
    <div class="routes" id="boxlog"><div class="muted">Loading…</div></div>
  </div>`;
}

function boxLogHtml(e) {
  return `<div class="route"><div class="top"><span class="who"><b>${esc(e.kind)}</b></span><span class="muted">${new Date(e.at).toLocaleTimeString()}</span></div>
    <div class="route-text mono">${esc(e.text)}</div>${e.out ? `<pre>${esc(e.out)}</pre>` : ""}</div>`;
}

export const boxLogText = () => app.boxlog.map((e) => `[${new Date(e.at).toLocaleTimeString()}] ${e.kind}: ${e.text}${e.out ? `\n${e.out}` : ""}`).join("\n\n");

export function paintBoxLog() {
  const box = document.getElementById("boxlog");
  if (box) box.innerHTML = app.boxlog.length ? app.boxlog.slice().reverse().map(boxLogHtml).join("") : `<div class="empty"><h2>Nothing yet</h2><div>Box steps and commands show up here as they happen.</div></div>`;
}

export async function loadBoxLog() {
  app.boxlog = (await api("GET", "/api/box/log")).log;
  paintBoxLog();
}
