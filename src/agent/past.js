import path from "node:path";
import * as asks from "../asks.js";
import { past, lines } from "./disk.js";
import { runners } from "./runners.js";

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
