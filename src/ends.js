import * as undo from "./undo.js";
import { asksYou, claims } from "../web/catchup.js";

// jobs
const ends = [
  [/^Paused after \d+ steps/, "long"],
  [/ did the same thing \d+ times in a row/, "loop"],
  [/ finished without a reply\./, "silent"],
  [/^Stopped: /, "budget"],
  [/^Stopped\.$/, "stopped"],
  [/^(Trying again\.|The limit has reset|Resumed\.)/, ""],
];

// after these mun knows if a file changed
const files = ["read_file", "list_files", "search_files", "write_file", "edit_file", "move_file", "delete_file", "run_command", "web_search", "fetch_url", "send_message"];

function hear(j, e) {
  if (e.type === "msg") return Object.assign(j, { how: "said", said: e.text, to: e.to, ...(!users.includes(e.to) && e.to !== j.by && { wide: true }) });
  if (e.type === "goal") {
    const old = [e.files, e.packs].flatMap((l) => l || []).some((f) => f.how !== "add");
    return Object.assign(j, { how: !e.passed ? (e.text.endsWith("You stopped it.") ? "stopped" : "fail") : old ? "bent" : "pass", line: e.text, ...(old && { bent: e }) });
  }
  if (e.type === "error") return Object.assign(j, e.until ? {} : { how: "error", line: [e.text, e.fix].filter(Boolean).join(" ") });
  if (e.type === "tool" && !["test", "check", "setup"].includes(e.name)) j.bad = e.name === "run_command" && (e.status === "failed" || /^exit code (?!0$)/.test(e.note)) ? e.label : "";
  if (e.wide || (e.type === "tool" && e.status === "done" && !files.includes(e.name))) j.wide = true;
  if (e.cut && e.type === "note") return Object.assign(j, { how: "shut", line: e.text });
  const [, how] = (e.type === "note" && ends.find(([re]) => re.test(e.text))) || [];
  if (how !== undefined) Object.assign(j, { how, line: how ? e.text : "" });
}

// mun only says this when it opens again, hours later
const shut = (e) => ["error", "note"].includes(e.type) && e.text.startsWith("mun closed while ");

export const users = ["user", "everyone"];
const passed = (j) => j.how === "said" && ![...users, j.by].includes(j.to);
const done = (j) => (passed(j) ? { ...j, how: "passed" } : j.how === "silent" && j.by !== "user" ? { ...j, how: "said", said: "" } : j);

export function jobsOf(list) {
  const out = [];
  let j;
  for (const e of list) {
    if (e.type === "msg" && e.dir === "in") {
      if (e.from === "mun") continue;
      if (e.debate) j = null;
      else if (!j || (j.how && (e.from === "user" || !passed(j))) || (e.from === "user" && j.by !== "user")) out.push((j = { by: e.from, text: e.text, at: e.at, how: "" }));
      if (j) j.end = j.on = e.at;
      continue;
    }
    if (!j) continue;
    j.end = e.end || e.at;
    if (!shut(e)) j.on = j.end;
    hear(j, e);
  }
  return out.map(done);
}

export const bad = ["error", "shut", "budget", "fail", "long", "loop", "silent"];

// a word to another agent since doesn't change how your own job went
export const main = (list) => {
  const last = list.at(-1);
  return last && bad.includes(last.how) ? last : list.findLast((j) => j.by === "user" && j.how !== "passed") || last;
};

// a reply that says it fixed something is checked against the files mun saw change
export const empty = (id, j) => j.how === "said" && !j.wide && claims(j.said) && !undo.wrote(id, j.at);

const ways = { pass: "passed", bent: "check", error: "undone", budget: "undone", stopped: "stopped", shut: "stopped", fail: "undone", silent: "undone", long: "undone", loop: "undone", passed: "said" };

function read(r) {
  const j = main(jobsOf(r.events));
  if (!j) return r.spend.total.output || r.events.some((e) => e.type === "msg") ? "" : "new";
  if (j.how !== "said") return ways[j.how] || "";
  return users.includes(j.to) && asksYou(j.said) ? "asked" : empty(r.data.id, j) ? "empty" : "said";
}

export function ended(r) {
  if (r.status !== "idle") return "";
  if (r.ends?.seq !== r.seq || r.ends.list !== r.events) r.ends = { seq: r.seq, list: r.events, how: read(r) };
  return r.ends.how;
}
