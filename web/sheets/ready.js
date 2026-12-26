import { api } from "../state.js";
import { $, esc } from "../text.js";
import { odd } from "../asks.js";
import { label } from "../sheet.js";
import { paintExtra } from "./agent.js";

const lines = (text) => text.split("\n").map((l) => l.trim()).filter(Boolean);
const box = (form) => $(".ready", form);
const nameOf = (dir) => dir.split(/[\\/]/).filter(Boolean).at(-1);

export const readyHtml = (branch) => `<div class="ready" ${branch ? "" : "data-race"} hidden></div>`;

function folders(form) {
  const f = form.elements;
  if (form.dataset.form === "race") return [f.spot.value || f.folder.value];
  if (form.dataset.form === "issue-go") return [f.folder.value];
  return [f.repo?.value || "", ...lines(f.more?.value || "")];
}

const row = (f) => `<label class="check"><input type="checkbox" value="${esc(f.path)}" ${f.on ? "checked" : ""}><span class="mono">${odd(f.path)}</span>${f.gone ? ` <span class="muted">not there now</span>` : ""}</label>`;

function part(p, race, many) {
  const who = many ? ` (${nameOf(p.repo)})` : "";
  return `<div class="ready-repo" data-folder="${esc(p.folder)}" data-was="${esc(JSON.stringify([p.files?.filter((f) => f.on).map((f) => f.path) || [], p.setup]))}">
    ${race ? "" : `<label>Files to copy${esc(who)}</label><div class="checks">${p.files.map(row).join("")}</div>
    <div class="pick"><input class="ready-file" autocomplete="off" spellcheck="false" aria-label="Another file to copy${esc(who)}" placeholder="${p.files.length ? "Another file, like config/local.json" : "Like .env or config/local.json"}"><button type="button" class="btn" data-act="ready-add">Add</button></div>
    <div class="hint">For files git ignores, like .env. The agent's commands can read them. The agent itself sees [key hidden] in place of keys, and mun keeps them out of commits.</div>`}
    <label>Setup command${esc(who)}</label><input class="ready-setup mono" maxlength="1000" autocomplete="off" spellcheck="false" aria-label="Setup command${esc(who)}" value="${esc(p.setup)}" placeholder="Optional, like npm ci">
    <div class="hint">Runs once in each new copy, before the agent starts. mun remembers it for this ${race ? "folder" : "repo"}.${p.offers.filter((o) => o.command !== p.setup).map((o) => ` <span><button type="button" class="link" data-act="ready-use" data-text="${esc(o.command)}">Use <span class="mono">${esc(o.command)}</span></button> from ${esc(o.from)}.</span>`).join("")} <span class="reads">${esc(p.reads)}</span></div>
  </div>`;
}

function branchNote(p) {
  if (p.why) return `<span class="red">${esc(p.why)}</span>`;
  if (!p.typed || p.branch === p.typed) return "";
  return `It will be <span class="mono">${esc(p.branch)}</span>${p.branch === p.want ? "" : `, because ${esc(p.want)} is taken or too close to another branch`}.`;
}

const partOf = (at, folder) => [...at.querySelectorAll(".ready-repo")].find((el) => el.dataset.folder === folder);
const setupIn = (at, folder) => partOf(at, folder)?.querySelector(".ready-setup").value.trim();

let turn = 0;

export async function paintReady(form) {
  const at = form && box(form);
  if (!at) return;
  const race = "race" in at.dataset;
  const all = folders(form);
  const mine = ++turn;
  const branch = form.elements.branch?.value || "";
  const name = form.dataset.form === "issue-go" ? form.dataset.name : form.elements.name?.value;
  const got = await Promise.all(all.map((folder) => (folder.trim() ? api("POST", "/api/ready", { folder, name, branch, race, setup: setupIn(at, folder) }).then((p) => ({ ...p, folder }), () => null) : null)));
  if (mine !== turn || !at.isConnected) return;
  const list = got.filter(Boolean);
  const key = JSON.stringify(list.map((p) => p.repo));
  at.hidden = !list.length;
  if (at.dataset.key !== key) {
    at.dataset.key = key;
    at.innerHTML = list.length ? `${race ? "" : `<label>Branch</label><input name="branch" class="mono" maxlength="200" autocomplete="off" spellcheck="false" value="${esc(branch)}"><div class="hint" id="branch-note"></div>`}${list.map((p) => part(p, race, list.length > 1)).join("")}` : "";
    label(at);
  }
  for (const p of list) $(".reads", partOf(at, p.folder)).textContent = p.reads;
  if (!race && list.length) {
    form.elements.branch.placeholder = got[0]?.branch && !branch ? got[0].branch : "mun/name";
    $("#branch-note", at).innerHTML = branchNote(list.find((p) => p.typed && p.branch !== p.typed) || list[0]);
  }
  note(form);
}

const read = (el) => ({ folder: el.dataset.folder, files: [...el.querySelectorAll(".checks input:checked")].map((i) => i.value), setup: $(".ready-setup", el).value.trim() });

export function readyOf(form) {
  const at = box(form);
  if (!at) return [];
  const race = "race" in at.dataset;
  return [...at.querySelectorAll(".ready-repo")].flatMap((el) => {
    const typed = $(".ready-file", el)?.value.trim();
    const now = read(el);
    if (typed) now.files.push(typed);
    if (JSON.stringify([now.files, now.setup]) === el.dataset.was) return [];
    return [race ? { folder: now.folder, race, setup: now.setup } : now];
  });
}

export function readyWords(form) {
  const all = form && box(form) ? [...box(form).querySelectorAll(".ready-repo")].map(read) : [];
  const files = all.flatMap((x) => x.files);
  const setups = all.map((x) => x.setup).filter(Boolean);
  return [form?.elements.branch?.value.trim(), files.length && `Copies ${files.join(", ")}`, setups.length && `Runs ${setups.join(", ")}`].filter(Boolean);
}

function note(form) {
  const set = $(".ready-set", form);
  if (set) set.textContent = readyWords(form).join(", ");
  else paintExtra();
}

export function addFile(el) {
  const at = el.closest(".ready-repo");
  const input = $(".ready-file", at);
  const file = input.value.trim();
  if (!file) return input.focus();
  const old = [...at.querySelectorAll(".checks input")].find((i) => i.value === file);
  if (old) old.checked = true;
  else $(".checks", at).insertAdjacentHTML("beforeend", row({ path: file, on: true }));
  input.value = "";
  input.focus();
  note(el.closest("form"));
}

export function useSetup(el) {
  const form = el.closest("form");
  const input = $(".ready-setup", el.closest(".ready-repo"));
  input.value = el.dataset.text;
  el.parentElement.remove();
  input.focus();
  note(form);
  paintReady(form);
}

let timer = 0;
document.addEventListener("input", (ev) => {
  const form = ev.target.form;
  if (!form || !box(form)) return;
  if (["repo", "more", "folder", "branch", "name", "spot"].includes(ev.target.name) || ev.target.matches(".ready-setup")) {
    note(form);
    clearTimeout(timer);
    timer = setTimeout(() => paintReady(form), 300);
  } else note(form);
});

document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Enter" || !ev.target.matches?.(".ready-file") || !ev.target.value.trim()) return;
  ev.preventDefault();
  addFile(ev.target);
});

document.addEventListener("toggle", (ev) => {
  if (ev.target.open && ev.target.matches?.(".extra") && $(".ready", ev.target)) paintReady(ev.target.closest("form"));
}, true);

// agent
const words = { run: "running", ok: "done", fail: "failed", denied: "not allowed", cut: "stopped" };

export function setupHtml(a, folder) {
  const x = a?.ready?.find((r) => r.folder === folder);
  if (!x) return "";
  return `${x.files.length ? `<div class="muted">Copied from your repo: ${x.files.map((f) => `<span class="mono">${odd(f)}</span>`).join(", ")}</div>` : ""}
  ${x.setup ? `<div>Setup <span class="mono">${esc(x.setup)}</span> <span class="${x.state === "fail" ? "red" : "muted"}">${words[x.state] || "waiting"}</span>${["ok", "fail", "denied"].includes(x.state) ? ` <button class="link" data-act="setup-again" data-folder="${esc(folder)}">Run Again</button>` : ""}</div>${x.stop ? `<div class="muted">${odd(x.stop)} <button class="link" data-act="setup-again" data-loose="1" data-folder="${esc(folder)}">Run without the wall once</button></div>` : ""}` : ""}`;
}

export function paintSetup(a) {
  for (const el of document.querySelectorAll(".git-setup")) {
    const now = setupHtml(a, el.dataset.folder);
    if (el.dataset.was !== now) el.innerHTML = el.dataset.was = now;
  }
}
