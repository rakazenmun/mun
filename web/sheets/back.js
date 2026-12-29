import { odd, sign } from "../asks.js";
import * as lines from "../lines.js";
import { app, api, agentById } from "../state.js";
import { $, aria, esc, many } from "../text.js";
import { openSheet, closeSheet } from "../sheet.js";
import { main } from "../draw.js";
import { fit, tray } from "../composer.js";

const FEW = 6;
const mono = (s) => `<span class="mono">${odd(s)}</span>`;
const some = (list, draw) => `${list.slice(0, FEW).map(draw).join(", ")}${list.length > FEW ? ` and ${list.length - FEW} more` : ""}`;

function row(f) {
  const turn = f.how === "gone" ? " gets deleted" : f.how === "add" ? " comes back" : "";
  const about = f.why ? esc(f.why) : f.by ? `By ${mono(f.by)}` : "";
  return `<div class="back-file ${f.how}"><label class="check"><input type="checkbox" value="${f.key}" ${f.on ? "checked" : ""}>${sign(f.how)}<span>${mono(f.show)}${turn ? `<span class="muted">${turn}</span>` : ""}</span></label><button type="button" class="link" data-act="back-lines" data-key="${f.key}" aria-expanded="false" ${aria(`Show ${f.show}`)}>Show</button>${about ? `<div class="hint ${f.why ? "" : "by"}"${f.why ? "" : ` title="${esc(f.by)}"`}>${about}</div>` : ""}</div>`;
}

function staysHtml(p) {
  const list = [
    ...p.stuck.map((s) => `${mono(s.show)}. ${esc(s.why)}`),
    ...p.dirs.map((d) => `The folder ${mono(d.show)}, because ${mono(d.has)} is still in it.`),
    ...p.stays.map((s) => `${esc(s.text)}${s.list.length ? `: ${some(s.list, mono)}` : ""}.`),
  ];
  return list.length ? `<h3>Stays as it is</h3><ul>${list.map((l) => `<li>${l}</li>`).join("")}</ul>` : "";
}

function holesHtml(p) {
  const by = Map.groupBy ? Map.groupBy(p.holes, (h) => h.why) : new Map([["", p.holes]]);
  const list = [...by].map(([why, hs]) => `${some(hs, (h) => mono(h.show))}${why ? ` (${esc(why)})` : ""}`);
  if (p.lost) list.push(`changes from before ${new Date(p.lost).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}, because mun only keeps the newest ones`);
  return list.length ? `<h3>No copies of these</h3><ul>${list.map((l) => `<li>${l}</li>`).join("")}</ul>` : "";
}

function html(p) {
  const off = p.files.filter((f) => !f.on);
  const on = p.files.filter((f) => f.on);
  const gone = p.messages ? ` ${many(p.messages, p.undo ? "newer message" : "message")} go${p.messages === 1 ? "es" : ""} away.` : "";
  const top = p.undo ? `The chat and files come back as they were before you went back.${gone} You can undo this too.` : `${esc(p.name)}'s chat and files go back to right before this message:</p><blockquote>${esc(p.label)}</blockquote><p>${gone.trim()} You can undo this.`;
  return `<h2>${p.undo ? "Undo Going Back" : "Go Back to Here"}</h2><p>${top}</p>
    <form data-form="back" class="back">
    ${p.moved ? `<div class="warn" role="alert">A file changed since you opened this. Look again, then press the button.</div>` : ""}
    ${p.running ? `<div class="warn">${esc(p.name)} is working. This stops it first.</div>` : ""}
    ${p.team ? `<div class="hint">Only ${esc(p.name)} goes back. The other agents keep their chats and their files.</div>` : ""}
    ${off.length ? `<h3>Not only ${esc(p.name)}'s work</h3><div class="hint">These stay as they are now. Tick one to take it back anyway.</div>${off.map(row).join("")}` : ""}
    ${staysHtml(p)}${holesHtml(p)}
    ${on.length ? `<h3>${many(on.length + p.more, "file")} go${on.length + p.more === 1 ? "es" : ""} back</h3><div class="hint">Untick one to keep it as it is now.${on.some((f) => f.by) ? " mun can't tell your own edits from a command's if you made them while it ran." : ""}</div>${on.map(row).join("")}${p.more ? `<div class="hint">And ${p.more} more.</div>` : ""}` : off.length ? "" : `<h3>No files to put back</h3>`}
    ${p.branch ? `<div class="hint">This adds a commit to the branch. The commits before it stay.</div>` : ""}
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">${p.undo ? "Undo" : "Go Back"}</button></div></form>`;
}

function paint(id, q, p) {
  app.back = { id, q };
  openSheet(html(p));
}

export async function backSheet(id, q) {
  paint(id, q, await api("POST", `/api/agents/${id}/back/look`, q));
}

function fill(out) {
  const box = $(".composer textarea", main);
  if (!box || box.value.trim() || app.tray.length || !(out.text || out.attached?.length)) return;
  box.value = out.text;
  app.tray.push(...out.attached.map((f) => ({ kind: "file", ...f })));
  $(".composer .tray", main).innerHTML = tray();
  box.dispatchEvent(new Event("input", { bubbles: true }));
  fit(box);
  box.focus();
}

export async function goBack(form) {
  const { id, q } = app.back;
  const ticks = [...form.querySelectorAll("input[type=checkbox]")];
  const out = await api("POST", `/api/agents/${id}/back`, { ...q, take: ticks.filter((t) => t.checked).map((t) => t.value), leave: ticks.filter((t) => !t.checked).map((t) => t.value) });
  if (out.again) return paint(id, q, out.again);
  closeSheet();
  if (app.live?.id === id) fill(out);
}

export async function undoBack(id, back) {
  const q = { undo: back };
  const p = await api("POST", `/api/agents/${id}/back/look`, q);
  if (p.running || p.messages || p.stuck.length || p.files.some((f) => !f.on)) return paint(id, q, p);
  const out = await api("POST", `/api/agents/${id}/back`, { ...q, take: p.files.map((f) => f.key), leave: [] });
  if (out.again) paint(id, q, out.again);
}

export async function backLines(el) {
  const row = el.closest(".back-file");
  const k = `back/${el.dataset.key}`;
  const open = el.getAttribute("aria-expanded") === "true";
  if (open) {
    $(".diff", row)?.remove();
    lines.drop(k);
  } else {
    const { id, q } = app.back;
    const out = await api("POST", `/api/agents/${id}/back/lines`, { ...q, key: el.dataset.key });
    if (!el.isConnected || $(".diff", row)) return;
    row.insertAdjacentHTML("beforeend", lines.linesHtml(k, { note: out.note, lines: out.lines, paint: out.paint }));
  }
  el.setAttribute("aria-expanded", !open);
  el.textContent = open ? "Show" : "Hide";
}
