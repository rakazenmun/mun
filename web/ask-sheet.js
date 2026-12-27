import { askDoc, closeAsk, openAsk, rest } from "./ask.js";
import { askLine, unhide, wallNotes } from "./asks.js";
import { app, api } from "./state.js";
import { bytes, esc, ruleText } from "./text.js";
import { nextKey, palKey, say, toast } from "./draw.js";

const names = { web: "Website", server: "Server", command: "Command", path: "Path", open: "Sites", helper: "Covers", mcp: "Tool", text: "Tool", names: "Program" };
const mono = (text) => `<dd class="mono">${esc(text)}</dd>`;

export const whyField = (label) => `<label for="ask-why">${label}</label><input id="ask-why" maxlength="500" autocomplete="off" placeholder="Optional">`;

function warnings(r, many) {
  return wallNotes(r).map((t) => `<div class="${r.walled && !r.again ? "muted" : "warn"}">${esc(t)}</div>`).join("") + [
    r.test && r.detail && esc(r.detail),
    r.kind === "text" && "Local models can copy a tool call from a page or file they read. Check that you expected this one.",
    r.missing && `There's no ${r.act === "list" ? "folder" : "file"} at this path, so allowing it won't help. Deny it and say where it is.`,
    r.over !== undefined && `There's already a file here, ${bytes(r.over)}. This replaces everything in it.`,
    r.git && "Git can run code from these files the next time you use it in this folder.",
  ].filter(Boolean).map((t) => `<div class="warn">${t}</div>`).join("") + [
    r.test && !many && !r.race && "mun asks before each try.",
    r.like && !many && `<label class="check"><input type="checkbox" id="ask-wide" checked><span>Allow Always covers every <span class="mono">${esc(r.like)}</span> in ${r.where ? `${esc(r.where)}, for all agents` : "its folder"}</span></label>`,
    r.test && !r.like && !many && `Allow Always also lets ${esc(r.agent)} run this command itself without asking.`,
    r.kind === "helper" && `The helper uses the same API key and model, so it spends from the same account.${many ? "" : ` Allow Always lets ${esc(r.agent)} make more without asking.`}`,
    r.kind === "path" && !r.rule && !r.missing && !many && `Allow Always covers ${{ list: "looking through this folder, not opening its files", read: "reading this file", delete: "this path and everything inside it" }[r.act] || "changing this file"}, for ${esc(r.agent)} only.`,
    r.kind === "server" && !many && `Allow Always keeps it for ${esc(r.server)}, whichever agent uses it. You can change it in Settings.`,
    r.kind === "names" && !many && "Allow Always covers every command in this repo. You can take it back in Settings.",
    r.kind === "web" && r.command && !r.rule && !many && `Allow Always lets ${esc(r.agent)} go there with any command.`,
    r.kind === "command" && !r.rule && !r.like && !r.test && r.act !== "setup" && !many && `Allow Always covers this exact command, for ${esc(r.agent)} only.`,
    r.kind === "command" && r.walled && !many && !r.rule && !app.settings.wallFree && app.wall.system !== "win32" && "Don't want these asks? You can turn them off under Walls in Settings.",
  ].filter(Boolean).map((t) => `<div class="muted">${t}</div>`).join("");
}

export function factsHtml(r, change, many) {
  const link = change ? ` <button class="link" data-act="ask-change">Change</button>` : "";
  return `<dl><dt>${r.kind === "server" && r.target !== r.server ? (r.act === "reach" ? "Website" : "Path") : names[r.kind] || "What"}</dt><dd class="mono">${esc(r.target)}${link}</dd>${r.kind === "web" && r.detail && r.detail !== `https://${r.target}` ? `<dt>URL</dt>${mono(r.detail)}` : ""}${["mcp", "text"].includes(r.kind) ? `<dt>Input</dt>${mono(r.detail)}` : ""}${r.kind === "open" ? `<dt>Links</dt><dd class="mono">${r.detail.split("\n").map(esc).join("<br>")}</dd>` : ""}${r.test || r.act === "setup" || r.kind === "server" ? "" : `<dt>Reason</dt><dd>${esc(r.reason || "No reason given")}</dd>`}${r.rule ? `<dt>Your rule</dt><dd>Ask first: ${ruleText(r.rule)}</dd>` : ""}${r.command ? `<dt>Command</dt>${mono(r.command)}` : ""}${many ? "" : `<dt>Agent</dt><dd>${esc(r.agent)}${r.race && !r.fix ? ", in the race" : ""}</dd>`}</dl>
  ${warnings(r, many)}`;
}

export function editAsk(el) {
  const spot = el.parentElement;
  const doc = el.ownerDocument;
  el.remove();
  const box = doc.createElement("textarea");
  box.id = "ask-edit";
  box.className = "mono";
  box.spellcheck = false;
  box.defaultValue = spot.textContent.replace(/ $/, "");
  box.rows = Math.min(12, Math.max(2, box.defaultValue.split("\n").length));
  box.setAttribute("aria-label", "Command");
  const note = doc.createElement("div");
  note.className = "muted";
  note.textContent = "Your version runs instead. Allow Always counts for your version only.";
  spot.replaceChildren(box, note);
  box.focus();
}

// several
let back;
let moved = 0;

const rows = () => [...askDoc().querySelectorAll(".ask-one")];
const picked = () => rows().filter((el) => el.querySelector("input").checked);
const rowHtml = (r) => `<div class="ask-one" data-id="${r.id}"><label class="check"><input type="checkbox"><span><b>${esc(r.agent)}</b>${r.fix ? " (merge)" : r.race ? " (race)" : ""} ${esc(askLine(r))}</span></label>${factsHtml(r, false, true)}</div>`;

function count() {
  const doc = askDoc();
  const n = picked().length;
  doc.querySelector("h2").textContent = `${rows().length} ask${rows().length === 1 ? " is" : "s are"} waiting`;
  for (const [c, text] of [["deny", n ? `Deny ${n}` : "Deny"], ["once", n ? `Allow ${n} Once` : "Allow Once"]]) {
    const b = doc.querySelector(`[data-c="${c}"]`);
    b.disabled = !n;
    b.textContent = text;
  }
  doc.querySelector('[data-act="ask-pick"]').textContent = n && n === rows().length ? "Pick None" : "Pick All";
}

const topOf = (el) => el.getBoundingClientRect().top;

function look() {
  const list = askDoc().querySelector(".ask-list");
  const end = Math.min(innerHeight, ...[list, list.closest(".sheet")].map((el) => el.getBoundingClientRect().bottom));
  for (const el of rows()) if (el.getBoundingClientRect().bottom <= end + 12) el.dataset.read = "1";
}

// an ask answered somewhere else must not pull another one under the finger
function hold(stay, change) {
  const list = askDoc().querySelector(".ask-list");
  const sheet = list.closest(".sheet");
  const box = list.scrollHeight > list.clientHeight ? list : sheet;
  const edge = topOf(box);
  const still = rows().find((el) => stay.has(el.dataset.id) && el.getBoundingClientRect().bottom > edge) || sheet.querySelector(".actions");
  const at = topOf(still);
  change(list);
  box.scrollTop += topOf(still) - at;
}

export function openAll(list, done) {
  back = done;
  openAsk("all", `<h2 id="ask-title">Asks are waiting</h2><p>Pick the ones to answer. The rest keep waiting.</p>
  <div class="ask-list" tabindex="0" role="region" aria-label="Asks">${list.map(unhide).map(rowHtml).join("")}</div>
  <div class="warn" role="alert" id="ask-unread" hidden>Scroll down and read all the ones you picked first.</div>
  ${whyField("If you deny, say why")}
  <div class="actions"><button class="btn" data-act="ask-back">One by One</button><button class="btn" data-act="ask-pick"></button><button class="btn" data-c="deny"></button><button class="btn blue" data-c="once"></button></div>`, { click: pick, change: count, keydown: (ev) => palKey(ev) || nextKey(ev) }, true);
  const doc = askDoc();
  doc.addEventListener("scroll", look, true);
  doc.querySelector(".ask-list").addEventListener("click", (ev) => ev.detail && Date.now() - moved < 500 && ev.preventDefault(), true);
  count();
}

export function syncAll(list) {
  const had = new Set(rows().map((el) => el.dataset.id));
  const now = new Set(list.map((r) => r.id));
  if (had.size === now.size && list.every((r) => had.has(r.id))) return true;
  if (!list.length) return false;
  hold(now, (box) => {
    for (const el of rows()) if (!now.has(el.dataset.id)) el.remove();
    for (const r of list) if (!had.has(r.id)) box.insertAdjacentHTML("beforeend", rowHtml(unhide(r)));
  });
  if (!askDoc().querySelector("[data-sent]") && [...had].some((id) => !now.has(id))) moved = Date.now();
  count();
  rest();
  return true;
}

async function pick(ev) {
  const el = ev.target.closest("button");
  if (!el) return;
  if (el.dataset.act === "ask-back") {
    closeAsk();
    return back();
  }
  if (el.dataset.act === "ask-pick") {
    const all = picked().length < rows().length;
    for (const r of rows()) r.querySelector("input").checked = all;
    return count();
  }
  look();
  const choice = el.dataset.c;
  const list = picked();
  const unread = choice === "once" && list.find((r) => !r.dataset.read);
  const doc = askDoc();
  doc.getElementById("ask-unread").hidden = !unread;
  if (unread) return unread.scrollIntoView({ block: "nearest" });
  const why = doc.getElementById("ask-why").value;
  const row = el.parentElement;
  row.dataset.sent = "1";
  row.inert = true;
  doc.querySelector(".err")?.remove();
  for (const { dataset } of list) {
    const err = await api("POST", `/api/requests/${dataset.id}`, { choice, why }, { wait: 20000 }).then(() => null, (e) => e);
    if (err && !/already ended/.test(err.message)) {
      say(err.message, true);
      row.insertAdjacentHTML("beforebegin", `<div class="err">${esc(err.message)}</div>`);
      break;
    }
    if (err) toast(err.message);
    app.requests = app.requests.filter((r) => r.id !== dataset.id);
  }
  back();
  delete row.dataset.sent;
}
