import { app, api, here } from "../state.js";
import { esc, aria, gbs, $ } from "../text.js";
import { main } from "../draw.js";
import { reportBtn } from "../box.js";
import { capHtml } from "./settings.js";
import { pin, up } from "../places.js";
import { small, setup } from "../demo.js";

const ready = (k, tag, name) => `<span class="muted">Downloaded</span><button class="btn small" data-act="add-agent" data-key="${k.id}" data-model="${esc(tag)}" ${aria(`New Agent on ${name}`)}>New Agent</button>`;

// free memory reads far too low on a mac, so this goes by what the computer has in all
function tooBig(m, k) {
  const cap = app.settings.cap * 1e9;
  if (m.size * 1.25 > cap) return `Too big for your ${app.settings.cap} GB memory cap`;
  return k.local && m.size * 1.25 > app.memory * 0.75 ? `Likely too big for this computer's ${Math.round(app.memory / 2 ** 30)} GB of memory` : "";
}

function modelsHtml(k, have) {
  const row = (m, i) => {
    const p = app.pulls[`${k.id} ${m.tag}`];
    const got = have.includes(m.tag);
    let end = `<button class="btn small" data-act="pull" data-key="${k.id}" data-model="${esc(m.tag)}" ${aria(`Download ${m.name}`)}>Download</button>`;
    if (got) end = ready(k, m.tag, m.name);
    else if (p && !p.finished) {
      const big = p.total > 1e6;
      const checking = !big && (p.total || /verif|writ|remov/.test(p.status || ""));
      end = `<span class="pulling"><span class="meter small" title="${esc(p.status)}"><span style="width:${big ? Math.round((p.done / p.total) * 100) : checking ? 100 : 0}%"></span></span><span class="muted">${big ? `${gbs(p.done)} of ${gbs(p.total)}` : checking ? "Checking the download…" : k.local && ["off", "downloading", "unpacking", "starting"].includes(app.local.status) ? "Next, after Ollama" : "Waiting…"}</span></span>`;
    }
    else if (p?.error) end = `<span class="bad" title="${esc(p.error)}">Failed<span class="sr">. ${esc(p.error)}</span></span>${end}`;
    return `<div class="row model"><div class="grow"><b>${esc(m.name)}</b> <span class="muted">${esc(m.note)}</span>
      <div><input class="tag mono" data-tag="${i}" value="${esc(m.tag)}" ${aria(`${m.name} model tag`)} spellcheck="false"><span class="muted">about ${gbs(m.size)}</span>${tooBig(m, k) ? `<span class="bad">${tooBig(m, k)}</span>` : ""}</div></div>${end}</div>`;
  };
  const tags = app.settings.models.map((m) => m.tag);
  const other = have.filter((t) => !tags.includes(t));
  return `<div class="sub-head">Models</div>${app.settings.models.map(row).join("")}
    ${other.length ? `<div class="sub-head">Other models</div>${other.map((t) => `<div class="row"><span class="grow mono">${esc(t)}</span>${ready(k, t, t)}</div>`).join("")}` : ""}`;
}

const last = {};

// a press shows at once, the list can take a while when Ollama is still on its way
export function paintModels(id) {
  const box = $(`[data-models="${id}"]`, main);
  if (box) box.innerHTML = modelsHtml(app.keys.find((k) => k.id === id), last[id] || []);
}

export async function loadOllama(id) {
  const box = $(`[data-models="${id}"]`, main);
  if (!box) return;
  try {
    const { models } = await api("GET", `/api/keys/${id}/models`);
    last[id] = models;
    box.innerHTML = modelsHtml(app.keys.find((k) => k.id === id), models);
  } catch (err) {
    box.innerHTML = `<div class="row"><span class="grow">${esc(err.message)}</span></div>`;
  }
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
    <section class="group"><div class="list" id="runtime">${runtimeHtml()}</div>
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
