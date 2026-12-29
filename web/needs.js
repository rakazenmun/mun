import { asking, closeAsk, focusAsk } from "./ask.js";
import { app, api, agentById } from "./state.js";
import { $ } from "./text.js";
import { sheet, toast, later } from "./draw.js";
import { closeSheet, showRequest } from "./sheet.js";
import { raceOn } from "./pages/race.js";
import { mergeById } from "./pages/merge.js";

export const keyHint = /^Mac/.test(navigator.platform) ? "⌘J" : "Ctrl+J";

const home = (x) => x?.project || "main";
const lost = ["error", "budget"];

// an ask covers the page, so nothing else can come up before those are answered
export function waiting() {
  if (app.requests.length) return app.requests.map((r) => ({ ask: r.id, project: home(agentById(r.agentId) || mergeById(r.fix) || app.races.find((x) => x.id === r.race)), to: r.fix ? `#/merge/${r.fix}` : r.race ? "#/race" : `#/agent/${r.agentId}` }));
  const out = app.agents.filter((a) => lost.includes(a.status) || a.cut || a.held).map((a) => ({ project: home(a), to: `#/agent/${a.id}` }));
  for (const r of app.races) if (r.status === "open" && !raceOn(r)) out.push({ project: home(r), to: "#/race" });
  for (const m of app.merges) if (m.status === "open") out.push({ project: home(m), to: `#/merge/${m.id}` });
  for (const { id } of app.projects) {
    const mine = app.chat.filter((m) => home(m) === id);
    const news = mine.slice(app.seen[id] ?? 0).some((m) => m.to === "user" && !m.quiet);
    const offers = app.offers.some((o) => o.state === "open" && agentById(o.agentId) && home(agentById(o.agentId)) === id);
    if (news || offers) out.push({ project: id, to: "#/chat" });
  }
  return out;
}

export async function goNext() {
  const all = waiting();
  if (!all.length) return toast("Nothing needs you right now.");
  if (!sheet.hidden && $("form", sheet)) return toast("Finish or close this first.");
  if (!sheet.hidden) closeSheet();
  const open = asking();
  if (open === "sure") return;
  const at = all.findIndex((x) => (x.ask ? x.ask === open : x.project === app.project && x.to === location.hash));
  const x = all[(at + 1) % all.length];
  if (x.project !== app.project) await api("PATCH", `/api/projects/${x.project}`, { current: true });
  location.hash = x.to;
  if (!x.ask) return;
  const r = app.requests.find((r) => r.id === x.ask);
  if (!r) return;
  if (open && open !== r.id) closeAsk();
  app.requests = [r, ...app.requests.filter((o) => o !== r)];
  showRequest(true);
  if (asking()) focusAsk();
}

function nextKey(ev) {
  if (ev.key.toLowerCase() !== "j" || !(ev.metaKey || ev.ctrlKey) || ev.shiftKey || ev.altKey) return false;
  ev.preventDefault();
  if (!ev.repeat) goNext().catch((err) => toast(err.message));
  return true;
}

later({ nextKey });
