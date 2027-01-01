import { api } from "../state.js";
import { esc, many, money, $ } from "../text.js";

export const oneOrMany = (one, count, more = "jobs") => `<div class="seg" data-seg="how">${[["one", "One Commit"], [more, `${more === "jobs" ? "" : "All "}${count} Commits`]].map(([v, t]) => `<button type="button" data-v="${v}" class="${(v === "one") === one ? "on" : ""}" aria-pressed="${(v === "one") === one}">${t}</button>`).join("")}</div><input type="hidden" name="how" value="${one ? "one" : more}">`;

// one title for each thing you asked for
export const stepsHtml = (jobs) => (jobs ? `<div class="land-jobs">${jobs.map((g, i) => `<label for="step-${i}">${i ? "" : "Titles"}</label><div class="land-job"><input id="step-${i}" name="titles" maxlength="200" autocomplete="off" aria-label="Title of commit ${i + 1}" value="${esc(g.title)}"><span class="muted nums">${g.hand ? "by hand · " : ""}${many(g.files, "file")}</span></div>`).join("")}</div>` : "");

export const byHtml = (p) => `<div class="hint land-by" role="status">${byText(p)}</div>`;
const byText = (p) => (p.wait ? "Writing the title from the change…" : p.by ? `${esc(p.by)} wrote this from the change${p.cost ? `, ${money(p.cost)}` : ""}. Change what you like.` : "");

const put = (el, text) => {
  if (!el || text === undefined || el.dataset.typed || el.value !== el.defaultValue) return;
  const picked = document.activeElement === el && el.selectionEnd - el.selectionStart === el.value.length;
  el.value = text;
  el.defaultValue = text;
  if (picked) el.select();
};

// the plain title is there at once, and a better one takes its place unless you typed
export async function better(form, id, p, kind) {
  if (!p.wait) return;
  const got = await api("POST", `/api/agents/${id}/git/words`, { spot: p.spot, for: kind }).catch(() => ({}));
  if (!form.isConnected) return;
  $(".land-by", form).innerHTML = byText(got);
  if (!got.by) return;
  form.dataset.by = got.by;
  put(form.elements.title, got.title);
  put(form.elements.text, got.text);
  form.querySelectorAll('input[name="titles"]').forEach((el, i) => put(el, got.jobs?.[i]?.title));
}

// the plain title counts files, so it has to follow the ticks
export async function retitle(form, id, { spot, by }, skip) {
  const { title } = form.elements;
  if (!title || by || form.dataset.by || title.value !== title.defaultValue) return;
  const turn = (form.turn = {});
  const got = await api("POST", `/api/agents/${id}/git/words`, { spot, skip }).catch(() => ({}));
  if (form.turn === turn) put(title, got.title);
}

export const whyHtml = (f) => (f.why ? `<span class="muted land-why">${esc(f.why)}</span>` : "");
export const titlesIn = (form) => [...form.querySelectorAll('input[name="titles"]')].map((i) => i.value);
