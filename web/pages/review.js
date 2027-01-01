import { odd, sign } from "../asks.js";
import * as lines from "../lines.js";
import { app, api, agentById, reposOf, editor } from "../state.js";
import { aria, esc, many, $ } from "../text.js";
import { toast, main, say } from "../draw.js";
import { up } from "../places.js";
import { gitButtons } from "../sheets/pr.js";
import { closeMenu, openMenu, near } from "../input/menu.js";
import { arrive, flip, getLines, linesAt, showAll, spotOf } from "./changes.js";
import { peekFile } from "./agent.js";

const LONG = 1000;
const ROW = 18;
const TALL = 640;
const kinds = [["branch", "Whole Branch"], ["last", "Last Job"]];
let kind = "branch";

const owner = () => app.view.split("/")[1];
const branchAt = () => app.view.split("/")[3] || "";
export const reviewing = () => /^agent\/\w+\/branch(\/|$)/.test(app.view || "") && owner();
const heads = () => [...main.querySelectorAll("#branch .cf[data-file]")];
const headOf = (file) => main.querySelector(`#branch .cf[data-file="${CSS.escape(file)}"]`);

// page
export function branchPage(id) {
  const a = agentById(id);
  const at = branchAt();
  const { git } = reposOf(a).find((r) => !at || r.name === at) || {};
  if (!git) return `<div class="page"><div class="empty"><h2>That branch is gone</h2></div></div>`;
  if (app.branch?.agent !== id) kind = "branch";
  return `<div class="page">
    <div class="head"><div>${up(`agent/${a.id}`, a.name)}<h1>${esc(a.name)} Branch</h1><div class="sub" id="branch-line">Everything on <span class="mono">${esc(git.branch)}</span> that isn't on <span class="mono">${esc(git.base)}</span>${at ? ` in ${at}` : ""}</div></div>
    <div class="tools"><span class="git-do" id="branch-do" data-repo="${at}"></span></div></div>
    <div class="rv-bar"><div class="seg" id="rv-kind" role="group" aria-label="Changes">${kindHtml()}</div><span class="muted" id="rv-count"></span><button type="button" class="btn small" data-act="find-file">Find File</button>${lines.viewHtml()}</div>
    <mun-notes class="notes full" data-agent="${a.id}" data-tip></mun-notes>
    <div class="muted" id="rv-undid"></div>
    <div class="changes full" id="branch"><div class="muted">Loading…</div></div>
    <div id="rv-mine"></div>
    <mun-notes class="notes-bar" data-agent="${a.id}" data-bar></mun-notes>
  </div>`;
}

const kindHtml = () => kinds.map(([k, text]) => `<button type="button" data-act="rv-kind" data-k="${k}" class="${kind === k ? "on" : ""}" aria-pressed="${kind === k}">${text}</button>`).join("");

// files
const nums = (f) => `<span class="muted nums">${f.plus ? `<span class="plus">+${f.plus}</span>` : ""}${f.minus ? ` <span class="minus">−${f.minus}</span>` : ""}</span>`;

function headHtml(f, n, file, open) {
  const can = editor() && near() && f.how !== "gone";
  return `<div class="cf-row rv-top"><button class="cf ${f.how}" data-act="branch-diff" data-n="${n}" data-file="${esc(file)}" aria-expanded="${open}">${sign(f.how)}<span class="mono">${odd(file)}</span>${nums(f)}</button><span class="rv-side">${f.you ? `<span class="tag">You edited this${f.you === "part" ? " too" : ""}</span>` : ""}${can ? `<button type="button" class="link rv-open" data-act="rv-edit" ${aria(`Open in ${editor()}, ${file}`)}>Open in ${esc(editor())}</button>` : ""}<button type="button" class="link rv-menu" data-act="rv-menu" aria-haspopup="menu" ${aria(`More for ${file}`)}>⋯</button><label class="rv-seen"><input type="checkbox" data-seen ${f.viewed ? "checked" : ""} ${aria(`Viewed ${file}`)}>Viewed</label></span></div>`;
}

const waitHtml = (f) => `<div class="diff rv-wait" style="height:${Math.min(TALL, ((f.plus || 0) + (f.minus || 0) + 8) * ROW)}px"></div>`;

const eye = new IntersectionObserver((all) => {
  for (const { target, isIntersecting } of all) if (isIntersecting) {
    eye.unobserve(target);
    openDiff(spotOf($(".cf", target.parentElement))?.firstElementChild).catch((e) => toast(e.message));
  }
}, { root: main, rootMargin: "900px 0px" });

export async function openDiff(el) {
  const box = el && spotOf(el).nextElementSibling;
  if (!box?.matches(".rv-wait")) return;
  const [k, url] = linesAt(el);
  box.dataset.going ||= "1";
  const html = await getLines(k, url);
  if (!box.isConnected) return;
  app.diffs.set(k, html);
  box.outerHTML = html;
}

function sectionOf(f, n, file, open) {
  const el = document.createElement("section");
  el.className = "rv";
  el.dataset.k = file;
  el.dataset.mark = f.mark;
  el.innerHTML = headHtml(f, n, file, open) + (open ? waitHtml(f) : "");
  return el;
}

const startsOpen = (f) => !f.viewed && !f.made && (f.plus || 0) + (f.minus || 0) < LONG;

async function filesIn(box, id, p, at) {
  if (!box.querySelector(".rv")) box.innerHTML = "";
  const old = new Map([...box.querySelectorAll(".rv")].map((el) => [el.dataset.k, el]));
  const next = await Promise.all(p.files.map(async (f, n) => {
    const file = at ? `${at}:${f.path}` : f.path;
    const k = `branch/${id}/${file}`;
    const was = old.get(file);
    if (was?.dataset.mark === f.mark) {
      $(".cf", was).dataset.n = n;
      lines.renew(k, [p.id, n]);
      return was;
    }
    const open = was ? $(".cf", was).getAttribute("aria-expanded") === "true" : startsOpen(f);
    const el = sectionOf(f, n, file, open);
    if (was?.querySelector("mun-lines") && open) {
      const html = await getLines(k, `/api/agents/${id}/branch/${p.id}/${n}`).catch(() => "");
      if (html) $(".rv-wait", el).outerHTML = html;
    } else if (!was || !open) app.diffs.delete(k);
    return el;
  }));
  if (!box.isConnected || app.branch !== p) return false;
  const keep = new Set(next);
  for (const el of [...box.children]) if (!keep.has(el)) el.remove();
  next.forEach((el, i) => box.children[i] !== el && box.insertBefore(el, box.children[i] || null));
  box.classList.toggle("many", next.length > 30);
  for (const el of box.querySelectorAll(".rv > .rv-wait:not([data-going])")) eye.observe(el);
  if (!next.length) box.innerHTML = `<div class="muted">${kind === "last" ? "The last job changed no files." : `Nothing new since ${esc(p.base)}.`}</div>`;
  return true;
}

function count() {
  const el = document.getElementById("rv-count");
  const all = [...main.querySelectorAll("#branch [data-seen]")];
  el.textContent = all.length ? `${all.filter((x) => x.checked).length} of ${many(all.length, "file")} viewed` : "";
}

function mineIn(box, id, p, at) {
  const { name } = agentById(id);
  const was = new Set([...box.querySelectorAll('.cf[aria-expanded="true"]')].map((el) => el.dataset.k));
  box.innerHTML = p.mine.length ? `<h2>Your edits</h2><div class="muted">These aren't on <span class="mono">${esc(p.branch)}</span> yet, and ${esc(name)} didn't make them in a step.</div><div class="changes full">${p.mine.map((f, i) => `<section class="rv"><div class="cf-row rv-top"><button class="cf ${f.how}" data-act="mine-diff" data-n="${p.files.length + i}" data-k="${esc(f.path)}" aria-expanded="false">${sign(f.how)}<span class="mono">${odd(at ? `${at}:${f.path}` : f.path)}</span></button></div></section>`).join("")}${p.more ? `<div class="muted">and ${p.more} more</div>` : ""}</div>` : p.loose ? `<div class="muted">${many(p.loose, "changed file")} in the folder ${p.loose === 1 ? "isn't" : "aren't"} committed yet, so ${p.loose === 1 ? "it isn't" : "they aren't"} here.</div>` : "";
  for (const el of box.querySelectorAll(".cf")) if (was.has(el.dataset.k)) flip(el).catch(() => {});
}

const undidHtml = (p) => p.undid.map((u) => `<div class="rv-undid">You undid ${u.whole ? "" : "part of "}<span class="mono">${odd(u.path)}</span>. <button type="button" class="link" data-act="put-back" data-id="${u.id}" ${aria(`Put Back ${u.path}`)}>Put Back</button></div>`).join("");

export async function loadBranch(id) {
  const box = document.getElementById("branch");
  const at = branchAt();
  const mine = kind;
  const p = await api("GET", `/api/agents/${id}/${mine}${at ? `/${at}` : ""}`);
  if (!box.isConnected || mine !== kind) return;
  p.agent = id;
  app.branch = p;
  if (!(await filesIn(box, id, p, at))) return;
  document.getElementById("branch-line").innerHTML = mine === "last" ? (p.job ? `What changed since you said “${esc(p.job)}”` : "No job yet") : `Everything on <span class="mono">${esc(p.branch)}</span> that isn't on <span class="mono">${esc(p.base)}</span>${at ? ` in ${at}` : ""}`;
  document.getElementById("rv-undid").innerHTML = undidHtml(p);
  mineIn(document.getElementById("rv-mine"), id, p, at);
  count();
  await arrive();
  const g = await api("GET", `/api/agents/${id}/git${at ? `/${at}` : ""}`);
  if (!box.isConnected) return;
  app.git = { ...app.git, [at]: g };
  document.getElementById("branch-do").innerHTML = g.ahead ? gitButtons(g, "btn") : "";
}

const reload = () => loadBranch(owner());

// viewed
async function viewed(box) {
  const el = $(".cf", box.closest(".rv"));
  const n = Number(el.dataset.n);
  count();
  if (box.checked === (el.getAttribute("aria-expanded") === "true")) await flip(el);
  await api("POST", `/api/agents/${owner()}/branch/${app.branch.id}/${n}/viewed`, { on: box.checked });
  app.branch.files[n].viewed = box.checked;
}

export async function partDone(el, part, on) {
  const id = owner();
  const [look, n] = el.v.n;
  const url = `/api/agents/${id}/branch/${look}/${n}`;
  if (on === "") {
    await api("POST", `${url}/undo`, { part });
    say("Undone");
    return reload();
  }
  const out = await api("POST", `${url}/viewed`, { part, on });
  el.accepted(part, on);
  const box = $("[data-seen]", el.closest(".rv"));
  if (box.checked === out.viewed) return;
  box.checked = out.viewed;
  count();
  if (!out.viewed) return;
  const mine = el.closest(".rv");
  await flip($(".cf", mine));
  const next = heads().find((h) => h.getAttribute("aria-expanded") === "true" && mine.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING);
  (next || $(".cf", mine)).focus({ preventScroll: true });
  (next || mine).scrollIntoView({ block: "nearest" });
}

// menu
async function fileDo(el, what) {
  const { file, n } = el.dataset;
  const id = owner();
  if (what === "edit") return api("POST", `/api/agents/${id}/open`, { path: file, line: spotOf(el).nextElementSibling?.v?.path ? spotOf(el).nextElementSibling.lineNow() : undefined });
  if (what === "copy") return navigator.clipboard.writeText(file.replace(/^[\w.-]{2,}:/, "")).then(() => toast("Copied the path"));
  if (what === "all") {
    const [k] = linesAt(el);
    if (el.getAttribute("aria-expanded") === "true") await flip(el);
    showAll(k);
    return flip(el);
  }
  await api("POST", `/api/agents/${id}/branch/${app.branch.id}/${n}/undo`, {});
  return reload();
}

function fileMenu(el, x, y) {
  const f = app.branch.files[el.dataset.n];
  const edit = editor() && near() && f.how !== "gone";
  openMenu(`${edit ? `<button data-do="edit">Open in ${esc(editor())}</button>` : ""}${f.binary ? "" : `<button data-do="all">Show Whole File</button>`}<button data-do="copy">Copy Path</button><hr><button class="red" data-do="undo">Undo This File</button>`, x, y, (b) => {
    closeMenu();
    fileDo(el, b.dataset.do).catch((e) => toast(e.message));
  });
}

// find
export async function goFile(id, file) {
  const el = reviewing() === id && headOf(file);
  if (!el) return peekFile(id, file);
  if (el.getAttribute("aria-expanded") !== "true") await flip(el);
  el.closest(".rv").scrollIntoView({ block: "start" });
  el.focus({ preventScroll: true });
}

export const changedHere = () => (reviewing() ? heads().map((el) => el.dataset.file) : []);

// acts
export async function reviewAct(act, el) {
  if (act === "diff-view") {
    lines.setSplit(!!el.dataset.v);
    for (const b of el.parentElement.children) b.classList.toggle("on", b === el), b.setAttribute("aria-pressed", b === el);
    return;
  }
  if (act === "rv-kind") {
    if (kind === el.dataset.k) return;
    kind = el.dataset.k;
    for (const b of el.parentElement.children) b.classList.toggle("on", b === el), b.setAttribute("aria-pressed", b === el);
    document.getElementById("branch").innerHTML = `<div class="muted">Loading…</div>`;
    return reload();
  }
  if (act === "put-back") {
    el.disabled = true;
    await api("POST", `/api/agents/${owner()}/undo`, { change: el.dataset.id }).finally(() => (el.disabled = false));
    return reload();
  }
  const head = $(".cf", el.closest(".rv"));
  if (act === "rv-edit") return fileDo(head, "edit");
  const at = el.getBoundingClientRect();
  fileMenu(head, at.right - 170, at.bottom + 4);
}

document.addEventListener("change", (ev) => {
  if (ev.target.matches("[data-seen]")) viewed(ev.target).catch((e) => toast(e.message));
});

document.addEventListener("contextmenu", (ev) => {
  const el = ev.target.closest?.("#branch .rv-top");
  if (!el) return;
  ev.preventDefault();
  fileMenu($(".cf", el), ev.clientX, ev.clientY);
});

addEventListener("focus", () => reviewing() && document.getElementById("rv-mine") && reload().catch(() => {}));
