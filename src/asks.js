const acts = { list_files: "list this folder", read_file: "read this file", write_file: "write this file", edit_file: "edit this file", delete_file: "delete this", move_file: "move this" };
const answers = { once: "allowed once", always: "allowed always", deny: "denied" };
const guided = { once: "allowed", deny: "not used", off: "turned off" };

export function entry(req) {
  const more = ["path", "helper", "rule"].includes(req.kind) ? { detail: req.detail, ...(req.git && { git: true }) } : req.kind === "plan" ? { detail: req.detail.slice(0, 4000) } : req.kind === "press" ? { act: req.act, detail: req.detail, ...(req.mine && { mine: true }) } : req.kind === "server" ? { act: req.act, server: req.server } : req.kind === "command" ? { ...(req.act && { act: req.act }), ...(req.repo && { repo: req.repo }) } : {};
  return { kind: "ask", what: req.kind, target: req.target, reason: req.reason || "", ...more };
}

export function verdict(req, choice, stopped) {
  if (stopped) return "stopped";
  if (req.kind === "plan") return choice === "deny" ? "not yet" : "go ahead";
  return (req.kind === "guide" ? guided : answers)[choice];
}

// older logs have no event number
function toolOf(events, log, i) {
  const a = log[i];
  if (!["allowed once", "denied"].includes(a.answer)) return;
  const end = log.slice(i + 1).find((x) => x.kind === "tool");
  const tool = events.findLast((e) => e.type === "tool" && e.at <= a.at);
  if (tool && end && tool.name === end.tool && tool.label === end.target) return tool;
}

export function join(events, log) {
  if (!events.length) return events;
  const before = new Map();
  log.forEach((a, i) => {
    if (a.kind !== "ask" || a.at < events[0].at) return;
    const e = a.n ? events.find((x) => x.n === a.n) : toolOf(events, log, i);
    if (!e) return;
    const { kind, what, n, ...rest } = a;
    const ask = { type: "ask", kind: what, ...rest, at: Math.min(a.at, e.at) };
    if (what === "path") ask.detail ||= acts[e.name];
    if (!n && e.output === "Stopped by the user.") ask.answer = "stopped";
    before.set(e, [...(before.get(e) || []), ask]);
  });
  return events.flatMap((e) => [...(before.get(e) || []), e]);
}
