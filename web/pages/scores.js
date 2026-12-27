import { lineHtml, scoresHtml, shortScore, find as scoreOf } from "../scores.js";
import { names, app, api } from "../state.js";
import { esc, money, kilo, span, $ } from "../text.js";
import { pin, up } from "../places.js";
import { sheet } from "../draw.js";

const tidy = { esc, money, kilo, span, names };

export function scoresPage() {
  return `<div class="page">
    <div class="head"><div>${up("dashboard", "Dashboard")}<h1>Scores</h1><div class="sub">How each model did on your own jobs. This stays on your computer.</div></div>
    <div class="tools"><a class="btn" href="#/race">Start a Race</a></div>${pin("scores")}</div>
    <div id="scores"><div class="muted">Loading…</div></div>
  </div>`;
}

export async function loadScores() {
  app.scores = await api("GET", "/api/scores");
  const box = document.getElementById("scores");
  if (box) box.innerHTML = scoresHtml(app.scores, tidy);
  const line = document.getElementById("dash-scores");
  if (line) line.innerHTML = scoreLine(app.scores);
  paintScore();
}

export const scoreLine = (s) => (s ? lineHtml(s, tidy) : "How each model did on your own jobs");

export function paintScore() {
  const box = $("#model-score", sheet);
  if (!box || !app.scores) return;
  const f = box.closest("form").elements;
  const key = app.keys.find((k) => k.id === f.keyId.value);
  const text = shortScore(scoreOf(app.scores.rows, key, f.model.value.trim(), f.cheap.value.trim()), tidy, app.scores.few);
  box.textContent = text;
  box.hidden = !text;
}

document.addEventListener("input", paintScore);
