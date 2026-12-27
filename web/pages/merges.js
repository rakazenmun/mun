import { app, api, here, inHere } from "../state.js";
import { esc, many } from "../text.js";
import { up } from "../places.js";
import { mergeById, mergeOn } from "./merge.js";

export const lineNow = () => app.lines.find(inHere);
const words = { waits: "Waits", on: "Merging and testing…", done: "Merged", stuck: "Needs you" };
const dots = { on: "working", done: "", stuck: "waiting" };
export const canLine = () => here("agents").filter((a) => a.git || a.repos?.some((r) => r.git)).length > 1;

export const mergesPage = () => `<div class="page"><div class="head"><div>${up("agents", "Agents")}<h1>Merge Branches</h1><div class="sub">One after another, with your test run before each one goes in.</div></div></div><div id="merges"></div></div>`;

function pickHtml(list) {
  if (!list.length) return `<div class="empty"><h2>Nothing to merge</h2><div>Agents with new commits on their own branch show up here.</div></div>`;
  const row = (b) => `<label class="row"><input type="checkbox" name="at" value="${b.id}/${esc(b.spot)}" ${b.busy || b.clash || b.fix ? "" : "checked"} ${b.busy ? "disabled" : ""}><span class="grow"><b>${esc(b.name)}</b>${b.spot ? ` in ${esc(b.spot)}` : ""} <span class="muted mono">${esc(b.branch)}</span><div class="muted">${many(b.ahead, "commit")} for ${esc(b.base)}${b.busy ? " · still working" : b.clash || b.fix ? ` · conflicts with ${esc(b.base)}` : ""}</div></span></label>`;
  return `<form class="debate-new merges" data-form="merges"><div class="list">${list.map(row).join("")}</div>
    <label>Test command</label><input name="command" class="mono" autocomplete="off" spellcheck="false" placeholder="Optional, like npm test" value="${esc(list.find((b) => b.hint)?.hint || "")}">
    <div class="hint">mun merges the first one on a copy, runs this there, and puts it on ${esc(list[0].base)} only if it passes. Then it takes the next one. If a branch conflicts or fails, mun stops there and shows you.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button class="btn blue">Merge These</button></div></form>`;
}

function lineHtml(l) {
  const row = (x) => {
    const m = x.merge && mergeById(x.merge);
    return `<div class="row"><span class="grow"><b>${esc(x.name)}</b>${x.spot ? ` in ${esc(x.spot)}` : ""}</span><span class="pill ${dots[x.state] || ""}">${dots[x.state] ? `<span class="dot ${dots[x.state]}"></span>` : ""}${words[x.state]}</span>${m && x.state !== "done" ? `<a class="btn small" href="#/merge/${m.id}">Open</a>` : ""}</div>`;
  };
  const left = l.list.filter((x) => x.state !== "done").length;
  const stuck = l.list.map((x) => x.merge && mergeById(x.merge)).find((m) => m && !["done", "dropped"].includes(m.status));
  return `${l.why ? `<div class="warn merges-why">${esc(l.why)}</div>` : ""}<div class="list">${l.list.map(row).join("")}</div>
    <div class="actions merges-end">${l.on ? `<button class="btn" data-act="line-stop">Stop</button>` : `<button class="btn" data-act="line-stop">Close</button>${left ? `<button class="btn blue" data-act="line-more" ${stuck && (stuck.left || mergeOn(stuck)) ? "disabled" : ""}>Go On</button>` : ""}`}</div>`;
}

export async function loadMerges() {
  const l = lineNow();
  const { branches } = l ? {} : await api("GET", `/api/projects/${app.project}/branches`);
  const box = document.getElementById("merges");
  if (box) box.innerHTML = l ? lineHtml(l) : pickHtml(branches);
}
