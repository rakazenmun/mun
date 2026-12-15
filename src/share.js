import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as store from "./store.js";
import { md } from "../web/md.js";

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "web");
const repo = "https://github.com/rakazenmun/mun";
const verbs = { list_files: "list", read_file: "read", write_file: "write", edit_file: "edit", delete_file: "delete", run_command: "run", fetch_url: "fetch", web_search: "search", make_agent: "make", open_url: "open", send_message: "message", remember: "remember", forget: "forget", show_plan: "plan" };
const results = { running: "running", waiting: "waiting", done: "done", failed: "failed", denied: "denied" };
const keyish = [/sk-ant-[\w-]{10,}/g, /sk-(?:proj-)?[\w-]{20,}/g, /AIza[\w-]{30,}/g, /gh[pousr]_[A-Za-z0-9]{20,}/g, /github_pat_\w{20,}/g, /xox[abpr]-[\w-]{10,}/g, /\b\d{8,10}:[\w-]{30,}\b/g];
const homeish = /(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\)[^\s"'`<>()\]]+/g;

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
.mine .bubble { background: var(--bubble-me); color: var(--bubble-me-ink); }
.foot { margin-top: 36px; padding-top: 14px; border-top: var(--border-w) solid var(--line); text-align: center; font-size: calc(12.5px * var(--text)); color: var(--ink2); }
.foot a { color: var(--blue); text-decoration: none; font-weight: 600; }
@media (max-width: 600px) { .ev-msg { max-width: 92%; } .ev-tool summary { grid-template-columns: 60px minmax(0, 1fr) auto; } }
`;

function icon() {
  return `data:image/svg+xml;base64,${fs.readFileSync(path.join(web, "icon.svg")).toString("base64")}`;
}

function cleaner(folder) {
  const hid = { keys: 0, paths: 0 };
  const secrets = store.secrets().filter((s) => s.length > 6).sort((a, b) => b.length - a.length);
  const places = [...new Set([store.home, os.homedir()])].filter((p) => p && p.length > 1).sort((a, b) => b.length - a.length);
  const base = path.basename(folder);
  const swap = (s, from, to, kind) => {
    const parts = s.split(from);
    hid[kind] += parts.length - 1;
    return parts.join(to);
  };
  const hide = (text) => {
    let s = String(text ?? "");
    for (const k of secrets) s = swap(s, k, "[key hidden]", "keys");
    for (const re of keyish) s = s.replace(re, () => (hid.keys++, "[key hidden]"));
    for (const f of [folder, folder.replaceAll("\\", "/")]) s = swap(s, f, base, "paths");
    for (const p of places) {
      for (const f of [p, p.replaceAll("\\", "/")]) {
        s = s.replace(new RegExp(f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[^\\s\"'`<>()\\]]*", "g"), () => (hid.paths++, "[path hidden]"));
      }
    }
    return s.replace(homeish, () => (hid.paths++, "[path hidden]"));
  };
  return { hide, hid };
}

function item(e, me, hide, opts) {
  if (e.type === "thinking") {
    if (!opts.thinking || !e.text?.trim()) return "";
    const secs = e.end ? Math.max(1, Math.round((e.end - e.at) / 1000)) : 0;
    return `<details class="ev-think"><summary>${e.cut ? "Stopped thinking" : secs ? `Thought for ${secs}s` : "Thinking"}</summary><div class="body md">${md(hide(e.text))}</div></details>`;
  }
  if (e.type === "text") return e.text?.trim() ? `<div class="ev-text md">${md(hide(e.text))}</div>` : "";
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
    return `<div class="ev-msg ${mine ? "mine" : e.dir === "out" ? "self" : ""}"><div class="who">${who}</div>${e.text ? `<div class="bubble md">${md(hide(e.text))}</div>` : ""}${files}</div>`;
  }
  if (e.type === "error") return `<div class="ev-error"><b>${esc(hide(e.text))}</b></div>`;
  return e.text ? `<div class="ev-note">${esc(hide(e.text))}</div>` : "";
}

export function page(agent, events, opts = {}) {
  opts = { thinking: opts.thinking !== false, output: opts.output !== false };
  const { hide, hid } = cleaner(agent.folder);
  const body = events.map((e) => item(e, agent.name, hide, opts)).filter(Boolean).join("\n");
  const start = events[0]?.at || Date.now();
  const when = new Date(start).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
  const title = `${agent.name} · ${when}`;
  const html = `<!doctype html>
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
<div class="top"><img src="${icon()}" alt=""><div><h1>${esc(agent.name)}</h1><div class="sub">${esc(hide(agent.model))} · ${esc(when)}</div></div></div>
<div class="feed">
${body}
</div>
<div class="foot">Made with <a href="${repo}">mun</a></div>
</div>
</body>
</html>
`;
  return { name: agent.name, html, hidden: hid, at: start };
}
