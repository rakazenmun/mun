import { here, agentById, app, api } from "../state.js";
import { esc, ago, bubble, tint, $, md } from "../text.js";
import { main, render, scrollEnd, drawSoon, atEnd } from "../draw.js";
import { eventHtml, steps, catchUp } from "../events.js";
import { pin, up } from "../places.js";
import { nowLine, put, slow, slowLine } from "../now.js";

export const debateNow = () => here("debates").at(-1);
const sideName = (d, i) => agentById(d.sides[i].id)?.name || d.sides[i].name;

function debateForm() {
  const list = here("agents");
  if (list.length < 2) return `<div class="empty"><h2>Add two agents first</h2><div>A debate needs two agents in this project.</div><a class="btn blue" href="#/agents">Agents</a></div>`;
  const opts = (pick) => list.map((a, i) => `<option value="${a.id}" ${i === pick ? "selected" : ""}>${esc(a.name)}</option>`).join("");
  return `<form class="debate-new" data-form="debate">
    <label>Question</label><textarea name="question" rows="2" placeholder="Should we rewrite the app in Rust?" required></textarea>
    <div class="pair">
      <div><label>First side</label><select name="a">${opts(0)}</select><input name="sideA" aria-label="First side argues" value="For" maxlength="200"></div>
      <div><label>Second side</label><select name="b">${opts(1)}</select><input name="sideB" aria-label="Second side argues" value="Against" maxlength="200"></div>
    </div>
    <label>Rounds</label><select name="rounds">${[1, 2, 3, 4, 5].map((n) => `<option ${n === 3 ? "selected" : ""}>${n}</option>`).join("")}</select>
    <div class="actions"><button class="btn blue">Start</button></div>
  </form>`;
}

function debateTalk(d) {
  const rows = d.entries.map((e) => {
    if (e.kind === "user") return `<div class="msg mine"><div class="who" role="heading" aria-level="2">You · ${ago(e.at)}</div>${bubble(e.text, `${d.id}:${e.at}`)}</div>`;
    const i = d.sides.findIndex((s) => s.id === e.agentId);
    return `<div class="msg side-${i}"><div class="who" role="heading" aria-level="2"><b class="${tint(e.by)}">${esc(e.by)}</b> · Round ${e.round}</div>${bubble(e.text, `${d.id}:${e.at}`)}</div>`;
  });
  const broke = agentById(d.sides[d.turn % 2].id)?.status === "budget";
  if (d.status === "running") rows.push(`<div class="ev-note">${esc(sideName(d, d.turn % 2))} ${broke ? "is over budget. Raise it to go on" : "is up"}. Round ${Math.floor(d.turn / 2) + 1} of ${d.rounds}.</div><div class="ev-note" id="up" hidden></div>`);
  else rows.push(`<div class="ev-note">${d.status === "done" ? "Debate over." : esc(d.why || "Stopped.")} To go on, write to them in <a href="#/chat">Chat</a>.</div>`);
  return rows.join("");
}

function debateSide(d, i) {
  const me = d.sides[i].id;
  const name = sideName(d, i);
  const past = d.entries.filter((e) => e.kind === "turn" && e.agentId === me).map((e) => `<div class="round">Round ${e.round}</div>${e.steps.map((x, k) => eventHtml({ ...x, n: `${e.at}-${k}` }, name)).join("")}`).join("");
  const now = d.status === "running" && d.turn % 2 === i ? `<div class="round">Round ${Math.floor(d.turn / 2) + 1}</div><div class="live-steps" id="live-${i}">${(app.dlive?.[me] || []).map((e) => eventHtml(e, name)).join("")}</div>` : "";
  return past + now || `<div class="muted">Nothing yet.</div>`;
}

export function debatePage() {
  const d = debateNow();
  if (!d || app.newDebate) return `<div class="page">
    <div class="head"><div>${up("chat", "Chat")}<h1>Debate</h1><div class="sub">Two agents argue a question in turns. You watch both sides think.</div></div>${d ? `<div class="tools"><button class="btn" data-act="debate-back">Last Debate</button></div>` : ""}${pin("debate")}</div>
    ${debateForm()}
  </div>`;
  const run = d.status === "running";
  return `<div class="page wide">
    <div class="head sticky"><div>${up("chat", "Chat")}<h1 class="question">${esc(d.question)}</h1><div class="sub">${d.sides.map((s, i) => `<b class="${tint(sideName(d, i))}">${esc(sideName(d, i))}</b> ${esc(s.side)}`).join(" vs ")} · ${d.rounds} ${d.rounds === 1 ? "round" : "rounds"}</div></div>
    <div class="tools">${run ? `<button class="btn" data-act="debate-stop" data-id="${d.id}">Stop</button>` : `<button class="btn" data-act="debate-share" data-id="${d.id}">Share</button><button class="btn blue" data-act="debate-new">New Debate</button>`}</div>${pin("debate")}</div>
    <div class="arena">
      <section class="think-col"><h3 aria-level="2">${esc(sideName(d, 0))}</h3><div id="side-0">${debateSide(d, 0)}</div></section>
      <section class="talk" id="talk">${debateTalk(d)}</section>
      <section class="think-col"><h3 aria-level="2">${esc(sideName(d, 1))}</h3><div id="side-1">${debateSide(d, 1)}</div></section>
    </div>
    ${run ? `<div class="composer"><form data-form="debate-say"><textarea rows="1" placeholder="Add to the debate" aria-label="Add to the debate" name="text"></textarea><button class="send" title="Send" aria-label="Send">↑</button></form></div>` : ""}
  </div>`;
}

export async function loadDebate() {
  const d = debateNow();
  if (!d || d.status !== "running" || app.newDebate) return;
  const id = d.sides[d.turn % 2].id;
  const [{ events }, late] = await catchUp(api("GET", `/api/agents/${id}`));
  if (app.view !== "debate" || debateNow() !== d) return;
  app.dlive = { [id]: events.filter((e) => e.n > d.from && steps.includes(e.type) && e.name !== "send_message") };
  paintDebate(true);
  late.forEach(debateLive);
}

export function paintUp() {
  const box = document.getElementById("up");
  const d = debateNow();
  const a = box && agentById(d.sides[d.turn % 2].id);
  if (a) put(box, `${nowLine(a)}${slow(a) ? `<br>${slowLine}` : ""}`);
}

export function paintDebate(end) {
  const d = debateNow();
  if (app.view !== "debate" || !d || app.newDebate || !$("#talk", main)) return render();
  const stick = end || atEnd();
  const keep = [...main.querySelectorAll(".think-col details[open]")].map((x) => x.dataset.n);
  $("#talk", main).innerHTML = debateTalk(d);
  paintUp();
  for (const i of [0, 1]) {
    const box = $(`#side-${i}`, main);
    box.innerHTML = debateSide(d, i);
    box.querySelectorAll("details").forEach((x) => (x.open = keep.includes(x.dataset.n) || (x.classList.contains("live") && x.closest(".live-steps"))));
  }
  if (stick) scrollEnd(true);
}

export function debateLive(p) {
  const d = debateNow();
  if (!d || d.status !== "running") return;
  const id = p.event?.agentId || p.agentId;
  const i = d.sides.findIndex((s) => s.id === id);
  if (i < 0 || i !== d.turn % 2) return;
  const list = ((app.dlive ||= {})[id] ||= []);
  if (p.op === "event") {
    const e = p.event;
    if (e.n <= d.from || !steps.includes(e.type) || e.name === "send_message") return;
    const at = list.findIndex((x) => x.n === e.n);
    if (at < 0) list.push({ ...e });
    else list[at] = { ...e };
  } else {
    const e = list.find((x) => x.n === p.n);
    if (!e) return;
    e.text = e.text.slice(0, p.at) + p.text;
    return drawSoon(`debate ${id} ${p.n}`, () => list === app.dlive?.[id] && debateDraw(d, i, e, true));
  }
  debateDraw(d, i, list.find((x) => x.n === p.event.n), false);
}

function debateDraw(d, i, e, more) {
  const box = $(`#live-${i}`, main);
  if (!box) return;
  const stick = atEnd();
  const old = box.querySelector(`[data-n="${e.n}"]`);
  if (more && old) {
    (old.querySelector(".body") || old).innerHTML = md(e.text);
  } else {
    const open = old ? old.open : true;
    const html = eventHtml(e, sideName(d, i));
    if (old) {
      old.insertAdjacentHTML("afterend", html);
      old.remove();
    } else box.insertAdjacentHTML("beforeend", html);
    const now = box.querySelector(`[data-n="${e.n}"]`);
    if (now.tagName === "DETAILS") now.open = open;
  }
  const col = box.closest(".think-col");
  col.scrollTop = col.scrollHeight;
  if (getComputedStyle(col).position === "static") scrollEnd(stick);
}
