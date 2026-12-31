import { app, api, agentById } from "./state.js";
import { esc, gbs, $ } from "./text.js";
import { openSheet } from "./sheet.js";
import { small, setup, barHtml } from "./demo.js";
import { looksKey } from "./secret.js";

const bills = { anthropic: "https://platform.claude.com/settings/billing", openai: "https://platform.openai.com/settings/organization/billing/overview", openrouter: "https://openrouter.ai/settings/credits" };

const pick = (tag) => app.settings.models.find((m) => m.tag === tag);
export const called = (tag) => pick(tag)?.name || tag;
export const weighs = (tag) => (pick(tag) ? gbs(pick(tag).size + setup()) : "");
export const has = (models, tag) => models.includes(tag) || models.includes(`${tag}:latest`);

// which of these models aren't on this computer yet
export async function lacks(keyId, model) {
  if (app.keys.find((k) => k.id === keyId)?.provider !== "ollama" || !model) return false;
  const { models } = await api("GET", `/api/keys/${keyId}/models`).catch(() => ({ models: [] }));
  return !has(models, model);
}

export async function fetchModel(keyId, model) {
  app.pulls[`${keyId} ${model}`] = { status: "starting", total: 0, done: 0 };
  await api("POST", `/api/keys/${keyId}/pull`, { model });
}

export async function moveTo(id, keyId, model) {
  if (model && (await lacks(keyId, model))) await fetchModel(keyId, model);
  await api("POST", `/api/agents/${id}/switch`, { keyId, model });
  location.hash = agentById(id)?.boss ? "#/boss" : `#/agent/${id}`;
}

export async function toFree(id) {
  const { models } = await api("GET", "/api/keys/local/models");
  const got = ["Qwen Small", "Qwen"].map((n) => app.settings.models.find((m) => m.name === n)?.tag).find((t) => t && has(models, t));
  if (got) return moveTo(id, "local", got);
  const { name: model, tag } = small();
  const name = agentById(id).name;
  openSheet(`<h2>Use a Free Model</h2><p>${esc(model)} runs on this computer, so it needs no key and costs nothing. It downloads about ${weighs(tag)} first, then ${esc(name)} does what you asked.</p>
  <form data-form="free"><input type="hidden" name="id" value="${id}"><input type="hidden" name="model" value="${esc(tag)}">
    <div class="hint">It's a small model, so give it small jobs.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Download</button></div>
  </form>`);
}

// what to press after an error about the key or a missing model
// a lighter model that does the same kind of job, for when this one is too much for the computer
export const swapHtml = (swap, id) => (swap && agentById(id)?.model !== swap.model ? ` <button class="btn small retry" data-act="swap-model" data-id="${id}" data-model="${esc(swap.model)}">Use ${esc(swap.name)}${swap.size ? ` (${esc(swap.size)} download)` : ""}</button>` : "");

export function nextHtml(way, id) {
  if (way === "developer") return app.settings.developer ? "" : ` <button class="btn small retry" data-act="to-developer">Open Settings</button>`;
  const a = agentById(id);
  if (!way || !a) return "";
  const btn = (act, text) => ` <button class="btn small retry" data-act="${act}" data-id="${id}">${esc(text)}</button>`;
  if (way === "local") return looksKey(a.model) ? btn("free", "Use a Free Model") : btn("get-model", `Download ${called(a.model)}`);
  const bill = way === "credit" && bills[a.provider] ? ` <a class="btn small retry" href="${bills[a.provider]}" target="_blank" rel="noreferrer">Add Credit</a>` : "";
  return `${a.provider === "ollama" ? "" : btn("free", "Use a Free Model")}${bill}${btn("add-key", "Add API Key")}`;
}

export function paintGetting() {
  const box = document.getElementById("getting");
  const a = agentById(app.live?.id || app.view?.split("/")[1]);
  if (!box || !a) return;
  const p = a.provider === "ollama" && app.pulls[`${a.keyId} ${a.model}`];
  box.innerHTML = p && !p.finished ? `<div class="banner calm demo-wait"><div class="grow">${barHtml(a.model, `${a.name} starts when it's done.`, a.keyId)}</div></div>` : "";
}
