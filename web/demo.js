import { app } from "./state.js";
import { gbs, esc, $ } from "./text.js";
import { main } from "./draw.js";
import { fit } from "./composer.js";

export const granite = () => app.settings.models.find((m) => m.name === "Granite");
export const setup = () => (app.local.installed || app.local.status === "outside" ? 0 : app.local.size);

export function demoOffer() {
  const g = granite();
  return `<div class="demo"><span class="muted">No key? Try two agents on a free model that runs on this computer.${g ? ` It downloads about ${gbs(g.size + setup())} first.` : ""}</span><button type="button" class="btn" data-act="demo">Try Without a Key</button></div>`;
}

const starter = () => (app.python ? `Coder, write hello.py that prints today's date, then run it with ${app.python}.` : "Coder, make a page called hello.html with a button that counts how many times I click it.");
export const loading = () => app.demo?.status === "downloading" && app.demo.project === app.project;

function demoHtml() {
  const d = app.demo;
  if (!d || d.project !== app.project) return "";
  if (d.status === "failed") return `<div class="banner"><span class="bad">${esc(d.error || "The download stopped.")}</span><button class="btn small" data-act="demo-retry">Try Again</button></div>`;
  const l = app.local;
  const p = app.pulls[`local ${d.model}`];
  let line = "Getting the demo team's model ready…";
  let done = 0;
  let total = 0;
  if (["downloading", "unpacking", "starting"].includes(l.status)) {
    line = { downloading: "Getting Ollama…", unpacking: "Unpacking Ollama…", starting: "Starting Ollama…" }[l.status];
    if (l.status === "downloading") [done, total] = [l.done, l.total];
    if (l.lost) line = "Can't reach the download. Trying again…";
  } else if (p?.total > 1e6) {
    line = `Downloading ${app.settings.models.find((m) => m.tag === d.model)?.name || d.model}…`;
    [done, total] = [p.done, p.total];
  }
  const bar = `<div class="meter"><span style="width:${total ? Math.round((done / total) * 100) : 0}%"></span></div>`;
  const next = l.status === "downloading" && !l.lost && granite() ? ` Then ${granite().name}, ${gbs(granite().size)}.` : "";
  return `<div class="banner calm demo-wait"><div class="grow">${bar}<span class="muted">${esc(line)}${total ? ` ${gbs(done)} of ${gbs(total)}.` : ""}${next} You can send the message below once it's done.</span></div></div>`;
}

export function fillStarter() {
  const box = app.view === "chat" && (app.starter === app.project || loading()) && $('form[data-form="post"] textarea', main);
  if (!box || box.value) return;
  box.value = starter();
  fit(box);
}

export function paintDemo() {
  const box = document.getElementById("demo");
  if (!box) return;
  box.innerHTML = demoHtml();
  $('form[data-form="post"] .send', main).disabled = loading();
}
