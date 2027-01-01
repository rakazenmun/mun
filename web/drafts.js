import { app, agentById, headers } from "./state.js";
import { $ } from "./text.js";
import { main } from "./draw.js";
import { fill, waits } from "./kept.js";

const SOON = 300;
let at = "";
let timer = null;
const saved = new Map();
const late = new Map();

const keyOf = (hash) => (hash.startsWith("agent/") ? hash : hash === "boss" ? "main boss" : `${app.project} ${hash}`);

function now(form) {
  const { command, tries, repo } = form.elements;
  const until = command && !form.querySelector("#until").disabled && command.value ? { command: command.value, tries: tries.value, spot: repo?.value || "" } : undefined;
  const files = app.tray.filter((t) => t.id || t.text);
  if (!form.text.value && !files.length) return null;
  return { text: form.text.value, ...(files.length && { files: [...files] }), ...(until && { until }), ...(form.to && { to: form.to.value }) };
}

async function put(key, draft, more) {
  const body = JSON.stringify({ at: key, ...draft });
  if (saved.get(key) === body) return;
  // the box can take more than mun does in one go
  if (body.length > 1.9e6) return;
  saved.set(key, body);
  late.set(key, draft);
  const res = await fetch("/api/drafts", { method: "PUT", headers: headers(), body, ...more }).catch(() => null);
  if (saved.get(key) !== body) return;
  if (res?.ok) late.delete(key);
  else saved.delete(key);
}

export function keep(more) {
  clearTimeout(timer);
  timer = null;
  const form = $(".composer form", main);
  if (!form || !at) return;
  const draft = now(form);
  if (draft) app.drafts[at] = draft;
  else delete app.drafts[at];
  if (draft || saved.has(at)) return put(at, draft, more);
}

export function give(hash) {
  at = keyOf(hash);
  const form = $(".composer form", main);
  const draft = form && app.drafts[at];
  if (!draft) return;
  if (!saved.has(at)) saved.set(at, "");
  if (waits(hash)) return;
  fill(form, { files: [], ...draft, files: [...(draft.files || [])] });
  if (form.to && draft.to && [...form.to.options].some((o) => o.value === draft.to)) form.to.value = draft.to;
}

export const spot = () => at;

// words you said before you left the page. what you typed there since stays
export function add(key, was, text, to) {
  const form = key === at && $(".composer form", main);
  const now = (form ? form.text.value : app.drafts[key]?.text) || "";
  const i = now.lastIndexOf(was);
  if (i < 0 || (key.startsWith("agent/") && !agentById(key.slice(6)))) return;
  const whole = now.slice(0, i) + text + now.slice(i + was.length);
  if (!form) return put(key, (app.drafts[key] = { ...(to && { to }), ...app.drafts[key], text: whole }));
  form.text.value = whole;
  form.text.dispatchEvent(new Event("input", { bubbles: true }));
}

export function addFile(key, file) {
  const old = app.drafts[key] || { text: "" };
  if (key.startsWith("agent/") && !agentById(key.slice(6))) return;
  app.drafts[key] = { ...old, files: [...(old.files || []), file] };
  return put(key, app.drafts[key]);
}

// what didn't reach mun while it was away is still newer than what mun has
export function meet(drafts) {
  const mine = Object.fromEntries(late);
  for (const [key, draft] of late) put(key, draft);
  return Object.fromEntries(Object.entries({ ...drafts, ...mine }).filter(([, d]) => d));
}

document.addEventListener("input", (ev) => {
  if (ev.target.closest?.(".composer")) timer ??= setTimeout(keep, SOON);
});
addEventListener("pagehide", () => keep({ keepalive: true }));
if (window.mun) window.saveDraft = () => keep();
