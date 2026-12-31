import * as agents from "../agent.js";
import * as rules from "../rules.js";
import { bus, clean } from "../bus.js";
import { veil } from "../shown.js";
import { testing } from "./end.js";

export const wash = (x, fn) => (typeof x === "string" ? fn(x) : Array.isArray(x) ? x.map((v) => wash(v, fn)) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, wash(v, fn)])) : x);

// a terminal's text can end up in another program, so your account stays in mun
export const hush = (r) => (r.mine ? { ...r, detail: "" } : r);

const sentence = /^[\s\S]{60,}?[.!?:](?=\s)/;

export const show = (x) => wash(x, (s) => veil(clean(s)));

export function feed(job, out) {
  const { own } = job;
  const name = (id) => agents.get(id).data.name;
  const open = new Map();
  const told = new Set();
  const at = (e) => `${e.agentId} ${e.n}`;
  const say = (x, fn = (s) => veil(clean(s))) => out(wash(x, fn));

  const flow = (e, text, end) => {
    const s = open.get(at(e)) || { left: "", key: false };
    const put = (text, end) => {
      const was = s.key;
      s.key = /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text) || (was && !/-----END/.test(text));
      if (!was) say({ type: "line", kind: e.type, agent: name(e.agentId), text, end });
    };
    s.left += text;
    open.set(at(e), s);
    told.add(at(e));
    for (;;) {
      const end = s.left.indexOf("\n");
      const cut = end >= 0 ? end : sentence.exec(s.left)?.[0].length;
      if (cut === undefined) break;
      put(s.left.slice(0, cut), end >= 0);
      s.left = s.left.slice(cut + (end >= 0 ? 1 : 0));
    }
    if (!end) return;
    if (s.left) put(s.left, true);
    open.delete(at(e));
  };

  const event = (e) => {
    const agent = name(e.agentId);
    if (e.type === "text" || e.type === "thinking") {
      if (!e.end) return;
      if (job.lines && open.has(at(e))) flow(e, "", true);
      if (job.lines || !e.text.trim()) return;
      told.add(at(e));
      return say({ type: e.type, agent, text: e.text });
    }
    if (e.type === "msg") {
      if (e.dir !== "out" && e.from === "user") job.stopped = false;
      if (e.dir !== "out") return job.only && e.from !== "mun" && say({ type: "said", agent, from: e.from, text: e.text, ...(e.files?.length && { files: e.files.map((f) => f.name) }) });
      job.said = e.text;
      return say({ type: "message", agent, to: e.to, text: e.text, ...(told.has(at(e)) && { again: true }), ...(e.files && { files: e.files.map((f) => f.name) }) });
    }
    if (e.type === "tool") {
      const now = `${at(e)} ${e.status}`;
      if (job.tools.has(now) || e.status === "waiting" || (e.status === "denied" && e.output === undefined)) return;
      job.tools.add(now);
      const { name, label, status, note = "", output = "", mine, try: n, most, early } = e;
      return say({ type: "tool", agent, id: e.n, name, label, status, ...(status !== "running" && { note, output: mine ? "" : output }), ...(n && { try: n, most }), ...(early && { early }) });
    }
    if (e.type === "rule") return say({ type: "note", agent, text: `Offered a rule: ${rules.view().offers.find((o) => o.id === e.offer)?.text}. You can add it in the app.` });
    if (e.type === "error") job.bad = [e.text, e.fix].filter(Boolean).join(" ");
    if (e.type === "note" || e.type === "error") say({ type: e.type, agent, text: [e.text, e.fix].filter(Boolean).join(" ") });
  };

  const ask = (r) => {
    job.asks.set(r.id, r);
    const alone = job.alone(r);
    say({ type: "ask", ...hush(r), ...(alone && { alone: true }) }, clean);
    alone?.();
  };

  const hear = (p) => {
    if (p.op === "event" && own(p.event.agentId)) event(p.event);
    if (p.op === "delta" && own(p.agentId) && job.lines) flow(agents.get(p.agentId).events.find((e) => e.n === p.n), p.text);
    if (p.op === "request" && own(p.request.agentId)) ask(p.request);
    if (p.op === "answered" && job.asks.has(p.id)) {
      const r = job.asks.get(p.id);
      job.asks.delete(p.id);
      if (p.choice === "deny" && !job.stopped) job.denied++;
      say({ type: "answer", id: p.id, choice: p.choice, why: p.why || "", ...(p.command && { command: p.command }) });
      if (r.guide && p.choice === "off") job.guides = job.guides.filter(([, f]) => f !== (r.guide.file || r.target));
    }
    if (p.op === "agent" && own(p.agent.id)) say({ type: "status", agent: p.agent.name, status: p.agent.status, ...(p.agent.until && { until: p.agent.until }) });
    if (p.op === "stopped" && job.only && own(p.agentId)) job.stopped = true;
    if (p.op === "goal" && p.goal.agentId === job.id) say({ type: "status", agent: name(job.id), status: p.goal.state === "check" ? "checking" : testing.slice(2).includes(p.goal.state) ? "testing" : agents.get(job.id).status });
    job.look();
  };

  // what it did before you looked
  const past = (list) => {
    const { lines } = job;
    for (const e of list) {
      job.lines = lines && ["text", "thinking"].includes(e.type) && !e.end;
      if (job.lines) flow(e, e.text);
      else event(e);
    }
    job.lines = lines;
  };

  if (job.past) past(job.past);
  bus.on("out", hear);
  for (const r of job.waiting || []) ask(r);
  return () => bus.off("out", hear);
}
