import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as store from "./store.js";
import * as agents from "./agent.js";
import { hold } from "./paint.js";
import * as undo from "./undo.js";
import * as git from "./git.js";
import * as plugins from "./plugins.js";
import { arguing } from "./debate.js";
import { leftOf, sweep } from "./scan.js";
import { roots, showOf } from "./roots.js";

const busy = new Set();
const { back } = agents;
const sha = (x) => typeof x === "string" && x.length === 64;
const alike = (a, b) => a === b || ([a, b].every((x) => x === "big" || x === "shut"));

function who(id) {
  const r = agents.get(id);
  if (!r || r.data.race) throw new Error("No such agent.");
  if (arguing(id)) throw new Error(`${r.data.name} is in a debate. Stop it first, or wait until it's over.`);
  return r;
}

// files
function others(id, at) {
  const out = new Map();
  for (const a of store.listAgents().filter((a) => a.id !== id)) for (const c of undo.list(a.id)) {
    if (c.at < at || c.undone) continue;
    for (const f of c.files) out.set(f.path, [...(out.get(f.path) || []), { name: a.name, at: c.at, from: c.from, after: f.after }]);
  }
  return out;
}

function chain(id, at) {
  const out = new Map();
  for (const c of undo.list(id).filter((c) => c.at >= at && (!c.undone || c.by))) for (const f of c.files) {
    const o = out.get(f.path);
    const more = { after: f.after, time: f.time, now: f.now ?? o?.now, last: c.at };
    if (o) Object.assign(o, more, { mode: o.mode ?? f.mode, mixed: o.mixed || !alike(o.after, f.before) });
    else out.set(f.path, { path: f.path, show: f.show, before: f.before, mode: f.mode, lost: f.lost, ...more, spans: [], writes: [] });
    const now = out.get(f.path);
    if (c.tool === "run_command") Object.assign(now, { by: c.label }), now.spans.push([c.from || c.at, c.at]);
    else now.writes.push(c.at);
    if (c.loose) now.loose = true;
  }
  return out;
}

const bits = (a, b) => ((a ^ b) & 0o777) !== 0;

function row(r, o, near) {
  const { id, name } = r.data;
  const stat = undo.peek(o.path);
  const now = undo.look(o.path, id);
  const mode = o.mode && o.now && stat && !stat.isSymbolicLink() && bits(o.mode, stat.mode);
  if (now === o.before && !mode && now !== "big") return null;
  if (o.lost) return { stuck: true, show: o.show, why: "mun couldn't save a copy of how it was." };
  if (sha(o.before) && !undo.keeps(id, o.before)) return { stuck: true, show: o.show, why: "mun's copy of how it was is damaged." };
  if (o.before === "big") return { stuck: true, show: o.show, why: now === null ? "It's deleted, and it was too big for mun to keep a copy." : "It was too big for mun to keep a copy of how it was." };
  if (!undo.straight(o.path, undo.isLink(now))) return { stuck: true, show: o.show, why: "It's behind a link now." };
  const shut = o.after === "shut" && now === "big";
  const file = { path: o.path, show: o.show, before: o.before, after: shut ? "shut" : now, stat, ...(o.mode && { mode: o.mode }), ...(mode && { now: stat.mode }), ...(now === "big" && stat && { time: stat.mtimeMs }) };
  const dir = [o.before, now].every((x) => x === "dir" || x === null);
  const moved = !shut && (now !== o.after || (now === "big" && o.time && stat?.mtimeMs !== o.time));
  const own = (x) => x.from && x.after === o.after && o.writes.some((t) => t >= x.from && t <= x.at);
  const mates = near.filter((x) => !own(x));
  const hit = mates.find((x) => o.spans.some(([a, b]) => x.at >= a && (x.from || x.at) <= b)) || (moved && mates.find((x) => x.at > o.last)) || (o.mixed && mates[0]);
  const why = dir ? "" : hit ? `${hit.name} changed it too.`
    : moved ? (now === null ? `It was deleted after ${name}'s last change.` : `It changed after ${name}'s last change, by you or another program.`)
    : o.mixed ? `It also changed in between ${name}'s own changes, by you or another program.`
    : o.loose ? "mun closed while a command ran, so some of this can be yours."
    : now === "big" && !shut ? "It's over 10 MB now, so mun can't bring this version back later." : "";
  const how = o.before === null ? "gone" : now === null ? "add" : "edit";
  const key = crypto.createHash("sha256").update(JSON.stringify([o.path, o.before, now, stat?.mode, now === "big" && stat?.mtimeMs])).digest("hex").slice(0, 16);
  return { file, dir, key, show: o.show, how, why, by: o.by || "", on: !why };
}

function empties(rows) {
  const gone = new Set(rows.filter((x) => !x.dir && x.on && x.file.before === null).map((x) => x.file.path));
  const left = [];
  for (const { file } of rows.filter((x) => x.dir && x.file.before === null).sort((a, b) => b.file.path.length - a.file.path.length)) {
    const has = fs.readdirSync(file.path).find((n) => !gone.has(path.join(file.path, n)));
    if (!has) gone.add(file.path);
    else if (!left.some((x) => store.within(file.path, x.path))) left.push({ path: file.path, show: file.show, has });
  }
  return left;
}

// stays
const kinds = [
  ["git", /\bgit\b[^|;&]*\s(commit|merge|rebase|reset|checkout|switch|branch|tag|pull|cherry-pick|stash)\b/],
  ["net", /\bgit\b[^|;&]*\spush\b|\b(gh|glab|curl|wget|ssh|scp|sftp|rsync|ftp|vercel|netlify|flyctl|heroku|aws|gcloud|kubectl|terraform|psql|mysql|mongosh|redis-cli)\s|\b(npm|pnpm|yarn|cargo|gem|twine|poetry|docker|podman)\b[^|;&]*\s(publish|push|upload)\b/],
];

function stays(r, gone) {
  const did = gone.filter((e) => e.type === "tool" && (e.status === "done" || (e.name === "run_command" && e.output)));
  const ran = did.filter((e) => e.name === "run_command" && e.status !== "denied");
  const out = [];
  const add = (text, list = []) => out.push({ text, list: [...new Set(list)] });
  const of = (kind) => ran.filter((e) => kinds.find(([k]) => k === kind)[1].test(e.label)).map((e) => e.label);
  const net = [...of("net"), ...did.filter((e) => e.name.startsWith("mcp_") || plugins.has(e.name)).map((e) => e.label || e.name)];
  if (net.length) add("What these did online", net);
  if (of("git").length) add("Commits and branches. The files go back as new changes on top", of("git"));
  for (const { git: g } of roots(r.data)) if (g?.pr) add(`Pull request #${g.pr.number}. mun sends nothing when you go back`);
  const asks = agents.withAsks(r.data.id, gone).filter((e) => e.type === "ask" && e.kind === "path" && e.detail === "let a command change this" && /^allowed/.test(e.answer)).map((e) => e.target);
  if (asks.length) add("What commands changed in these places", asks);
  const to = gone.filter((e) => e.type === "msg" && e.dir === "out" && !["user", "everyone"].includes(e.to)).map((e) => e.to);
  if (to.length) add(`Messages it sent to ${[...new Set(to)].join(", ")}`);
  if (did.some((e) => e.name === "make_agent")) add("Agents it made", did.filter((e) => e.name === "make_agent").map((e) => e.label));
  if (did.some((e) => ["remember", "forget"].includes(e.name))) add("Its memory notes");
  if (did.some((e) => /_tasks?$/.test(e.name) && e.name !== "list_tasks")) add("The task board");
  if (did.some((e) => e.name === "computer")) add("What it did on its screen");
  if (ran.length) add(ran.some((e) => /^\[box\]/.test(e.output)) ? "What commands installed in its box or changed outside its folder" : "Anything else a command changed outside its folder");
  return out;
}

const reasons = { packages: "installed packages", "a cache": "a cache", many: "past the first 20,000 files", big: "over 10 MB", room: "past the first 250 MB" };

function holes(r) {
  const all = roots(r.data);
  return leftOf(r.data.id).map((l) => ({ show: showOf({ name: all.length > 1 ? l.root : "" }, l.dir || l.file), why: reasons[l.why] }));
}

// plan
function aim(r, q) {
  if (!q.undo) {
    const { ev, at, gone } = back.find(r, Number(q.n));
    return { at, gone, ev, label: ev.text.trim().split("\n")[0].slice(0, 80) || "a message" };
  }
  const c = undo.list(r.data.id).find((c) => c.id === q.undo && c.tool === "back");
  if (!c || !back.saved(r, c.id)) throw new Error("mun doesn't have that chat anymore.");
  if (c.undone) throw new Error("That's already undone.");
  return { at: c.at, gone: back.newer(r, c.id), label: c.label };
}

function make(r, q) {
  const to = aim(r, q);
  const near = others(r.data.id, to.at);
  const rows = [...chain(r.data.id, to.at).values()].map((o) => row(r, o, near.get(o.path) || [])).filter(Boolean);
  const big = undo.list(r.data.id).filter((c) => c.at >= to.at && (!c.undone || c.by)).flatMap((c) => c.big || []).filter((s) => !rows.some((x) => x.show === s));
  rows.push(...[...new Set(big)].map((s) => ({ stuck: true, show: s, why: "It changed, and it's too big for mun to keep a copy." })));
  const lost = undo.lostAt(r.data.id);
  return { ...to, rows: rows.filter((x) => !x.stuck), stuck: rows.filter((x) => x.stuck), lost: lost > to.at ? lost : 0 };
}

const MOST = 300;

function show(r, q, p, moved) {
  const files = p.rows.filter((x) => !x.dir);
  const few = [...files.filter((x) => !x.on), ...files.filter((x) => x.on)];
  return {
    name: r.data.name, label: p.label, undo: q.undo || "", n: q.n, at: p.at, moved: !!moved,
    running: !!r.running || r.status !== "idle" && r.status !== "error",
    team: agents.crew(r).length > 1,
    messages: p.gone.filter((e) => e.type === "msg").length,
    files: few.slice(0, MOST).map(({ file, dir, ...x }) => x),
    more: Math.max(0, few.length - MOST),
    stuck: p.stuck.map(({ show, why }) => ({ show, why })),
    dirs: empties(p.rows).map(({ show, has }) => ({ show, has })),
    stays: stays(r, p.gone), holes: holes(r), lost: p.lost, branch: !!r.data.git && files.length > 0,
  };
}

export async function look(id, q) {
  const r = who(id);
  await undo.late(r.data);
  return show(r, q, make(r, q));
}

export function lines(id, q) {
  const r = who(id);
  const x = make(r, q).rows.find((x) => x.key === q.key);
  if (!x) return { note: "This file changed while you looked. Close this and open it again." };
  const { before, after, path: file } = x.file;
  if (before === after || after === "shut") return { note: "Only its permissions change." };
  if ([before, after].some(undo.isLink)) return { note: "This is a link." };
  if (after === "big") return { note: "This file is over 10 MB, so mun doesn't show its lines." };
  const [a, b] = [after, before].map((s) => undo.held(id, sha(s) ? s : null, file));
  return a === null || b === null ? { note: "mun didn't keep a copy of this version." } : hold(file, undo.text(Buffer.from(a), Buffer.from(b)));
}

const many = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`;

export async function go(id, q) {
  const r = who(id);
  if (busy.has(id)) throw new Error(`${r.data.name} is already going back.`);
  busy.add(id);
  let turning = false;
  let late;
  try {
    aim(r, q);
    await undo.late(r.data);
    await agents.hush(r);
    turning = true;
    const p = make(r, q);
    const [take, leave] = [new Set(q.take || []), new Set(q.leave || [])];
    if (p.rows.some((x) => !x.dir && !x.on && !take.has(x.key) && !leave.has(x.key))) return { again: show(r, q, p, true) };
    const goes = p.rows.filter((x) => x.dir || (!leave.has(x.key) && (x.on || take.has(x.key))));
    const files = goes.filter((x) => !x.dir);
    let kept = [...p.rows.filter((x) => !goes.includes(x)), ...p.stuck].map((x) => x.show);
    const c = store.newId();
    const chat = await (q.undo ? back.bring(r, q.undo) : back.cut(r, Number(q.n)));
    await back.pack(r, c);
    const skipped = undo.goBack(id, c, p.at, p.label, goes.map((x) => x.file));
    kept = [...kept, ...files.filter((x) => skipped.includes(x.show)).map((x) => x.show)];
    const went = files.filter((x) => !skipped.includes(x.show)).length;
    const text = `${q.undo ? "You undid going back." : "You went back to here."}${went ? ` ${many(went, "file")} went back too.` : ""}${kept.length ? ` ${many(kept.length, "file")} stayed as ${kept.length === 1 ? "it was" : "they were"}.` : ""}`;
    late = chat(c, text, kept);
    await git.undone(goes.map((x) => x.file), q.undo ? "undo going back" : "go back");
    return { done: true, files: went, kept: kept.length, text: !q.undo && p.ev.from === "user" && p.ev.n === Number(q.n) ? p.ev.text : "", attached: (!q.undo && p.ev.n === Number(q.n) && p.ev.files) || [] };
  } finally {
    if (turning) agents.unhush(r, late ?? r.inbox.length);
    busy.delete(id);
  }
}

export async function boot() {
  sweep();
  for (const a of store.listAgents()) undo.finish(a.id);
  for (const a of store.listAgents()) await undo.late(a);
}
