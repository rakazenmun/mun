import path from "node:path";
import * as asks from "../asks.js";
import { past, lines } from "./disk.js";
import * as undo from "../undo.js";
import { runners } from "./runners.js";
import { roots, rootOf } from "../roots.js";

export function calls(id) {
  return runners.get(id).calls;
}

export function runs(id) {
  const r = runners.get(id);
  const all = withAsks(id, past(r));
  const out = [];
  let prev;
  for (const e of all) {
    if (!out.length || (e.type === "msg" && e.dir === "in" && !(prev?.type === "msg" && prev.dir === "in"))) out.push([]);
    out.at(-1).push(e);
    prev = e;
  }
  return out.slice(-30).map((events) => ({ start: events[0].at, end: events.at(-1).end || events.at(-1).at, events }));
}

// what one undo takes back
export function lastJob(id) {
  const r = runners.get(id);
  const left = undo.list(id).filter((c) => !c.undone && !["back", "part"].includes(c.tool));
  const start = past(r).findLast((e) => e.type === "msg" && e.dir === "in" && e.from === "user" && left.some((c) => c.at >= e.at));
  if (!start) return null;
  const todo = left.filter((c) => c.at >= start.at);
  const names = todo.flatMap((c) => c.files.map((f) => rootOf(r.data, f.path)?.name ?? "other folders"));
  const order = [...roots(r.data).map((x) => x.name), "other folders"];
  return { change: todo[0].id, count: todo.length, repos: order.filter((n) => names.includes(n)), text: start.text.trim().split("\n")[0].slice(0, 80) };
}

export function withAsks(id, list) {
  return asks.join(list, lines(path.join(runners.get(id).dir, "log.jsonl"), 3000));
}

export function readLog(id) {
  const r = runners.get(id);
  const file = path.join(r.dir, "log.jsonl");
  return { file, log: lines(file, 1000) };
}

export function exportChat(id) {
  const r = runners.get(id);
  const me = r.data.name;
  const when = (t) => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  const name = (n) => (n === "user" ? "You" : n);
  const out = [`# Chat with ${me}`, "", `Model: ${r.data.model} · Exported ${when(Date.now())}`];
  const all = [...past(r).filter((e) => e.n < r.events[0]?.n), ...r.events];
  for (const e of all) {
    if (e.type === "msg") {
      const from = e.dir === "out" ? me : e.from;
      const to = e.dir === "out" ? e.to : e.to === "everyone" ? "everyone" : me;
      out.push("", `**${name(from)}** to ${name(to)} · ${when(e.at)}`, "", e.text, ...(e.files || []).map((f) => `- Attached ${f.name}`));
    } else if (e.type === "text" && e.text.trim()) out.push("", e.text.trim());
    else if (e.type === "tool") out.push("", `> ${e.name.replace("_", " ")} \`${e.label}\` · ${e.status}`);
    else if (["error", "note", "goal"].includes(e.type)) out.push("", `*${e.text}*`);
  }
  return { name: me, text: out.join("\n") + "\n" };
}

const PART = 300;

export function older(id, n) {
  const all = past(runners.get(id)).filter((e) => e.n < n);
  return { events: all.slice(-PART), more: all.length > PART };
}
