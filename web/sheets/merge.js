import { odd, sign } from "../asks.js";
import { api, app, agentById, goalOf } from "../state.js";
import { many, esc, $ } from "../text.js";
import { sheet, toast } from "../draw.js";
import { openSheet, closeSheet, showErr } from "../sheet.js";
import { better, byHtml, retitle, oneOrMany, stepsHtml, titlesIn, whyHtml } from "./words.js";

export const asOne = () => app.settings.merge !== "all";
export const keepHow = async (how) => Object.assign(app.settings, await api("PATCH", "/api/settings", { merge: how === "one" ? "one" : "all" }));

const nameOf = (spot, f) => (spot ? `${spot}:${f}` : f);
const row = (spot, f) => `<label class="fix"><input type="checkbox" name="in" value="${esc(f.path)}" ${f.on ? "checked" : ""}><span class="grow">${sign(f.how)}<span class="mono">${odd(nameOf(spot, f.path))}</span>${whyHtml(f)}</span><span class="muted nums">${f.plus ? `<span class="plus">+${f.plus}</span>` : ""}${f.minus ? ` <span class="minus">−${f.minus}</span>` : ""}</span></label>`;

export async function mergeSheet(id, spot = "") {
  const g = app.git?.[spot] || {};
  openSheet(`<h2>Merge${g.base ? ` into ${esc(g.base)}` : ""}</h2><p>Checking the branch…</p><div class="actions"><button class="btn" data-act="close">Cancel</button></div>`);
  const box = $(".sheet", sheet);
  const p = await api("POST", `/api/agents/${id}/git/look`, { spot }).catch((err) => ({ error: err.message }));
  if (!box.isConnected) return;
  if (p.error) return void ($("p", box).textContent = p.error);
  app.landing = { ...p, agent: id, spot };
  const name = esc(agentById(id).name);
  const goal = goalOf(id);
  const red = goal?.command && (goal.state === "hold" || (goal.state === "stop" && !goal.ok));
  const several = p.raw ? p.count > 1 : p.jobs;
  const how = !several || asOne() ? "one" : p.raw ? "all" : "jobs";
  openSheet(`<h2>Merge into ${esc(p.base)}</h2>
  <p><span class="mono">${esc(p.branch)}</span>${spot ? ` in ${spot}` : ""} · ${many(p.files.length, "file")}</p>
  <form data-form="merge" class="pr land ${how}">
    ${several ? oneOrMany(how === "one", p.raw ? p.count : p.jobs.length, p.raw ? "all" : "jobs") : `<input type="hidden" name="how" value="one">`}
    <div class="land-one"><label>Title</label><input name="title" maxlength="200" autocomplete="off" value="${esc(p.title)}" placeholder="What changed">
    <label>Text</label><textarea name="text" rows="3" maxlength="60000" placeholder="Optional">${esc(p.text)}</textarea></div>
    ${stepsHtml(p.jobs)}
    ${byHtml(p)}
    <h4 aria-level="3">Files</h4><div class="lane-files">${p.files.map((f) => row(spot, f)).join("")}</div>
    <div class="hint land-ticks">Files without a tick stay on ${name}'s branch.</div>
    ${red ? `<div class="warn">${name}'s test hasn't passed yet: <span class="mono">${esc(goal.command)}</span></div>` : ""}
    ${p.kept.length ? `<div class="warn">${p.kept.map(odd).join(", ")} ${p.kept.length === 1 ? "has a value" : "have values"} from a hidden file, so ${p.kept.length === 1 ? "it isn't" : "they aren't"} on the branch.</div>` : ""}
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Merge</button></div>
  </form>`);
  const form = $("form", sheet);
  howShown(form);
  const title = form.elements[how === "jobs" ? "titles" : "title"];
  (title[0] || title).focus();
  (title[0] || title).select();
  form.addEventListener("change", (ev) => ev.target.name === "in" && retitle(form, id, { ...p, spot }, unticked(form, p.files)));
  await better(form, id, { ...p, spot });
}

export function howShown(form) {
  const { value } = form.elements.how;
  for (const v of ["one", "jobs", "all"]) form.classList.toggle(v, v === value);
  form.querySelectorAll('input[name="in"]').forEach((i) => (i.disabled = value === "all"));
}

function unticked(form, files) {
  const on = new Set([...form.querySelectorAll('input[name="in"]:checked')].map((i) => i.value));
  return files.map((f) => f.path).filter((f) => !on.has(f));
}

export async function mergeNow(form) {
  const { agent, spot, sha, files } = app.landing;
  const { how, title, text } = Object.fromEntries(new FormData(form));
  const skip = how !== "all" ? unticked(form, files) : [];
  const go = $(".btn.blue", form);
  $(".err", form).hidden = true;
  go.disabled = true;
  const g = await api("POST", `/api/agents/${agent}/git/merge`, { spot, how, title, text, titles: titlesIn(form), skip, sha }).catch((err) => showErr(err.message, form)).finally(() => (go.disabled = false));
  if (!g) return;
  if (form.isConnected) closeSheet();
  toast(`Merged into ${g.base}${spot ? ` in ${spot}` : ""}`);
}
