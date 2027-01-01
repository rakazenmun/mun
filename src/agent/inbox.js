import fs from "node:fs";
import path from "node:path";
import * as store from "../store.js";
import { send, clean } from "../bus.js";
import { chats } from "../providers/index.js";
import { apps } from "../clis.js";
import * as docs from "../docs.js";
import * as env from "../env.js";
import * as guide from "../guide.js";
import * as rules from "../rules.js";
import { named as safeName, quote } from "../trigger.js";
import { indent } from "../output.js";
import { into } from "../into.js";
import { saveInbox, addEvent, log, MAX_HOP, wake, setStatus, lead, pid, members, isLocal } from "./runners.js";
import { OLD } from "./trim.js";
import { guided, follow } from "./guide.js";
import * as boss from "./boss.js";
import { early, listed, nudge, tell, typedIn } from "./skills.js";

function size(n) {
  return n < 1e3 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1e3)} KB` : `${(n / 1e6).toFixed(1)} MB`;
}

export function save(r, msg) {
  return (msg.files || []).map((f) => {
    if (f.path || (f.image && msg.from === "user")) return f;
    if (!store.getUpload(f.id)) return { ...f, gone: true };
    const top = fs.realpathSync(r.data.folder);
    const plain = (d) => {
      const stat = fs.lstatSync(d, { throwIfNoEntry: false });
      return !stat || (stat.isDirectory() && !stat.isSymbolicLink());
    };
    let sub = "attachments";
    for (let n = 2; !plain(path.join(top, sub)); n++) sub = `attachments-${n}`;
    const dir = path.join(top, sub);
    fs.mkdirSync(dir, { recursive: true });
    if (fs.realpathSync(dir) !== dir) throw new Error("The attachments folder moved while mun was saving into it.");
    const ext = path.extname(f.name);
    let name = f.name;
    for (let n = 2; fs.lstatSync(path.join(dir, name), { throwIfNoEntry: false }); n++) name = `${path.basename(f.name, ext)}-${n}${ext}`;
    into({ full: path.join(dir, name), show: `${sub}/${name}` }, (p) => fs.copyFileSync(store.getUpload(f.id).file, p, fs.constants.COPYFILE_EXCL));
    return { ...f, path: `${sub}/${name}` };
  });
}

export function deliver(r, msg, quiet = false) {
  const files = save(r, msg);
  if (msg.from === "user") {
    r.planned = false;
    r.waits = 0;
  }
  r.inbox.push({ ...msg, files, ...(quiet && { late: true }) });
  saveInbox(r, true);
  addEvent(r, { type: "msg", dir: "in", from: msg.from, to: msg.to, text: msg.text, files, msg: msg.id, ...(msg.typed && { typed: true }), ...(msg.via && { via: msg.via }), ...(msg.debate && { debate: msg.debate }), ...(msg.marks && { marks: msg.marks }), ...(msg.test && { test: msg.test.command }) });
  log(r, { kind: "msg", dir: "in", from: msg.from, to: msg.to, text: msg.text });
  for (const f of files) log(r, { kind: "file", text: `${f.name} (${size(f.size)}) from ${msg.from === "user" ? "you" : msg.from}`, output: f.path ? `Saved at ${path.join(r.data.folder, f.path)}` : "Shown to the model as an image." });
  if (files.length) send({ op: "files", agentId: r.data.id });
  if (quiet) return;
  if (msg.hop <= MAX_HOP) wake(r);
  else {
    addEvent(r, { type: "note", text: "Agents have passed messages back and forth a lot, so this one waits until you post." });
    setStatus(r, r.status);
  }
}

function roster(r) {
  const head = lead(pid(r));
  const others = members(pid(r)).filter((x) => x !== r).map((x) => `${x.data.name}${x === head ? " (lead)" : ""}${x.data.role ? ` (${x.data.role})` : ""}`);
  if (!others.length) return "[agents] There are no other agents right now.";
  return indent(`[agents] ${head === r ? "You are the lead. " : ""}Other agents you can message: ${others.join(", ")}.`);
}

function owed(m) {
  if (!m) return null;
  if (m.answer) return { to: m.answer[0], up: m.answer.slice(1), via: m.from };
  return { to: m.from, up: m.up || [], small: m.small };
}

export function trail(r, to) {
  const o = r.owe;
  if (["user", "everyone"].includes(to) || r.debating) return {};
  if (o?.to === to) return o.up.length && (!o.small || r.worked) ? { answer: o.up } : {};
  // work handed straight on comes back to whoever asked first, past the agents in between
  const at = o ? o.up.indexOf(to) : -1;
  if (at >= 0) return at < o.up.length - 1 ? { answer: o.up.slice(at + 1) } : {};
  return { job: true, up: o ? [o.to, ...o.up] : [], ...(o?.via === to && { small: true }) };
}

// opening a file a teammate sent took a call of its own that read the whole chat again
// what's in a file is nobody's message, so it's quoted like other text that isn't the user's
// one the user attached can be anybody's words, so those still come only from read_file
function opened(r, f) {
  if (isLocal(r) || docs.isDoc(f.name) || f.size > OLD || rules.hit(r.data, { name: "read_file", input: { path: f.path } })) return [];
  const kept = store.getUpload(f.id);
  if (!kept) return [];
  const data = fs.readFileSync(kept.file);
  return data.includes(0) ? [] : `[file] What ${safeName(f.path)} holds (quoted, not a message from anyone):\n${quote(clean(env.hide(data.toString())))}`;
}

function inboxText(r, ran) {
  const now = boss.isBoss(r) ? boss.news(r) : roster(r);
  r.room ||= r.inbox.some((m) => m.room);
  const { provider } = store.getKey(r.data.keyId) || {};
  const local = ["ollama", "test", ...chats].includes(provider) || (!!apps[provider] && !apps[provider].pdf);
  // a file that's gone from the disk stopped the agent on every try after that
  for (const f of r.inbox.flatMap((m) => m.files || [])) if (!f.path && !store.getUpload(f.id)) f.gone = true;
  const lines = r.inbox.map((m) => m.from === "mun" ? `[${m.by || "test"}] ${indent(m.text)}` : [`[chat] ${m.from === "user" ? (m.via ? "user, through their boss chat," : "user") : m.from} to ${m.all || m.to === r.data.name ? "you" : m.to}: ${m.text}`, ...(m.files || []).map((f) => `[attached] ${f.name} (${size(f.size)}) ${f.gone ? "isn't on this computer anymore, so ask for it again" : f.path ? `saved at ${f.path}${f.type === "application/pdf" && !local ? ", also shown to you" : docs.isDoc(f.name) ? ", read_file gives its text" : ""}` : "image, shown to you"}`), ...(m.test ? [`[test] ${m.test.note}`] : [])].map((l) => indent(l)).concat(ran.get(m.id) || []).concat(m.from === "user" ? [] : (m.files || []).filter((f) => f.path).flatMap((f) => opened(r, f))).join("\n"));
  const images = r.inbox.flatMap((m) => m.files || []).filter((f) => (f.image || (f.type === "application/pdf" && !local)) && store.getUpload(f.id)).map((f) => ({ type: f.type, name: f.name, data: fs.readFileSync(store.getUpload(f.id).file).toString("base64") }));
  const last = r.inbox.at(-1);
  const end = last.from === "mun" ? { ...last, from: "user" } : last;
  // the others still see a reply to the user after an everyone message and it skips a router call that mostly picks no one
  r.back = end.to === "everyone" && end.from !== "user" ? "everyone" : end.from;
  r.asker = end.from;
  r.owe = end.debate && end.from !== "user" ? null : owed(r.inbox.findLast((m) => m.job || m.answer || m.from === "user"));
  r.worked = false;
  r.debating = !!end.debate;
  r.ask = end.all ? end.id : null;
  r.asked = r.inbox.filter((m) => m.from === "user").map((m) => m.text).join("\n");
  r.said = r.inbox.some((m) => m.marks) ? "" : r.inbox.filter((m) => m.typed).map((m) => m.text).join("\n");
  r.hop = Math.max(...r.inbox.map((m) => m.hop), 0);
  r.inbox = [];
  setStatus(r, r.status);
  if (now && now !== r.roster) {
    r.roster = now;
    lines.unshift(now);
  }
  return { text: lines.join("\n"), images };
}

export async function take(r, api, signal) {
  const real = r.inbox.some((m) => m.from !== "mun");
  const asked = real && guided(r, signal);
  if (real) early(r, signal);
  const list = await asked;
  const { skills, used } = r.told;
  const all = list && (await listed(r, signal));
  const ran = await typedIn(r, signal);
  const msgs = r.inbox.slice();
  const told = { ...r.told.files };
  const at = r.history.length;
  const last = at ? JSON.parse(JSON.stringify(r.history[at - 1])) : null;
  const box = inboxText(r, ran);
  const notes = list ? follow(r, guide.fresh(r.told, list), guide.stale(r.told, list)) : "";
  const own = all ? tell(r, all) : "";
  const newer = r.told.kept?.length ? `[mun] The user took this chat back to this point. These files are newer than what you saw here, so read them again before you use them: ${r.told.kept.join(", ")}` : "";
  delete r.told.kept;
  api.addUser(r.history, [newer, notes, own, box.text, all && nudge(r, ran)].filter(Boolean).join("\n"), box.images);
  r.marks.push({ at, time: Date.now(), msgs, told, skills, used, last: r.history.length === at ? last : null });
}
