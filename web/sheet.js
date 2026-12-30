import { bare, askDoc, asking, closeAsk, openAsk, toPage } from "./ask.js";
import { editAsk, factsHtml, openAll, syncAll, whyField } from "./ask-sheet.js";
import { unhide, askLine, canEdit, guideNotes } from "./asks.js";
import { app, api, agentById } from "./state.js";
import { $, esc, md } from "./text.js";
import { main, sheet, toast, say, palKey, nextKey, shortcut, rerender } from "./draw.js";
import { keep, inText, handBack } from "./focus.js";
import { small } from "./phone.js";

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
  e.scrollIntoView({ block: "nearest" });
}

export async function copy(el, text = el.dataset.text ?? el.nextElementSibling.textContent) {
  const was = el.textContent;
  await el.ownerDocument.defaultView.navigator.clipboard.writeText(text);
  el.textContent = "Copied";
  say("Copied");
  setTimeout(() => (el.textContent = was), 1200);
}

// asks
const waiting = () => app.requests.filter((r) => r.kind !== "plan" && !r.guide);

function countAll() {
  const el = askDoc().querySelector('[data-act="ask-all"]');
  if (!el) return;
  el.hidden = waiting().length < 2;
  el.textContent = `See all ${waiting().length} waiting`;
}

// put off with Esc, or from an agent you aren't looking at. a phone has no sidebar to show it in
const off = new Set();

function elsewhere(r) {
  const id = /^agent\/(\w+)/.exec(app.view || "")?.[1];
  return !small.matches && !!id && id !== r.agentId && !!agentById(id) && !!agentById(r.agentId);
}

export function showRequest(all) {
  if (all) off.clear();
  const was = asking();
  if (was === "sure") return;
  if (was === "all" ? !syncAll(waiting()) : was && !app.requests.some((r) => r.id === was)) closeAsk();
  if (asking() === "all") return;
  const next = all ? app.requests[0] : app.requests.find((x) => !off.has(x.id) && !elsewhere(x));
  const r = next && unhide(next);
  if (asking()) return countAll();
  if (!r || !sheet.hidden) return was && handBack();
  const on = document.activeElement;
  if (on !== document.body) keep(on);
  if (inText()) say(`${r.agent} ${askLine(r)}. Press Tab to answer.`, true);
  if (r.kind === "plan") {
    openAsk(r.id, `<h2 id="ask-title">${esc(r.agent)} has a plan</h2><p>It waits until you say go ahead.</p><div class="plan md">${md(r.detail)}</div>
    ${whyField("If not yet, say what to change")}
    <div class="actions" data-req="${r.id}"><button class="btn" data-act="answer" data-c="deny" data-key="${keys.deny}">Not Yet</button><button class="btn blue" data-act="answer" data-c="once" data-key="${keys.once}">Go Ahead</button></div>`, { click: pickAsk, keydown: askKey }, !inText());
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
    <div class="actions" data-req="${r.id}"><button class="btn" data-act="answer" data-c="off">${own ? "Turn Off" : "Turn Off Here"}</button><button class="btn" data-act="answer" data-c="deny" data-key="${keys.deny}">Don't Use</button><button class="btn blue" data-act="answer" data-c="once" data-key="${keys.once}">Allow</button></div>`, { click: pickAsk, keydown: askKey }, !inText());
    return;
  }
  openAsk(r.id, `<h2 id="ask-title">${esc(r.agent)} ${esc(askLine(r))}</h2><p>${r.test ? `Your test runs the code ${esc(r.agent)} just wrote.` : `<span id="ask-tab" data-typing="You're still typing. Press Tab to answer.">It's paused until you answer. Press Esc to do that later.</span>`} <button class="link" data-act="ask-all" hidden></button></p>
  ${factsHtml(r, canEdit(r))}
  ${r.test ? "" : whyField("If you deny, say why")}
  <div class="actions" data-req="${r.id}"><button class="btn" data-act="answer" data-c="deny" data-key="${keys.deny}">Deny</button>${r.rule || r.act === "setup" ? "" : `<button class="btn" data-act="answer" data-c="always" data-key="${keys.always}">Allow Always</button>`}<button class="btn blue" data-act="answer" data-c="once" data-key="${keys.once}">${r.act === "setup" ? "Allow" : "Allow Once"}</button></div>`, { click: pickAsk, keydown: askKey }, !inText());
  countAll();
}

const mac = /^Mac/.test(navigator.platform);
const keys = { once: mac ? "⌘⏎" : "Ctrl+⏎", always: mac ? "⌘⇧⏎" : "Ctrl+⇧+⏎", deny: mac ? "⌘⌫" : "Ctrl+⌫" };

function askKey(ev) {
  if (palKey(ev) || nextKey(ev)) return;
  if (shortcut(ev)) return ev.preventDefault();
  const doc = ev.target.ownerDocument;
  const field = ev.target.matches("input, textarea, select");
  if (ev.key === "Escape" && !field && !ev.repeat) {
    off.add(asking());
    closeAsk();
    showRequest();
    return asking() || handBack();
  }
  if ((mac ? ev.metaKey : ev.ctrlKey) && !ev.altKey && (ev.key === "Enter" || (ev.key === "Backspace" && !field))) {
    ev.preventDefault();
    const el = doc.querySelector(`.actions [data-c="${ev.key === "Backspace" ? "deny" : ev.shiftKey ? "always" : "once"}"]`);
    if (el && !ev.repeat && !el.parentElement.inert) el.click();
    return;
  }
  const box = $(".composer textarea", main);
  if (box && !field && !ev.target.matches("button, [tabindex='0']") && ev.key.length === 1 && ev.key !== " " && !ev.ctrlKey && !ev.metaKey && !ev.isComposing) {
    ev.preventDefault();
    return toPage(box, ev.key);
  }
  if (ev.key !== "Enter" || ev.isComposing || ev.repeat || ev.target.id !== "ask-why") return;
  if (ev.target.value.trim()) ev.target.ownerDocument.querySelector('[data-c="deny"]').click();
}

async function pickAsk(ev) {
  const el = ev.target.closest("[data-act]");
  const act = el?.dataset.act;
  if (act === "copy") return copy(el);
  if (act === "ask-change") return editAsk(el);
  if (act === "ask-all") {
    closeAsk();
    return openAll(waiting(), () => showRequest(true));
  }
  if (act !== "answer") return;
  const row = el.parentElement;
  const id = row.dataset.req;
  const doc = el.ownerDocument;
  const box = doc.getElementById("ask-edit");
  const command = box && box.value !== box.defaultValue ? box.value : undefined;
  row.dataset.sent = "1";
  row.inert = true;
  $(".err", doc)?.remove();
  const err = await api("POST", `/api/requests/${id}`, { choice: el.dataset.c, why: doc.getElementById("ask-why")?.value, command, wide: !!doc.getElementById("ask-wide")?.checked }, { wait: 20000 }).then(() => null, (e) => e);
  if (err && !/already ended/.test(err.message)) {
    delete row.dataset.sent;
    say(err.message, true);
    return row.insertAdjacentHTML("beforebegin", `<div class="err">${esc(err.message)}</div>`);
  }
  if (err) toast(err.message);
  app.requests = app.requests.filter((r) => r.id !== id);
  showRequest();
  rerender();
}
