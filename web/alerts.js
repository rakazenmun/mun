import { askLine, unhide } from "./asks.js";

const cut = (s) => (s.length > 140 ? s.slice(0, 139) + "…" : s);

export function alerts({ say, projectOf, count = () => {} }) {
  const waiting = new Set();
  const was = new Map();
  const racing = new Set();
  const merging = new Set();
  const pageOf = (id) => (projectOf(id) === "boss" ? "#/boss" : `#/agent/${id}`);
  return (p) => {
    if (p.op === "request") {
      waiting.add(p.request.id);
      const r = p.request;
      say(`${r.agent} needs your OK`, cut(askLine(unhide(r))), r.fix ? `#/merge/${r.fix}` : r.race ? "#/race" : pageOf(r.agentId), projectOf(r.agentId), true);
    }
    if (p.op === "answered") waiting.delete(p.id);
    if (p.op === "request" || p.op === "answered") count(waiting.size);
    if (p.op === "chat" && p.msg.to === "user" && p.msg.from !== "user") say(p.msg.from, cut(p.msg.text), p.msg.project === "boss" ? "#/boss" : "#/chat", p.msg.project, p.msg.from !== "mun");
    if (p.op === "race") {
      const on = p.race.status === "open" && p.race.lanes.some((l) => ["ready", "running"].includes(l.state));
      if (racing.delete(p.race.id) && !on && p.race.status === "open") say("The race is done", "Pick the copy to keep.", "#/race", p.race.project);
      if (on) racing.add(p.race.id);
    }
    if (p.op === "merge") {
      const m = p.merge;
      const on = !["open", "done", "dropped"].includes(m.status);
      if (merging.delete(m.id) && m.status === "open") say(m.left ? "A merge needs you" : "A merge is ready", m.left ? `Pick what to keep in ${m.branch}.` : `The conflicts in ${m.branch} are fixed.`, `#/merge/${m.id}`, m.project);
      if (on) merging.add(m.id);
    }
    if (p.op === "demo" && p.demo?.status === "ready") say("The demo team is ready", "Its model finished downloading.", "#/chat", p.demo.project);
    if (p.op === "demo" && p.demo?.status === "failed") say("The demo team's download stopped", cut(p.demo.error), "#/chat", p.demo.project);
    if (p.op === "pr") say(`${p.name}'s ${p.what || "pull request"}`, `${p.text}.`, `#/agent/${p.agentId}`);
    if (p.op === "budget") say("Budget", p.text, "#/projects");
    if (p.op === "agent") {
      const a = p.agent;
      const at = [a.fix ? `#/merge/${a.fix}` : a.race ? "#/race" : pageOf(a.id), a.project];
      const before = was.get(a.id);
      was.set(a.id, a.status);
      if (before === a.status) return;
      if (a.status === "error") say(`${a.name} hit an error`, cut(a.last || "Open it to see what went wrong."), ...at, !a.race);
      if (a.status === "budget") say(`${a.name} stopped`, "It reached its budget.", ...at, !a.race);
    }
  };
}
