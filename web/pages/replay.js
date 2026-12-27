import { agentById, api, app } from "../state.js";
import { esc, $, nick } from "../text.js";
import { main, say } from "../draw.js";
import { up } from "../places.js";
import { eventHtml } from "../events.js";

export function replayPage(id) {
  const a = agentById(id);
  if (!a) return `<div class="page"><div class="empty"><h2>That agent is gone</h2></div></div>`;
  return `<div class="page">
    <div class="head sticky replay-head"><div>${up(`agent/${a.id}`, a.name)}<h1>${esc(a.name)} Replay</h1><div class="sub">Step through a run in order, with its thinking and each tool call.</div></div>
    <div class="tools"><select id="run" class="pick" aria-label="Run"></select><button class="btn" data-act="share-run" data-id="${a.id}">Share</button><button class="btn" data-act="gif-run" data-id="${a.id}">GIF</button></div>
    <div class="player" hidden><button class="btn small" data-act="step" data-by="-1">Back</button><button class="btn small blue" data-act="play">Play</button><button class="btn small" data-act="step" data-by="1">Next</button><input type="range" id="step" min="0" value="0" aria-label="Step"><span class="muted" id="step-line"></span></div></div>
    <div class="feed replay" id="replay"><div class="muted">Loading…</div></div>
  </div>`;
}

export async function loadReplay(id) {
  const had = () => (app.replay?.id === id && app.replay.runs.length ? app.replay : null);
  if (had()) fill();
  const { runs } = await api("GET", `/api/agents/${id}/runs`);
  if (app.view !== `agent/${id}/replay`) return;
  const old = had();
  const at = old ? runs.findIndex((r) => r.start === old.runs[old.run].start) : -1;
  app.replay = { timer: null, ...old, id, runs, run: at < 0 ? runs.length - 1 : at, step: at < 0 ? 0 : old.step };
  if (!runs.length) return ($("#replay", main).innerHTML = `<div class="empty"><h2>Nothing to replay yet</h2><div>Runs show up here once the agent has worked.</div></div>`);
  fill();
}

function fill() {
  const { runs, run, step } = app.replay;
  const pick = $("#run", main);
  pick.innerHTML = runOptions(runs);
  pick.value = run;
  $(".player", main).hidden = false;
  $("#step", main).max = runs[run].events.length - 1;
  showStep(step);
}

export function runOptions(runs) {
  return runs.map((r, i) => {
    const first = r.events.find((e) => e.type === "msg") || r.events[0];
    const what = first.type === "msg" ? `${first.from === "user" ? "You" : nick(first.from)}: ${first.text}` : first.text || first.type;
    return `<option value="${i}">${esc(new Date(r.start).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))} · ${esc(String(what).slice(0, 60))}</option>`;
  }).reverse().join("");
}

export function showRun(i) {
  stopPlay();
  const p = app.replay;
  p.run = i;
  p.step = 0;
  $("#step", main).max = p.runs[i].events.length - 1;
  showStep(0);
}

export function showStep(n) {
  const p = app.replay;
  const run = p.runs[p.run];
  p.step = Math.max(0, Math.min(run.events.length - 1, n));
  const me = agentById(p.id)?.name || "";
  const box = $("#replay", main);
  box.innerHTML = run.events.slice(0, p.step + 1).map((e) => eventHtml(e, me)).join("");
  box.querySelectorAll(".edit, .retry, .go").forEach((b) => b.remove());
  const now = box.lastElementChild;
  now?.classList.add("now");
  if (now?.tagName === "DETAILS") now.open = true;
  now?.scrollIntoView({ block: "nearest" });
  $("#step", main).value = p.step;
  const at = run.events[p.step].at - run.start;
  $("#step-line", main).textContent = `Step ${p.step + 1} of ${run.events.length} · ${Math.floor(at / 60000)}:${String(Math.floor(at / 1000) % 60).padStart(2, "0")}`;
  $("#step", main).setAttribute("aria-valuetext", $("#step-line", main).textContent);
  if (p.step === run.events.length - 1) stopPlay();
}

export function sayStep() {
  const now = $("#replay", main).lastElementChild;
  say(`${$("#step-line", main).textContent}. ${now.innerText.slice(0, 300)}`);
}

export function stopPlay() {
  clearInterval(app.replay?.timer);
  if (app.replay) app.replay.timer = null;
  const b = $('[data-act="play"]', main);
  if (b) b.textContent = "Play";
}
