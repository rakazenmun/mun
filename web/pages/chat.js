import * as lines from "../lines.js";
import { nextHtml, swapHtml } from "../free.js";
import { noMessages } from "../demo.js";
import { goalNote } from "../goal.js";
import { app, api, here, PAGE, agentById, raceNow } from "../state.js";
import { found, esc, doing, $, ago, tint, nick, bubble, filesOf, long } from "../text.js";
import { atEnd, newest, scrollEnd, main, render, toast } from "../draw.js";
import { clip } from "../composer.js";
import { mic } from "../voice.js";
import { svg } from "../places.js";
import { offerHtml } from "./rules.js";
import { point } from "./old.js";
import { raceOn } from "./race.js";
import { linkIn } from "../files.js";
import { failLine, nowLine, put, slow, slowLine, time } from "../now.js";

export function showChat() {
  const q = app.find;
  const list = here("chat").filter((m) => found([m.from, m.to, m.text, (m.files || []).map((f) => f.name)], q));
  document.getElementById("room").innerHTML = list.length ? chatRows(list) : q ? `<div class="empty"><h2>Nothing matches</h2></div>` : noMessages();
  linkIn(document.getElementById("room"));
}

export function chatPage() {
  const chat = here("chat");
  const head = here("agents").find((a) => a.lead);
  app.seen[app.project] = chat.length;
  return `<div class="page">
    <div class="head"><div><h1>Chat</h1><div class="sub">${head ? `The router picks who answers. When it isn't sure, ${esc(head.name)} does.` : "Every message between agents, and yours."}</div></div>
    <div class="tools"><input class="search" type="search" data-search="chat" placeholder="Search" aria-label="Search"><button class="btn" data-act="find">Search All</button><a class="btn" href="#/old">Old Chats</a></div></div>
    <div id="demo"></div>
    <div class="room" id="room">${chat.length ? chatRows(chat) : noMessages()}</div>
    <div class="going" id="going">${goingHtml()}</div>
    <div class="busy" id="busy" hidden></div>
    <div class="composer">${newest}<form data-form="post"><div class="fits" id="fits" hidden></div><div class="tray"></div><label class="to"><span>Everyone</span><svg viewBox="0 0 10 6"><path d="M1 1l4 4 4-4"/></svg><select name="to" aria-label="To">${toHtml()}</select></label>${clip}<textarea rows="1" placeholder="Message" aria-label="Message" aria-autocomplete="list" name="text"></textarea><span class="ways-in" ${here("agents").length > 1 ? "" : "hidden"}><button type="button" data-act="start-race" title="Agents do the same job, you keep the best">${svg("race")}Race</button><button type="button" data-act="start-debate" title="Two agents argue a question">${svg("debate")}Debate</button></span>${mic()}<button class="send" title="Send" aria-label="Send">↑</button></form></div>
  </div>`;
}

export const offersHere = () => (app.find ? [] : app.offers.filter((o) => here("agents").some((a) => a.id === o.agentId)));

function busyHtml() {
  const list = here("agents").filter((a) => !a.race);
  const at = (on) => list.filter((a) => doing(a) === on || (on === "working" && ["testing", "checking"].includes(doing(a))));
  const names = (on) => at(on).map((a) => `<a href="#/agent/${a.id}">${esc(a.name)}</a>`);
  const and = (all) => (all.length > 2 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all.join(" and "));
  const is = (all) => `${and(all)} ${all.length === 1 ? "is" : "are"}`;
  const [work, wait] = [names("working"), names("waiting")];
  if (wait.length) return `<span class="dot waiting"></span><span>${is(wait)} waiting for your OK.</span>${at("waiting").length === 1 && app.requests.some((r) => r.agentId === at("waiting")[0].id) ? `<button class="btn small blue" data-act="review" data-id="${at("waiting")[0].id}">Answer</button>` : ""}`;
  if (work.length) {
    const on = at("working");
    const rows = on.flatMap((a) => [nowLine(a), on.length === 1 && slow(a) && slowLine, failLine(a)].filter(Boolean).map((x) => `<br><span class="hint">${on.length > 1 ? `<b>${esc(a.name)}</b> ` : ""}${x}</span>`));
    return `<span class="dot working"></span><span>${is(work)} working. Click ${work.length === 1 ? "the name" : "a name"} to watch.${rows.join("")}${on.length > 1 && on.some(slow) ? `<br><span class="hint">${slowLine}</span>` : ""}</span>`;
  }
  const [next] = app.routing.values();
  if (next) return `<span class="dot working"></span><span>${next.gets ? `This goes out when ${esc(next.gets)} is downloaded.` : `Picking who answers${time(next.at)}`}${next.near && !next.gets ? `<br><span class="hint">${slowLine}</span>` : ""}</span>`;
  return "";
}

// races and debates
function goingHtml() {
  const row = (hash, what, text, line) => `<a class="row" href="#/${hash}"><span class="grow one"><b>${what}</b> ${esc(text)}</span><span class="muted">${line}</span><span class="chev" aria-hidden="true">›</span></a>`;
  const r = raceNow();
  const d = here("debates").at(-1);
  const rows = [];
  if (["open", "copying", "keeping"].includes(r?.status)) rows.push(row("race", "Race", r.job.split("\n")[0], r.status === "open" && !raceOn(r) ? "Pick the copy to keep" : `${r.lanes.filter((l) => l.state === "done").length} of ${r.lanes.length} done`));
  if (d?.status === "running") rows.push(row("debate", "Debate", d.question, `Round ${Math.floor(d.turn / 2) + 1} of ${d.rounds}`));
  return rows.length ? `<div class="list">${rows.join("")}</div>` : "";
}

export function paintGoing() {
  const box = document.getElementById("going");
  if (!box) return;
  const stick = atEnd();
  if (put(box, goingHtml())) scrollEnd(stick);
}

export function startFrom(what) {
  const box = $(".composer textarea", main);
  const text = box.value.trim();
  const busy = what === "race" ? ["open", "copying", "keeping"].includes(raceNow()?.status) : here("debates").at(-1)?.status === "running";
  if (text && !busy) {
    box.value = "";
    app[what === "race" ? "newRace" : "newDebate"] = true;
    app.start = text;
  }
  location.hash = `#/${what}`;
}

export function paintBusy() {
  const box = document.getElementById("busy");
  if (!box) return;
  const stick = atEnd();
  if (put(box, busyHtml())) scrollEnd(stick);
}

function chatRows(list) {
  const asks = new Set(list.filter((m) => m.all).map((m) => m.id));
  const rows = list.filter((m) => !asks.has(m.re));
  const from = Math.max(0, rows.length - app.rows);
  return `${from ? `<button class="btn small older" data-act="older">Show older messages</button>` : ""}${[...rows.slice(from).map((m) => [m.at, chatHtml(m, list)]), ...offersHere().filter((o) => !from || o.at > rows[from].at).map((o) => [o.at, offerHtml(o)])].sort((a, b) => a[0] - b[0]).map((x) => x[1]).join("")}`;
}

export function showOlder() {
  const below = main.scrollHeight - main.scrollTop;
  app.rows += PAGE;
  showChat();
  main.scrollTop = main.scrollHeight - below;
  ($(".older", main) || $(".search", main)).focus({ preventScroll: true });
}

export async function openMessage(hit) {
  if (hit.project !== app.project) {
    await api("PATCH", `/api/projects/${hit.project}`, { current: true });
    app.project = hit.project;
    app.routing.clear();
  }
  app.jump = hit.id;
  if (app.view === "chat") return render();
  location.hash = "#/chat";
}

export function jump(id) {
  const list = here("chat");
  const m = list.find((x) => x.id === id);
  if (!m) return toast("That message is gone.");
  const asks = new Set(list.filter((x) => x.all).map((x) => x.id));
  const rows = list.filter((x) => !asks.has(x.re));
  const of = asks.has(m.re) ? m.re : id;
  app.rows = Math.max(PAGE, rows.length - rows.findIndex((x) => x.id === of) + 20);
  if (long(m.text)) app.open.add(id);
  showChat();
  const spot = of === id ? `#room [data-m="${id}"]` : `#room [data-cmp="${of}"] [data-col="${CSS.escape(m.from)}"]`;
  point($(spot, main));
}

const idOf = (name) => here("agents").find((a) => a.name === name)?.id || "";
const copyButton = `<button class="link edit" data-act="copy-msg">Copy</button>`;

export function chatHtml(m, list = here("chat")) {
  if (m.from === "mun") return `<div data-m="${m.id}" class="msg sys ${m.passed ? "pass" : m.quiet ? "quiet" : ""}"><div class="who" role="heading" aria-level="2"><b>mun</b> · ${ago(m.at)} ${copyButton}</div><div class="bubble">${esc(m.text)}${(m.way || m.swap) && agentById(m.agentId)?.status !== "idle" ? `<div class="ways">${nextHtml(m.way, m.agentId)}${swapHtml(m.swap, m.agentId)}</div>` : ""}</div></div>`;
  const mine = m.from === "user";
  const edits = m.typed && !m.marks && !m.debate ? `<button class="link edit" data-act="edit-said" data-m="${m.id}">Edit</button>` : "";
  return `<div data-m="${m.id}" data-of="${idOf(mine ? m.to : m.from)}" class="msg ${mine ? "mine" : ""}"><div class="who" role="heading" aria-level="2"><b class="${tint(m.from)}">${esc(nick(m.from))}</b> to ${m.all ? "each agent" : esc(nick(m.to))} · ${ago(m.at)}${m.text && !m.marks ? ` ${copyButton}` : ""}${mine ? edits : ""}</div>${m.marks ? lines.marksHtml(m.marks) : m.text ? bubble(m.text, m.id) : ""}${filesOf(m.files)}${m.test ? goalNote(m.test.command) : ""}</div>${m.all ? cmpHtml(m, list) : ""}`;
}

export function cmpHtml(m, list = here("chat")) {
  const got = list.filter((x) => x.re === m.id);
  const cols = (m.ask || []).map((name) => {
    const a = here("agents").find((x) => x.name === name);
    const mine = got.filter((x) => x.from === name);
    const body = mine.length ? mine.map((x) => `${x.text ? bubble(x.text, x.id) : ""}${filesOf(x.files)}`).join("") : `<div class="muted">${a?.status === "working" ? "Working…" : "No answer yet"}</div>`;
    return `<section class="col" data-col="${esc(name)}" data-of="${a?.id || ""}"><div class="who" role="heading" aria-level="2"><b class="${tint(name)}">${esc(name)}</b>${a ? ` · ${esc(a.model)}` : ""}${mine.some((x) => x.text) ? ` ${copyButton}` : ""}</div>${body}</section>`;
  });
  return `<div class="cmp" data-cmp="${m.id}">${cols.join("")}</div>`;
}

const toHtml = () => `<option value="everyone">Everyone</option>${here("agents").length > 1 ? `<option value="all">Each agent</option>` : ""}${here("agents").map((a) => `<option value="${esc(a.name)}">${esc(a.name)}</option>`).join("")}`;

export function paintTo() {
  const to = $('form[data-form="post"] select[name="to"]', main);
  if (!to) return;
  const was = to.value;
  $(".ways-in", main).hidden = here("agents").length < 2;
  to.innerHTML = toHtml();
  to.value = [...to.options].some((o) => o.value === was) ? was : "everyone";
  if (to.value !== was) to.dispatchEvent(new Event("change", { bubbles: true }));
}

export function paintCmp() {
  if (app.view !== "chat") return;
  for (const el of document.querySelectorAll("#room .cmp")) {
    if (!el.querySelector(":scope > .col > .muted")) continue;
    const m = app.chat.find((x) => x.id === el.dataset.cmp);
    if (m) el.outerHTML = cmpHtml(m);
  }
}

export function saidIn(el) {
  const col = el.closest(".col");
  if (!col) return app.chat.find((m) => m.id === el.closest("[data-m]").dataset.m)?.text || "";
  return app.chat.filter((m) => m.re === col.parentElement.dataset.cmp && m.from === col.dataset.col && m.text).map((m) => m.text).join("\n\n");
}
