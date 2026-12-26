import { odd, sign } from "../asks.js";
import * as lines from "../lines.js";
import { app, api, agentById, raceNow, short, here, reposOf, editor } from "../state.js";
import { aria, esc, many, $, controls } from "../text.js";
import { toast, sheet, main } from "../draw.js";
import { closeSheet } from "../sheet.js";

function how(f) {
  if (f.before === null) return "add";
  if (f.after === null) return "gone";
  return "edit";
}

function changeHtml(c, full) {
  const files = c.files.map((f, n) => `<button class="cf ${how(f)}" data-act="diff" data-id="${c.id}" data-n="${n}" aria-expanded="${app.diffs.has(`${c.id}/${n}`)}">${sign(how(f))}<span class="mono">${odd(f.show)}</span>${f.before === "big" && f.after !== "big" ? `<span class="muted"> · over 10 MB, no copy kept</span>` : ""}</button>${app.diffs.get(`${c.id}/${n}`) ?? ""}`).join("");
  const label = c.tool === "race" ? `kept from the race <span class="mono">${odd(c.label)}</span>` : c.tool === "run_command" ? `ran <span class="mono">${odd(c.label)}</span>` : c.tool === "move_file" ? `moved <span class="mono">${odd(c.label)}</span>` : `${c.tool === "edit_file" ? "edited" : c.tool === "write_file" ? (c.files[0].before === null ? "created" : "wrote") : "deleted"} <span class="mono">${odd(c.label)}</span>`;
  const tools = c.undone ? `<span class="tag">Undone</span>` : `<button class="btn small" data-act="undo" data-id="${c.id}" ${aria(`Undo ${c.label}`)}>Undo</button>${full ? `<button class="btn small" data-act="rollback" data-id="${c.id}" ${aria(`Roll Back to Here, ${c.label}`)}>Roll Back to Here</button>` : ""}`;
  return `<div class="change ${c.undone ? "done" : ""}" data-change="${c.id} ${!!c.undone}"><div class="top"><span class="what" title="${esc(c.label)}">${label}</span><span class="muted when">${new Date(c.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span></div>${full ? files : `<div class="muted">${c.files.length} file${c.files.length === 1 ? "" : "s"}</div>`}${c.over ? `<div class="muted">The folder has over 2,000 files, so some may be missing here.</div>` : ""}<div class="tools">${tools}</div></div>`;
}

export async function flip(el, most = Infinity) {
  // a press while the newest change loads by itself still opens it, however long it is
  if (el.dataset.busy) return void (el.dataset.pressed = 1);
  const [k, url] = linesAt(el);
  const open = el.getAttribute("aria-expanded") === "true";
  if (open) {
    app.diffs.delete(k);
    el.nextElementSibling.remove();
    lines.drop(k);
  } else {
    el.dataset.busy = 1;
    const out = await api("GET", url).finally(() => delete el.dataset.busy);
    if ((out.lines?.length > most && !el.dataset.pressed) || !el.isConnected) return;
    const html = lines.linesHtml(k, out);
    app.diffs.set(k, html);
    el.insertAdjacentHTML("afterend", html);
  }
  el.setAttribute("aria-expanded", !open);
}

// a step in the chat said it changed 1 place and never showed which
export async function stepLines(el) {
  const k = `step/${el.dataset.change}`;
  if (!el.open) {
    el.querySelector(".diff")?.remove();
    return lines.drop(k);
  }
  if (el.querySelector(".diff")) return;
  const out = await api("GET", `/api/agents/${el.dataset.agent}/changes/${el.dataset.change}/0`).catch((err) => ({ note: err.message }));
  if (el.open && el.isConnected && !el.querySelector(".diff")) $("summary", el).insertAdjacentHTML("afterend", lines.linesHtml(k, { note: out.note, lines: out.lines }));
}

// page
export function changesPage(id) {
  const a = agentById(id);
  if (!a) return `<div class="page"><div class="empty"><h2>That agent is gone</h2></div></div>`;
  return `<div class="page">
    <div class="head"><div><h1>${esc(a.name)} Changes</h1><div class="sub">File changes ${esc(a.name)} made, newest first</div></div>
    <div class="tools"><span class="ctl" data-ctl="${a.id}">${controls(a)}</span>${a.repos ? `<button class="btn" data-act="undo-job">Undo Last Job…</button>` : ""}<a class="btn" href="#/agent/${a.id}">Back</a></div></div>
    <div class="banner plain"><div><b>Undo</b> puts back one change. <b>Roll Back to Here</b> undoes that change and everything after it. ${esc(a.name)} has to be stopped first.
    <ul class="muted"><li><b>Covered:</b> files ${esc(a.name)} writes or deletes, anywhere, and files its commands change inside its ${a.repos ? "folders" : "folder"}.${a.repos ? ` <b>Undo Last Job</b> puts back all it changed since your last message, in every folder.` : ""}</li><li><b>Not covered:</b> what a command changes outside the folder (installs, other folders, settings), messages, web requests, node_modules, .git, files over 10 MB.</li><li>A file that changed again since, by you or another agent, is left alone.</li><li>Undone changes can't be redone. mun keeps the last 200.</li></ul></div></div>
    <mun-notes class="notes full" data-agent="${a.id}" data-tip></mun-notes>
    <div class="changes full" id="changes"><div class="muted">Loading…</div></div>
    <mun-notes class="notes-bar" data-agent="${a.id}" data-bar></mun-notes>
  </div>`;
}

export async function loadChanges(id) {
  const { changes } = await api("GET", `/api/agents/${id}/changes`);
  const box = document.getElementById("changes");
  if (!box) return;
  const list = changes.slice().reverse();
  if (app.view.endsWith("/changes")) {
    const left = !app.goto && !box.querySelector(".change") && list.filter((c) => !c.undone);
    paintChanges(box, list);
    // a test run leaves a cache folder behind, and that was all it showed
    const first = left && (left.find((c) => c.tool !== "run_command") || left[0]);
    const n = first ? Math.max(0, first.files.findIndex((f) => ![f.before, f.after].includes("dir"))) : 0;
    const el = first ? box.children[list.indexOf(first)].querySelectorAll(".cf")[n] : null;
    if (el?.getAttribute("aria-expanded") === "false") await flip(el, 1000).catch(() => {});
    await arrive();
  } else box.innerHTML = list.length ? list.slice(0, 3).map((c) => changeHtml(c)).join("") : `<div class="muted">No file changes yet.</div>`;
}

function paintChanges(box, list) {
  if (!list.length) return void (box.innerHTML = `<div class="muted">No file changes yet.</div>`);
  const want = new Map(list.map((c) => [`${c.id} ${!!c.undone}`, c]));
  for (const el of [...box.children]) if (!want.has(el.dataset.change)) el.remove();
  [...want].forEach(([k, c], i) => {
    if (box.children[i]?.dataset.change !== k) box.insertBefore(Object.assign(document.createElement("template"), { innerHTML: changeHtml(c, true) }).content, box.children[i] || null);
  });
}

// branch
const branchAt = () => app.view.split("/")[3] || "";

export function branchPage(id) {
  const a = agentById(id);
  const at = branchAt();
  const { git } = reposOf(a).find((r) => !at || r.name === at) || {};
  if (!git) return `<div class="page"><div class="empty"><h2>That branch is gone</h2></div></div>`;
  return `<div class="page">
    <div class="head"><div><h1>${esc(a.name)} Branch</h1><div class="sub" id="branch-line">Everything on <span class="mono">${esc(git.branch)}</span> that isn't on <span class="mono">${esc(git.base)}</span>${at ? ` in ${at}` : ""}</div></div>
    <div class="tools"><a class="btn" href="#/agent/${a.id}">Back</a></div></div>
    <mun-notes class="notes full" data-agent="${a.id}" data-tip></mun-notes>
    <div class="changes full" id="branch"><div class="muted">Loading…</div></div>
    <mun-notes class="notes-bar" data-agent="${a.id}" data-bar></mun-notes>
  </div>`;
}

const nums = (f) => `<span class="muted nums">${f.plus ? `<span class="plus">+${f.plus}</span>` : ""}${f.minus ? ` <span class="minus">−${f.minus}</span>` : ""}</span>`;

export async function loadBranch(id) {
  const box = document.getElementById("branch");
  const at = branchAt();
  const p = await api("GET", `/api/agents/${id}/branch${at ? `/${at}` : ""}`);
  if (!box.isConnected) return;
  const first = !box.querySelector(".cf");
  app.branch = p;
  const html = await Promise.all(p.files.map(async (f, n) => {
    const file = at ? `${at}:${f.path}` : f.path;
    const k = `branch/${id}/${file}`;
    const open = first ? n < 10 && f.plus + f.minus < 1000 : app.diffs.has(k);
    app.diffs.delete(k);
    if (open) app.diffs.set(k, lines.linesHtml(k, await api("GET", `/api/agents/${id}/branch/${p.id}/${n}`)));
    return `<button class="cf ${f.how}" data-act="branch-diff" data-n="${n}" data-file="${esc(file)}" aria-expanded="${open}">${sign(f.how)}<span class="mono">${odd(file)}</span>${nums(f)}</button>${app.diffs.get(k) ?? ""}`;
  }));
  if (!box.isConnected || app.branch !== p) return;
  box.innerHTML = `${html.join("") || `<div class="muted">Nothing new since ${esc(p.base)}.</div>`}${p.loose ? `<div class="muted">${many(p.loose, "changed file")} in the folder ${p.loose === 1 ? "isn't" : "aren't"} committed yet, so ${p.loose === 1 ? "it isn't" : "they aren't"} here.</div>` : ""}`;
  await arrive();
}

// comments
function linesAt({ dataset: d }) {
  const owner = app.view.split("/")[1];
  if (d.act === "race-diff") return [d.k, `/api/races/${raceNow().id}/diff/${d.lane}/${d.n}`];
  if (d.act === "pr-diff") return [`pr/${app.pr.agent}/${d.file}`, `/api/agents/${app.pr.agent}/pr/${app.pr.id}/${d.n}`];
  if (d.act === "pr-old") return [`${d.kind}/${app.pr.agent}/${d.n}`, `/api/agents/${app.pr.agent}/pr/${app.pr.id}/${d.kind}/${d.n}`];
  if (d.act === "branch-diff") return [`branch/${owner}/${d.file}`, `/api/agents/${owner}/branch/${app.branch.id}/${d.n}`];
  return [`${d.id}/${d.n}`, `/api/agents/${owner}/changes/${d.id}/${d.n}`];
}

const lineUp = (root, c) => {
  const [kind, ...rest] = c.key.split("/");
  return kind === "change" ? $(`[data-act="diff"][data-id="${rest[0]}"][data-n="${rest[1]}"]`, root) : $(`[data-file="${CSS.escape(rest.join("/"))}"]`, root);
};

async function showLine(root, c) {
  const el = lineUp(root, c);
  if (!el) return toast("That change is gone.");
  if (el.getAttribute("aria-expanded") !== "true") await flip(el);
  const box = el.nextElementSibling;
  box.show ? box.show(c.id, c.at) : box.scrollIntoView({ block: "center" });
}

lines.setup({
  api,
  toast,
  short,
  editor,
  open: (id, path, line) => api("POST", `/api/agents/${id}/open`, { path, line }),
  name: (id) => agentById(id)?.name || here("races").flatMap((r) => r.lanes).find((l) => l.id === id)?.name || "The agent",
  sent: (el) => sheet.contains(el) && closeSheet(),
  go: async (el, c) => {
    const near = el.closest(".lane, .sheet");
    if (near) return showLine(near, { ...c, key: c.was || c.key });
    if (lineUp(main, c)) return showLine(main, c);
    app.goto = c;
    const [, at] = (agentById(el.agent)?.repos && c.key.match(/^branch\/([\w.-]{2,}):/)) || [];
    location.hash = `#/agent/${el.agent}/${c.key.startsWith("change/") ? "changes" : `branch${at ? `/${at}` : ""}`}`;
  },
});

async function arrive() {
  const c = app.goto;
  app.goto = null;
  if (c) await showLine(main, c);
}
