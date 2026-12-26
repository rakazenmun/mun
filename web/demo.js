import { app, here } from "./state.js";
import { gbs, esc, $ } from "./text.js";
import { main } from "./draw.js";

export const granite = () => app.settings.models.find((m) => m.name === "Granite");
export const setup = () => (app.local.installed || app.local.status === "outside" ? 0 : app.local.size);

export function demoOffer() {
  const g = granite();
  return `<div class="demo"><span class="muted">No key? Try two agents on a free model that runs on this computer.${g ? ` It downloads about ${gbs(g.size + setup())} first.` : ""}</span><button type="button" class="btn" data-act="demo">Try Without a Key</button></div><div class="err" role="alert" hidden></div>`;
}

const starter = () => (app.python ? `Coder, write hello.py that prints today's date, then run it with ${app.python}.` : "Coder, make a page called hello.html with a button that counts how many times I click it.");
const demoTeam = () => ["Helper", "Coder"].every((n) => here("agents").some((a) => a.name === n && a.provider === "ollama"));

export function noMessages() {
  if (!demoTeam()) return `<div class="empty"><h2>No messages yet</h2><div>Post to everyone or to one agent.</div></div>`;
  const ideas = ["Write a short, friendly text asking my neighbor to turn the music down", "Give me 5 names for a small bakery, with a line about each", starter()];
  return `<div class="empty"><h2>No messages yet</h2><div>Write a message below, or start from one of these.</div><div class="ideas">${ideas.map((t) => `<button class="btn" data-act="idea">${esc(t)}</button>`).join("")}</div></div>`;
}

export const loading = () => app.demo?.status === "downloading" && app.demo.project === app.project;

export function barHtml(model, after, keyId = "local") {
  const l = app.local;
  const p = app.pulls[`${keyId} ${model}`];
  const pick = app.settings.models.find((m) => m.tag === model);
  let line = `Getting ${pick?.name || model} ready…`;
  let done = 0;
  let total = 0;
  const setting = keyId === "local" && ["downloading", "unpacking", "starting"].includes(l.status);
  if (setting) {
    line = { downloading: "Getting Ollama…", unpacking: "Unpacking Ollama…", starting: "Starting Ollama…" }[l.status];
    if (l.status === "downloading") [done, total] = [l.done, l.total];
    if (l.lost) line = "Can't reach the download. Trying again…";
  } else if (p?.total > 1e6) {
    line = `Downloading ${pick?.name || model}…`;
    [done, total] = [p.done, p.total];
  }
  const bar = `<div class="meter ${total ? "" : "busy"}"><span style="width:${total ? Math.round((done / total) * 100) : 30}%"></span></div>`;
  const next = setting && !l.lost && pick ? ` Then ${pick.name}, ${gbs(pick.size)}.` : "";
  return `${bar}<span class="muted">${esc(line)}${total ? ` ${gbs(done)} of ${gbs(total)}.` : ""}${esc(next)} ${esc(after)}</span>`;
}

function demoHtml() {
  const d = app.demo;
  if (!d || d.project !== app.project) return "";
  if (d.status === "failed") return `<div class="banner"><span class="bad">${esc(d.error || "The download stopped.")}</span><button class="btn small" data-act="demo-retry">Try Again</button></div>`;
  return `<div class="banner calm demo-wait"><div class="grow">${barHtml(d.model, "You can send the message below once it's done.")}</div></div>`;
}

export function paintDemo() {
  const box = document.getElementById("demo");
  if (!box) return;
  box.innerHTML = demoHtml();
  $('form[data-form="post"] .send', main).disabled = loading();
}
