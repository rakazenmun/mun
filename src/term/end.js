import * as store from "../store.js";
import * as agents from "../agent.js";
import * as goal from "../goal.js";
import * as undo from "../undo.js";
import { junkIn } from "../copies.js";
import { free, planned } from "../prices.js";

export const testing = ["work", "wait", "ask", "line", "running", "check"];

export const crew = (job) => (job.only ? [agents.get(job.id)].filter(Boolean) : agents.all().filter((a) => a.project === job.project).map((a) => agents.get(a.id)));
const test = (job) => goal.all().find((g) => g.agentId === job.id && g.id !== job.was);

export function over(job) {
  const all = crew(job);
  if (!all.length) return true;
  const g = test(job);
  if (g && testing.includes(g.state) && !job.stopped) return false;
  if (!job.watch && all.some((r) => r.status === "limit")) return all.every((r) => !r.running);
  return all.every((r) => !r.running && !r.inbox.length && !["working", "waiting", "limit", "paused"].includes(r.status));
}

const quoted = (name) => (/^[\w.-]+$/.test(name) ? name : `"${name}"`);

function bill(job) {
  const runs = crew(job).flatMap((r) => r.spend.runs.filter((x) => x.at >= job.at).map((x) => ({ ...x, key: store.getKey(r.data.keyId) })));
  const sum = (k) => runs.reduce((n, x) => n + (x[k] || 0), 0);
  const cost = sum("cost");
  const key = store.getKey(crew(job)[0]?.data.keyId);
  const pay = cost || runs.some((x) => x.priced === false) ? "paid" : planned(key?.provider) ? "plan" : key?.free || free(key?.provider) ? "free" : "paid";
  return { dollars: cost, known: runs.every((x) => x.priced !== false), pay, input: sum("input"), output: sum("output") };
}

export function result(job) {
  const r = agents.get(job.id);
  const g = test(job);
  const all = crew(job);
  const stuck = all.find((x) => x.status === "budget" || x.status === "limit" || x.status === "error");
  const last = r?.events.findLast((e) => ["msg", "error", "tool", "note", "goal"].includes(e.type));
  const cut = /^Paused after \d+ steps/.exec(last?.text)?.[0];
  const trouble = { budget: "It ran out of budget.", limit: job.bad, error: job.bad }[stuck?.status] || (last?.type === "error" && job.bad);
  const why = job.stopped ? "It was stopped." : last?.cut ? last.text : !r ? "The agent was removed." : trouble || (cut ? `${cut}. Run ${job.only ? `mun say ${quoted(r.data.name)} "go on"` : 'mun run -c "go on"'} to keep it going.` : "");
  const state = job.stopped ? "stopped" : why ? "failed" : g && g.state !== "pass" ? (g.ok ? "check failed" : "test failed") : "done";
  const files = all.flatMap((x) => undo.since(x.data.id, job.at).map((f) => ({ ...f, ...(x !== r && { agent: x.data.name }) }))).filter((f) => !junkIn(f.path));
  const { git } = r?.data || {};
  return {
    type: "end",
    state,
    why: why || (/^(test|check) failed$/.test(state) ? g.why : ""),
    said: job.said || "",
    files,
    test: g?.command ? { command: g.command, passed: g.ok || g.state === "pass", tries: g.try, why: g.ok ? "" : g.why, edits: goal.edits(g) } : null,
    check: g?.checker ? { model: g.checker, passed: g.state === "pass", rounds: g.round, problems: g.problems } : null,
    hint: r && !g?.command ? goal.hint(job.id) : "",
    spent: bill(job),
    denied: job.denied,
    ms: Date.now() - job.at,
    ...(git && { git: { repo: git.repo, base: git.base, branch: git.branch, folder: r.data.folder } }),
  };
}
