import { app, api, here } from "../state.js";
import { esc, aria, gbs, $ } from "../text.js";
import { main } from "../draw.js";
import { reportBtn } from "../box.js";
import { capHtml } from "./settings.js";
import { pin, up } from "../places.js";
import { small, setup } from "../demo.js";

const ready = (k, tag, name) => `<span class="muted">Downloaded</span><button class="btn small" data-act="add-agent" data-key="${k.id}" data-model="${esc(tag)}" ${aria(`New Agent on ${name}`)}>New Agent</button>`;

const jobs = { chat: "chat", coding: "coding", tools: "files", router: "routing" };
const and = (list) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : list[0]);
export const named = (kinds) => and(Object.keys(jobs).filter((k) => kinds.includes(k)).map((k) => jobs[k]));
const day = (at) => new Date(`${at}T12:00`).toLocaleDateString([], { month: "short", day: "numeric" });

function pace(m, best) {
  const n = m.times;
  if (!n) return "";
  return n >= 1.8 ? `About ${Math.round(n)} times as fast as ${best.name}.` : n >= 1.2 ? `Faster than ${best.name}.` : n <= 0.55 ? `About ${Math.round(1 / n)} times slower than ${best.name}.` : n <= 0.8 ? `Slower than ${best.name}.` : "";
}

function aboutHtml(m, best) {
  const weight = [m.size && `${gbs(m.size)} on disk`, m.mem && `about ${gbs(m.mem)} of memory`].filter(Boolean).join(", ");
  const test = m.tried ? `Got ${Math.round(m.rate * 100)}% right in tests on ${day(m.at)} with mun ${m.mun}` : m.off ? "" : "Not tried";
  const does = !m.tried ? "" : m.good.length ? `Good at ${named(m.good)}. ${m.bad.length ? `Gets ${named(m.bad)} wrong too often.` : ""}` : "Got every kind of job wrong too often.";
  const extra = [m.sees && "Reads pictures.", pace(m, best)].filter(Boolean).join(" ");
  const bad = [m.trouble, m.tools === false && "It wasn't made to use tools, so expect mistakes with files and commands."].filter(Boolean);
  return `${does || extra ? `<div class="does">${esc([does, extra].filter(Boolean).join(" "))}</div>` : ""}<div class="muted">${esc([weight, test].filter(Boolean).join(" · "))}</div>${bad.map((t) => `<div class="bad">${esc(t)}</div>`).join("")}`;
}

function modelsHtml(k, view) {
  const { models, suggest } = view;
  const best = models.find((m) => m.tag === suggest[0]);
  const row = (m) => {
    const p = app.pulls[`${k.id} ${m.tag}`];
    const i = app.settings.models.findIndex((x) => x.tag === m.tag);
    let end = `<button class="btn small" data-act="pull" data-key="${k.id}" data-model="${esc(m.tag)}" ${aria(`Download ${m.name}`)}>Download</button>`;
    if (m.got) end = ready(k, m.tag, m.name);
    else if (p && !p.finished) {
      const big = p.total > 1e6;
      const lost = p.lost || (k.local && app.local.status === "downloading" && app.local.lost);
      const checking = !big && (p.total || /verif|writ|remov/.test(p.status || ""));
      end = `<span class="pulling"><span class="meter small" title="${esc(p.status)}"><span style="width:${big ? Math.round((p.done / p.total) * 100) : checking ? 100 : 0}%"></span></span><span class="muted">${lost ? "Can't reach the download. Trying again…" : big ? `${gbs(p.done)} of ${gbs(p.total)}` : checking ? "Checking the download…" : k.local && ["off", "downloading", "unpacking", "starting"].includes(app.local.status) ? "Next, after Ollama" : "Waiting…"}</span></span>`;
    }
    else if (p?.error) end = `<span class="bad">Failed</span>${end}`;
    const why = !m.got && p?.error && p.error !== app.local.error ? `<div class="bad">${esc(p.error)}</div>` : "";
    const tag = i < 0 ? (m.name === m.tag ? "" : `<span class="mono muted">${esc(m.tag)}</span>`) : `<input class="tag mono" data-tag="${i}" value="${esc(m.tag)}" ${aria(`${m.name} model tag`)} spellcheck="false">`;
    return `<div class="row model"><div class="grow"><b class="${m.name === m.tag ? "mono" : ""}">${esc(m.name)}</b> ${tag}${aboutHtml(m, best)}${why}</div>${end}</div>`;
  };
  const group = (title, list) => (list.length ? `<div class="sub-head">${title}</div>${list.map(row).join("")}` : "");
  const top = suggest.map((t) => models.find((m) => m.tag === t));
  const listed = models.filter((m) => !m.off && app.settings.models.some((x) => x.tag === m.tag) && !top.includes(m));
  const own = models.filter((m) => !m.off && !top.includes(m) && !listed.includes(m));
  const off = models.filter((m) => m.off && (m.got || view.developer));
  return `${group("Best for this computer", top)}${group(top.length ? "More models" : "Models", listed)}${group("Other models", own)}${group("Failed our tests", off)}`;
}

const last = {};

// a press shows at once, the list can take a while when Ollama is still on its way
export function paintModels(id) {
  const box = $(`[data-models="${id}"]`, main);
  if (box && last[id]) box.innerHTML = modelsHtml(app.keys.find((k) => k.id === id), last[id]);
  else if (box) loadOllama(id);
}

export async function loadOllama(id) {
  const box = $(`[data-models="${id}"]`, main);
  if (!box) return;
  try {
    last[id] = await api("GET", `/api/keys/${id}/advice`);
    paintModels(id);
    const mine = document.getElementById("computer");
    if (mine && id === "local") mine.textContent = computerText(last[id].computer);
  } catch (err) {
    box.innerHTML = `<div class="row"><span class="grow">${esc(err.message)}</span></div>`;
  }
}

function computerText(c) {
  const card = c.card ? `${c.card.name} with ${Math.round(c.card.memory / 2 ** 30)} GB` : c.shared ? c.chip : `${c.chip ? `${c.chip}, ` : ""}no graphics card that helps`;
  return `This computer: ${Math.round(c.memory / 2 ** 30)} GB of memory, ${card}, ${Math.round(c.disk / 1e9)} GB of disk free.`;
}

export function runtimeHtml() {
  const l = app.local;
  const line = {
    off: l.installed ? "Ollama starts when an agent needs it." : "Your first download also gets Ollama, the free program that runs these models. mun keeps it in its own folder and starts and stops it for you.",
    downloading: l.lost ? "Can't reach the download. Trying again…" : "Getting Ollama…",
    checking: "Checking the Ollama download…",
    unpacking: "Unpacking Ollama…",
    starting: "Starting Ollama…",
    running: "Ollama is running inside mun.",
    outside: "Using the Ollama app that's already running on this computer.",
    error: l.error,
  }[l.status];
  const bar = l.status === "downloading" && l.total ? `<div class="meter"><span style="width:${Math.round((l.done / l.total) * 100)}%"></span></div>` : ["downloading", "checking", "unpacking", "starting"].includes(l.status) ? `<div class="meter busy"><span style="width:30%"></span></div>` : "";
  const size = l.status === "downloading" && l.total ? ` ${gbs(l.done)} of ${gbs(l.total)}` : "";
  return `<div class="row"><div class="grow">${bar}<span class="${l.status === "error" ? "bad" : "muted"}">${esc(line + size)}</span></div>${l.status === "error" ? `<button class="btn small" data-act="local-start">Try Again</button>${reportBtn}` : ""}</div>`;
}

export function localPage() {
  return `<div class="page">
    <div class="head"><div>${up("settings", "Settings")}<h1>Local Models</h1><div class="sub">Free models that run on this computer. Pick Local as the key when you make an agent.</div></div>${pin("local")}</div>
    <section class="group"><div class="list"><div class="row muted" id="computer">Looking at this computer…</div><div id="runtime">${runtimeHtml()}</div></div>
    <div class="list models" data-models="local"><div class="row muted">Loading models…</div></div></section>
    ${capHtml()}
  </div>`;
}

export async function smallBanner() {
  const m = small();
  if (app.local.installed && !["running", "outside"].includes(app.local.status)) return;
  if (here("agents").length < 2 || app.settings.skipSmall || app.settings.skipGranite || app.settings.router?.keyId || app.pulls[`local ${m.tag}`]) return;
  const { models } = await api("GET", "/api/keys/local/models");
  const box = document.getElementById("small");
  if (!box || [m.tag, "granite4:3b"].some((t) => models.includes(t))) return;
  box.innerHTML = `<div class="banner"><span>Download ${esc(m.name)} (about ${gbs(m.size + setup())}${setup() ? " with Ollama" : ""}) so mun can pick which agents step in when you write to everyone.</span>
    <span class="tools"><button class="btn small" data-act="skip-small">Not Now</button><button class="btn blue small" data-act="pull" data-key="local" data-model="${esc(m.tag)}" data-go="local">Download</button></span></div>`;
}
