import { bare, asking, closeAsk, openAsk } from "./ask.js";
import { unhide, askLine, guideNotes } from "./asks.js";
import { app, api } from "./state.js";
import { $, esc, md, ruleText } from "./text.js";
import { sheet, toast, say, palKey, nextKey } from "./draw.js";
import { keep, inText, handBack } from "./focus.js";

let ids = 0;

export function label(root) {
  for (const l of root.querySelectorAll("label")) {
    const next = l.nextElementSibling;
    const el = l.control || (next?.matches("input, select, textarea") ? next : next?.matches(".money, .pick") ? $("input", next) : null);
    l.id = `l${++ids}`;
    if (!el) {
      if (next?.matches(".seg, .checks")) next.setAttribute("role", "group"), next.setAttribute("aria-labelledby", l.id);
      continue;
    }
    el.id ||= `f${ids}`;
    if (!l.contains(el)) l.htmlFor = el.id;
    let hint = l.contains(el) ? next : (next.contains(el) ? next : el).nextElementSibling;
    if (hint?.localName === "datalist") hint = hint.nextElementSibling;
    if (!hint?.matches(".hint, .small")) continue;
    hint.id ||= `h${ids}`;
    el.setAttribute("aria-describedby", hint.id);
  }
}

export function openSheet(html, { name, plain } = {}) {
  bare(plain);
  const on = document.activeElement;
  if (on !== document.body && !sheet.contains(on)) keep(on);
  sheet.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" tabindex="-1">${html}</div>`;
  sheet.hidden = false;
  const box = $(".sheet", sheet);
  const h = $("h2", box);
  if (h) h.id = "sheet-name";
  box.setAttribute(h ? "aria-labelledby" : "aria-label", h ? "sheet-name" : name);
  label(box);
  const first = box.querySelector(".err") && $(".seg .on, input:not([type=hidden]), textarea, select", box);
  if (first) first.focus();
  else if (!inText()) box.focus();
}

export function closeSheet() {
  sheet.hidden = true;
  sheet.innerHTML = "";
  bare(false);
  showRequest();
  if (!asking()) handBack();
}

export function showErr(text, form) {
  const e = (form && $(".err", form)) || $(".err", sheet);
  if (!e) return toast(text);
  e.textContent = text;
  e.hidden = false;
  (e.nextElementSibling || e).scrollIntoView({ block: "nearest" });
}

export async function copy(el) {
  const was = el.textContent;
  await el.ownerDocument.defaultView.navigator.clipboard.writeText(el.dataset.text ?? el.nextElementSibling.textContent);
  el.textContent = "Copied";
  say("Copied");
  setTimeout(() => (el.textContent = was), 1200);
}

// asks
const whyField = (label) => `<label for="ask-why">${label}</label><input id="ask-why" maxlength="500" autocomplete="off" placeholder="Optional">`;

export function showRequest() {
  const was = asking();
  if (was === "sure") return;
  if (was && !app.requests.some((r) => r.id === was)) closeAsk();
  const r = app.requests[0] && unhide(app.requests[0]);
  if (asking()) return;
  if (!r || !sheet.hidden) return was && handBack();
  const on = document.activeElement;
  if (on !== document.body) keep(on);
  if (inText()) say(`${r.agent} ${askLine(r)}. Press Tab to answer.`, true);
  if (r.kind === "plan") {
    openAsk(r.id, `<h2 id="ask-title">${esc(r.agent)} has a plan</h2><p>It waits until you say go ahead.</p><div class="plan md">${md(r.detail)}</div>
    ${whyField("If not yet, say what to change")}
    <div class="actions" data-req="${r.id}"><button class="btn" data-act="answer" data-c="deny">Not Yet</button><button class="btn blue" data-act="answer" data-c="once">Go Ahead</button></div>`, { click: pickAsk, keydown: askKey }, !inText());
    return;
  }
  if (r.guide) {
    const { skill, own } = r.guide;
    const from = own ? "The file is in your own folder, but an agent with full access could have changed it." : "The file is part of the project, and anyone who can change the project can write in it.";
    const top = skill === "about" ? "Agents get these names and descriptions to know what they can use. mun shows you a skill's whole text before the first agent uses it." : `${from} Read it first.`;
    const end = skill === "about" ? "If you don't, you can still type / and a name to use one yourself." : skill ? `If you allow it, ${own ? "every agent" : "every agent in this project"} can use it. It can't give them access or skip an ask. mun asks again when the file changes.` : "If you allow it, every agent in this project gets this text and works by it. It can't give them access or skip an ask. mun asks again when the file changes.";
    const text = r.guide.lines ? r.guide.lines.map((l) => `<div class="${{ "+": "add", "-": "del" }[l.t] || ""}">${esc(l.text) || "&nbsp;"}</div>`).join("") : esc(r.detail);
    openAsk(r.id, `<h2 id="ask-title">${esc(r.agent)} ${esc(askLine(r))}</h2><p>${top}</p>
    <dl>${own ? "" : `<dt>Project</dt><dd class="mono">${esc(r.guide.at)}</dd>`}${["text", "file"].includes(skill) ? `<dt>File</dt><dd class="mono">${esc(r.target)}</dd>` : ""}</dl>
    ${guideNotes(r).map((l) => `<div class="warn">${esc(l)}</div>`).join("")}
    <div class="guide mono" tabindex="0" role="region" aria-label="${esc(r.target)}">${text}</div>
    <div class="muted">${end}</div>
    <div class="actions" data-req="${r.id}"><button class="btn" data-act="answer" data-c="off">${own ? "Turn Off" : "Turn Off Here"}</button><button class="btn" data-act="answer" data-c="deny">Don't Use</button><button class="btn blue" data-act="answer" data-c="once">Allow</button></div>`, { click: pickAsk, keydown: askKey }, !inText());
    return;
  }
  const what = { web: "Website", command: "Command", path: "Path", open: "Sites", helper: "Covers", mcp: "Tool", text: "Tool" }[r.kind] || "What";
  openAsk(r.id, `<h2 id="ask-title">${esc(r.agent)} ${esc(askLine(r))}</h2><p>${r.test ? `Your test runs the code ${esc(r.agent)} just wrote.` : "It's paused until you answer."}</p>
  <dl><dt>${what}</dt><dd class="mono">${esc(r.target)}</dd>${r.kind === "web" && r.detail ? `<dt>URL</dt><dd class="mono">${esc(r.detail)}</dd>` : ""}${["mcp", "text"].includes(r.kind) ? `<dt>Input</dt><dd class="mono">${esc(r.detail)}</dd>` : ""}${r.kind === "open" ? `<dt>Links</dt><dd class="mono">${r.detail.split("\n").map(esc).join("<br>")}</dd>` : ""}${r.test || r.act === "setup" ? "" : `<dt>Reason</dt><dd>${esc(r.reason || "No reason given")}</dd>`}${r.rule ? `<dt>Your rule</dt><dd>Ask first: ${ruleText(r.rule)}</dd>` : ""}<dt>Agent</dt><dd>${esc(r.agent)}${r.race ? ", in the race" : ""}</dd></dl>
  ${r.kind === "command" ? `<div class="warn">${r.act && r.act !== "setup" ? "Its box is still setting up, so this runs on this computer, not in the box. " : ""}Commands run with your user's access, so they can reach outside the folder.</div>` : ""}
  ${r.again ? `<div class="warn">You always allow this, but what it runs in package.json changed since then, so mun asks again.</div>` : ""}
  ${r.test && r.detail ? `<div class="warn">${esc(r.detail)}</div>` : ""}
  ${r.test ? `<div class="muted">${r.race ? "" : "mun asks before each try. "}Allow Always also lets ${esc(r.agent)} run this command itself without asking.</div>` : ""}
  ${r.kind === "helper" ? `<div class="muted">The helper uses the same API key and model, so it spends from the same account. Allow Always lets ${esc(r.agent)} make more without asking.</div>` : ""}
  ${r.kind === "text" ? `<div class="warn">Local models can copy a tool call from a page or file they read. Check that you expected this one.</div>` : ""}
  ${r.git ? `<div class="warn">Git can run code from these files the next time you use it in this folder.</div>` : ""}
  ${r.kind === "path" && !r.rule ? `<div class="muted">Allow always covers this path and everything inside it, for ${esc(r.agent)} only.</div>` : ""}
  ${r.test ? "" : whyField("If you deny, say why")}
  <div class="actions" data-req="${r.id}"><button class="btn" data-act="answer" data-c="deny">Deny</button>${r.rule || r.act === "setup" ? "" : `<button class="btn" data-act="answer" data-c="always">Allow Always</button>`}<button class="btn blue" data-act="answer" data-c="once">${r.act === "setup" ? "Allow" : "Allow Once"}</button></div>`, { click: pickAsk, keydown: askKey }, !inText());
}

function askKey(ev) {
  if (palKey(ev) || nextKey(ev) || ev.key !== "Enter" || ev.isComposing || ev.repeat || ev.target.id !== "ask-why") return;
  if (ev.target.value.trim()) ev.target.ownerDocument.querySelector('[data-c="deny"]').click();
}

async function pickAsk(ev) {
  const el = ev.target.closest("[data-act]");
  if (el?.dataset.act === "copy") return copy(el);
  if (el?.dataset.act !== "answer") return;
  await api("POST", `/api/requests/${el.parentElement.dataset.req}`, { choice: el.dataset.c, why: el.ownerDocument.getElementById("ask-why")?.value }).catch((err) => toast(err.message));
}
