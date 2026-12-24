import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as store from "./store.js";
import { md } from "../web/md.js";
import { askHtml, askParts } from "../web/asks.js";

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "web");
const repo = "https://github.com/rakazenmun/mun";
const verbs = { list_files: "list", read_file: "read", search_files: "search", write_file: "write", edit_file: "edit", delete_file: "delete", run_command: "run", fetch_url: "fetch", web_search: "search", make_agent: "make", open_url: "open", send_message: "message", remember: "remember", forget: "forget", show_plan: "plan" };
const files = ["list_files", "read_file", "write_file", "edit_file", "delete_file"];
const results = { running: "running", waiting: "waiting", done: "done", failed: "failed", denied: "denied" };
const keyish = [/sk-ant-[\w-]{10,}/g, /sk-(?:proj-)?[\w-]{20,}/g, /AIza[\w-]{30,}/g, /\b(?:gsk_|xai-)[A-Za-z0-9]{20,}/g, /gh[pousr]_[A-Za-z0-9]{20,}/g, /github_pat_\w{20,}/g, /xox[abpr]-[\w-]{10,}/g, /\b\d{8,10}:[\w-]{30,}\b/g, /\b(?:hf_|npm_|r8_|fw_|nvapi-|pplx-|csk-|glpat-|tgp_v1_|[rs]k_(?:live|test)_)[\w-]{16,}/g, /\bA(?:KIA|SIA)[A-Z0-9]{16}\b/g, /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*/g, /(?<=\bBearer\s+)[\w.~+/=-]{16,}/gi, /(?<=\b[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)=["']?)[\w./+=-]{16,}/g, /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g];
const rest = "(?:\\\\ |[^\\s\"'`<>()\\]])";
const stop = "(?<![.,;:!?])";
const quoted = (head) => `(?<=(["'\`]))${head}[^"'\`\\n]+(?=\\1)`;
const homeish = "(?:\\/Users\\/|\\/home\\/|[A-Za-z]:\\\\Users\\\\|(?<![\\w~./-])~[\\\\/])";
const homes = new RegExp(`${quoted(homeish)}|${homeish}${rest}+${stop}`, "g");

const said = (e) => (e.marks ? e.marks.map((m) => `- ${m.show}, ${m.line}: ${m.text.replace(/\s*\n\s*/g, " ")}`).join("\n") : e.text);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

let look;
function css() {
  if (look) return look;
  const lines = fs.readFileSync(path.join(web, "app.css"), "utf8").split("\n");
  const top = lines.slice(0, lines.findIndex((l) => l.startsWith("body ")) + 1);
  const keep = lines.filter((l) => /^(\.md|\.ev-|\.bubble|\.mine|\.chip|\.c\d|\.t-|code, \.mono)/.test(l));
  look = [...top, ...keep, extra].join("\n");
  return look;
}

const extra = `
.wrap { max-width: 760px; margin: 0 auto; padding: 32px 20px 24px; }
.top { display: flex; align-items: center; gap: 12px; margin-bottom: 22px; }
.top img { width: 34px; height: 34px; }
.top h1 { margin: 0; font-size: calc(20px * var(--text)); letter-spacing: -0.02em; }
.top .sub { color: var(--ink2); font-size: calc(12.5px * var(--text)); }
.feed { display: flex; flex-direction: column; gap: 10px; }
.ev-msg .who { font-size: calc(12px * var(--text)); color: var(--ink2); margin: 0 4px 3px; }
.atts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
.atts span { font-size: calc(12px * var(--text)); color: var(--ink2); background: var(--fill); border-radius: calc(8px * var(--round)); padding: 3px 8px; }
.copy { display: none; }
.turn { display: flex; flex-direction: column; gap: 6px; }
.turn .steps { display: flex; flex-direction: column; gap: 6px; }
.turn.side-1 { align-items: flex-end; }
.turn.side-1 .ev-msg, .turn.side-1 .steps { align-self: flex-end; }
.turn.side-1 .bubble { background: color-mix(in srgb, var(--blue) 14%, var(--fill)); }
.feed.debate { gap: 16px; }
.mine .bubble { background: var(--bubble-me); color: var(--bubble-me-ink); }
.foot { margin-top: 36px; padding-top: 14px; border-top: var(--border-w) solid var(--line); text-align: center; font-size: calc(12.5px * var(--text)); color: var(--ink2); }
.foot a { color: var(--blue); text-decoration: none; font-weight: 600; }
@media (max-width: 600px) { .ev-msg { max-width: 92%; } .ev-tool summary { grid-template-columns: 60px minmax(0, 1fr) auto; } }
`;

function icon() {
  return `data:image/svg+xml;base64,${fs.readFileSync(path.join(web, "icon.svg")).toString("base64")}`;
}

function cleaner(folders, events = []) {
  const hid = { keys: 0, paths: 0 };
  const secrets = store.secrets().filter((s) => s.length > 6).sort((a, b) => b.length - a.length);
  const real = (p) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return p;
    }
  };
  const places = [...new Set([store.home, os.homedir()].flatMap((p) => [p, real(p)]))].filter((p) => p && p.length > 1).sort((a, b) => b.length - a.length);
  const slash = (p) => p.replaceAll("\\", "/");
  const asked = [...new Set(events.flatMap((e) => {
    const p = e.type === "ask" && e.kind === "path" ? e.target : e.type === "tool" && files.includes(e.name) ? e.label : "";
    const at = path.isAbsolute(p || "") && places.find((x) => store.within(x, p));
    if (!at) return [];
    const up = [p];
    while (up.at(-1).length > at.length) up.push(path.dirname(up.at(-1)));
    return up.flatMap((x) => [x, "~" + x.slice(at.length)]).flatMap((x) => [x, slash(x)]);
  }))].filter((p) => p.length > 2).sort((a, b) => b.length - a.length);
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const wipe = (s, p) => s.replace(new RegExp(`${quoted(escRe(p))}|${escRe(p)}${rest}*${stop}`, "g"), () => (hid.paths++, "[path hidden]"));
  const swap = (s, from, to, kind) => {
    const parts = s.split(from);
    hid[kind] += parts.length - 1;
    return parts.join(to);
  };
  const hide = (text) => {
    let s = String(text ?? "");
    for (const k of secrets) s = swap(s, k, "[key hidden]", "keys");
    for (const re of keyish) s = s.replace(re, () => (hid.keys++, "[key hidden]"));
    for (const folder of folders) for (const f of [folder, slash(folder)]) s = swap(s, f, path.basename(folder), "paths");
    for (const p of [...asked, ...places.flatMap((p) => [p, slash(p)])]) s = wipe(s, p);
    return s.replace(homes, () => (hid.paths++, "[path hidden]"));
  };
  return { hide, hid };
}

function askOf(e, hide, opts) {
  return { ...e, target: hide(e.target), reason: hide(e.reason), detail: hide(e.detail), why: opts.output ? hide(e.why) : "" };
}

function thought(e) {
  const secs = e.end ? Math.max(1, Math.round((e.end - e.at) / 1000)) : 0;
  return e.cut ? "Stopped thinking" : secs ? `Thought for ${secs}s` : "Thinking";
}

function item(e, me, hide, opts) {
  if (e.type === "thinking") {
    if (!opts.thinking || !e.text?.trim()) return "";
    return `<details class="ev-think"><summary>${thought(e)}</summary><div class="body md">${md(hide(e.text))}</div></details>`;
  }
  if (e.type === "text") return e.text?.trim() ? `<div class="ev-text md">${md(hide(e.text))}</div>` : "";
  if (e.type === "ask") return askHtml(askOf(e, hide, opts), me);
  if (e.type === "tool") {
    const r = e.status === "done" && e.note ? hide(e.note) : results[e.status] || e.status;
    const out = opts.output && e.output ? `<pre>${esc(hide(e.output))}</pre>` : "";
    return `<details class="ev-tool ${esc(e.status)}"><summary><span class="k">${esc(verbs[e.name] || e.name)}</span><span class="what mono">${esc(hide(e.label))}</span><span class="r">${esc(r)}</span></summary>${out}</details>`;
  }
  if (e.type === "msg") {
    const mine = e.dir !== "out" && e.from === "user";
    const by = e.dir === "out" ? me : e.from;
    const to = e.dir === "out" ? e.to : e.to === "everyone" ? "everyone" : me;
    const name = (n) => (n === "user" ? "You" : n);
    const who = mine ? "You" : `<b>${esc(name(by))}</b> to ${esc(name(to))}`;
    const files = e.files?.length ? `<div class="atts">${e.files.map((f) => `<span>${esc(hide(f.name))}</span>`).join("")}</div>` : "";
    return `<div class="ev-msg ${mine ? "mine" : e.dir === "out" ? "self" : ""}"><div class="who">${who}</div>${e.text ? `<div class="bubble md">${md(hide(said(e)))}</div>` : ""}${files}</div>`;
  }
  if (e.type === "error") return `<div class="ev-error"><b>${esc(hide(e.text))}</b></div>`;
  return e.text ? `<div class="ev-note">${esc(hide(e.text))}</div>` : "";
}

export function page(agent, events, opts = {}) {
  opts = { thinking: opts.thinking !== false, output: opts.output !== false };
  const { hide, hid } = cleaner([agent.folder], events);
  const body = events.map((e) => item(e, agent.name, hide, opts)).filter(Boolean).join("\n");
  const start = events[0]?.at || Date.now();
  const when = new Date(start).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
  const title = `${agent.name} · ${when}`;
  const html = shell(title, `<div class="top"><img src="${icon()}" alt=""><div><h1>${esc(agent.name)}</h1><div class="sub">${esc(hide(agent.model))} · ${esc(when)}</div></div></div>
<div class="feed">
${body}
</div>`);
  return { name: agent.name, html, hidden: hid, at: start };
}

function shell(title, inner) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="generator" content="mun">
<title>${esc(title)}</title>
<style>
${css()}
</style>
</head>
<body>
<div class="wrap">
${inner}
<div class="foot">Made with <a href="${repo}">mun</a></div>
</div>
</body>
</html>
`;
}

export function debate(d, opts = {}) {
  opts = { thinking: opts.thinking !== false, output: opts.output !== false };
  const { hide, hid } = cleaner(d.sides.map((s) => s.folder).filter(Boolean), d.entries.flatMap((e) => e.steps || []));
  const names = Object.fromEntries(d.sides.map((s) => [s.id, s.name]));
  const body = d.entries.map((e) => {
    if (e.kind === "user") return `<div class="ev-msg mine"><div class="who">You</div><div class="bubble md">${md(hide(e.text))}</div></div>`;
    const i = d.sides.findIndex((s) => s.id === e.agentId);
    const steps = e.steps.map((x) => item(x, names[e.agentId], hide, opts)).filter(Boolean).join("\n");
    return `<div class="turn side-${i}">${steps ? `<div class="steps">${steps}</div>` : ""}<div class="ev-msg"><div class="who"><b>${esc(e.by)}</b> · Round ${e.round}</div><div class="bubble md">${md(hide(e.text))}</div></div></div>`;
  }).join("\n");
  const when = new Date(d.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
  const vs = d.sides.map((s) => `<b>${esc(s.name)}</b> ${esc(hide(s.side))}`).join(" vs ");
  const html = shell(`Debate · ${hide(d.question).slice(0, 80)}`, `<div class="top"><img src="${icon()}" alt=""><div><h1>${esc(hide(d.question))}</h1><div class="sub">${vs} · ${esc(when)}</div></div></div>
<div class="feed debate">
${body}
</div>${d.why ? `\n<div class="ev-note">${esc(hide(d.why))}</div>` : ""}`);
  return { name: "Debate", html, hidden: hid, at: d.at };
}

export function plain(text) {
  return String(text ?? "")
    .replace(/```[\w-]*\n?/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`\n]*)`/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/^(\s*)[-*+]\s+/gm, "$1• ")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,!?:;]|$)/gm, "$1$2")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function reel(agent, events, opts = {}) {
  opts = { thinking: opts.thinking !== false, output: opts.output !== false };
  const { hide, hid } = cleaner([agent.folder], events);
  const name = (n) => (n === "user" ? "You" : n);
  const names = (e) => (e.files || []).map((f) => hide(f.name));
  const items = [];
  for (const e of events) {
    if (e.type === "thinking") {
      if (opts.thinking && e.text?.trim()) items.push({ k: "think", head: thought(e), text: plain(hide(e.text)) });
    } else if (e.type === "text") {
      if (e.text?.trim()) items.push({ k: "text", text: plain(hide(e.text)) });
    } else if (e.type === "ask") {
      const { plan, ...p } = askParts(askOf(e, hide, opts));
      items.push({ k: "ask", by: agent.name, ...p, plan: plain(plan) });
    } else if (e.type === "tool") {
      const r = e.status === "done" && e.note ? hide(e.note) : results[e.status] || e.status;
      items.push({ k: "tool", verb: verbs[e.name] || e.name, label: hide(e.label), status: e.status, result: r, out: opts.output && e.output ? hide(e.output) : "" });
    } else if (e.type === "msg") {
      const mine = e.dir !== "out" && e.from === "user";
      if (mine) items.push({ k: "me", text: plain(hide(said(e))), files: names(e) });
      else items.push({ k: "msg", by: name(e.dir === "out" ? agent.name : e.from), to: name(e.dir === "out" ? e.to : e.to === "everyone" ? "everyone" : agent.name), self: e.dir === "out", text: plain(hide(e.text)), files: names(e) });
    } else if (e.type === "error") {
      items.push({ k: "error", text: hide(e.text) });
    } else if (e.text) {
      items.push({ k: "note", text: hide(e.text) });
    }
  }
  return { name: agent.name, model: hide(agent.model), at: events[0]?.at || Date.now(), items, hidden: hid };
}
