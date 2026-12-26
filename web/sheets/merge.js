import { odd, sign } from "../asks.js";
import { api, app, agentById, goalOf } from "../state.js";
import { many, esc, $ } from "../text.js";
import { sheet, toast } from "../draw.js";
import { openSheet, closeSheet, showErr } from "../sheet.js";

export const asOne = () => app.settings.merge !== "all";
export const oneOrAll = (one, count) => `<div class="seg" data-seg="how">${[["one", "One Commit"], ["all", `All ${count} Commits`]].map(([v, t]) => `<button type="button" data-v="${v}" class="${(v === "one") === one ? "on" : ""}" aria-pressed="${(v === "one") === one}">${t}</button>`).join("")}</div><input type="hidden" name="how" value="${one ? "one" : "all"}">`;

export const keepHow = async (how) => Object.assign(app.settings, await api("PATCH", "/api/settings", { merge: how }));

const nameOf = (spot, f) => (spot ? `${spot}:${f}` : f);
const row = (spot, f, keep) => `<label class="fix"><input type="checkbox" name="in" value="${esc(f.path)}" ${keep ? "checked" : ""}><span class="grow">${sign(f.how)}<span class="mono">${odd(nameOf(spot, f.path))}</span></span><span class="muted nums">${f.plus ? `<span class="plus">+${f.plus}</span>` : ""}${f.minus ? ` <span class="minus">−${f.minus}</span>` : ""}</span></label>`;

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
  const one = p.count === 1 || asOne();
  const all = p.files.every((f) => f.stray);
  openSheet(`<h2>Merge into ${esc(p.base)}</h2>
  <p><span class="mono">${esc(p.branch)}</span>${spot ? ` in ${spot}` : ""} · ${many(p.count, "commit")}, ${many(p.files.length, "file")}</p>
  <form data-form="merge" class="pr land ${one ? "" : "whole"}">
    ${p.count > 1 ? oneOrAll(one, p.count) : `<input type="hidden" name="how" value="one">`}
    <div class="land-one"><label>Title</label><input name="title" maxlength="200" autocomplete="off" value="${esc(p.title)}" placeholder="What changed">
    <label>Text</label><textarea name="text" rows="3" maxlength="60000" placeholder="Optional"></textarea></div>
    <h4 aria-level="3">Files</h4><div class="lane-files">${p.files.map((f) => row(spot, f, !f.stray || all)).join("")}</div>
    ${all || !p.files.some((f) => f.stray) ? "" : `<div class="hint land-one">A command left ${p.files.filter((f) => f.stray).length === 1 ? "the file" : "the files"} without a tick. Tick what belongs in ${esc(p.base)}.</div>`}
    <div class="hint land-one">Files you untick stay on ${name}'s branch.</div>
    ${red ? `<div class="warn">${name}'s test hasn't passed yet: <span class="mono">${esc(goal.command)}</span></div>` : ""}
    ${p.kept.length ? `<div class="warn">${p.kept.map(odd).join(", ")} ${p.kept.length === 1 ? "has a value" : "have values"} from a hidden file, so ${p.kept.length === 1 ? "it isn't" : "they aren't"} on the branch.</div>` : ""}
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Merge</button></div>
  </form>`);
  howShown($("form", sheet));
  const title = $('input[name="title"]', sheet);
  title.focus();
  title.select();
}

export function howShown(form) {
  const one = form.elements.how.value === "one";
  form.classList.toggle("whole", !one);
  form.querySelectorAll('input[name="in"]').forEach((i) => (i.disabled = !one));
}

export async function mergeNow(form) {
  const { agent, spot, sha, files } = app.landing;
  const { how, title, text } = Object.fromEntries(new FormData(form));
  const on = [...form.querySelectorAll('input[name="in"]:checked')].map((i) => i.value);
  const skip = how === "one" ? files.map((f) => f.path).filter((f) => !on.includes(f)) : [];
  const go = $(".btn.blue", form);
  $(".err", form).hidden = true;
  go.disabled = true;
  const g = await api("POST", `/api/agents/${agent}/git/merge`, { spot, how, title, text, skip, sha }).catch((err) => showErr(err.message, form)).finally(() => (go.disabled = false));
  if (!g) return;
  if (form.isConnected) closeSheet();
  toast(`Merged into ${g.base}${spot ? ` in ${spot}` : ""}`);
}
