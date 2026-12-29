import { shade, md as mark } from "./md.js";
import { checkOn, testOn } from "./goal.js";
import { app, goalOf, here, names } from "./state.js";
import { plain } from "./plain.js";
export { plain };

export const $ = (sel, root = document) => root.querySelector(sel);
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const aria = (text) => `aria-label="${esc(text)}"`;
export const many = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`;
export const nick = (n) => (n === "user" ? "You" : n === "everyone" ? "everyone" : n);
export const bytes = (n) => (n < 1e3 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1e3)} KB` : `${(n / 1e6).toFixed(1)} MB`);
export const gbs = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + " GB" : Math.round(n / 1e6) + " MB");

// money
export function money(n) {
  if (!n) return "$0";
  return n < 0.01 ? "<$0.01" : "$" + n.toFixed(n < 10 ? 2 : 0);
}

export const spentText = (u) => (u.priced !== false ? money(u.cost) : u.cost ? `~${money(u.cost)}`.replace("~<", "<") : "Price unknown");

export const worth = (s) => `~${money((s.cost || 0) + (s.worth || 0))}`.replace("~<", "<");

export const total = (list, cap) => {
  const on = list.map((a) => a.spent).filter(Boolean);
  if (cap && on.some((s) => s.worth)) return worth({ cost: on.reduce((n, s) => n + (s.cost || 0) + (s.worth || 0), 0) });
  return spentText({ cost: on.reduce((n, s) => n + (s.cost || 0), 0) || 0, priced: on.every((s) => s.priced !== false || !s.cost) });
};

export function kilo(n) {
  return n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(n);
}

export function planned(x, spent) {
  const c = app.clis[x.keyId] || app.clis[x.id] || app.clis[x.provider];
  return x.provider === "chatgpt" || (!!c && c.plan !== false && !spent?.cost);
}
export const isFree = (x) => ["ollama", "lmstudio"].includes(x.provider) || !!x.free;

export function spentLine(a) {
  const s = a.spent;
  if (!s || !(s.input + s.output)) return "Nothing spent yet";
  const free = isFree(a);
  return `${planned(a, s) ? `In your plan${a.cap ? ` · ${worth(s)} of ${money(a.cap)}` : ""}` : free ? "Free" : spentText(s) + (a.cap ? ` of ${money(a.cap)}` : "")} · ${kilo(s.input + s.output)} tokens`;
}

// time
export function span(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : m ? `${m}m ${s % 60}s` : `${s}s`;
}

export const left = (until) => `<span data-until="${until}">${span(until - Date.now())}</span>`;

export function since(at) {
  const s = Math.round((Date.now() - at) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return new Date(at).toLocaleDateString();
}

export const day = (at) => new Date(at).toLocaleDateString("sv");

export const date = (at) => new Date(at).toLocaleDateString([], { month: "short", day: "numeric", ...(new Date(at).getFullYear() !== new Date().getFullYear() && { year: "numeric" }) });
export const clock = (at) => new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
export const ago = (at) => `<span data-at="${at}" title="${esc(clock(at))}">${since(at)}</span>`;

// agents
export const words = { idle: "Idle", working: "Working", waiting: "Waiting on you", paused: "Paused", error: "Error", limit: "Waiting", budget: "Over budget", testing: "Testing", checking: "Being checked" };
const rests = { new: "New", passed: "Done", said: "Answered", empty: "No changes", asked: "Asked you", check: "Check its test", undone: "Not done", stopped: "Stopped" };
export const thinks = { off: "Off", low: "Low", medium: "Medium", high: "High" };
export const doing = (a) => (a.status !== "idle" ? a.status : checkOn(goalOf(a.id)) ? "checking" : testOn(goalOf(a.id)) ? "testing" : goalOf(a.id)?.state === "ask" ? "waiting" : a.status);
export const rest = (a) => (doing(a) === "idle" && !a.paused && rests[a.ended] ? a.ended : "");
export const dotOf = (a) => `${doing(a)}${rest(a) ? ` end-${rest(a)}` : ""}`;
export const wordOf = (a) => rests[rest(a)] || words[doing(a)] || a.status;
export const statusPill = (a) => `<span class="pill ${doing(a)}"><span class="dot ${dotOf(a)}"></span>${wordOf(a)}${a.status === "limit" && a.until ? ` · ${left(a.until)}` : ""}</span>`;
export const pill = (s, until) => `<span class="pill ${s}"><span class="dot ${s}"></span>${words[s] || s}${s === "limit" && until ? ` · ${left(until)}` : ""}</span>`;

export function controls(a, small) {
  const now = doing(a);
  const busy = ["working", "waiting", "paused", "testing", "checking"].includes(now) || a.paused;
  const cls = small ? "btn small" : "btn";
  if (a.status === "limit") return `<button class="${cls}" data-act="stop" data-id="${a.id}" ${aria(`Stop Waiting ${a.name}`)}>Stop Waiting</button>`;
  if (a.cut && !busy) return `<button class="${cls}" data-act="resume" data-id="${a.id}" ${aria(`Resume ${a.name}`)}>Resume</button>`;
  if (!busy) return "";
  return `${a.status === "idle" && !a.paused ? "" : a.paused ? `<button class="${cls}" data-act="resume" data-id="${a.id}" ${aria(`Resume ${a.name}`)}>Resume</button>` : `<button class="${cls}" data-act="pause" data-id="${a.id}" ${aria(`Pause ${a.name}`)}>Pause</button>`}<button class="${cls}" data-act="stop" data-id="${a.id}" ${aria(`Stop ${a.name}`)}>Stop</button>`;
}

export function allControls(list) {
  const busy = list.filter((a) => ["working", "waiting", "paused", "limit", "testing", "checking"].includes(doing(a)) || a.paused);
  if (!busy.length) return list.some((a) => a.cut) ? `<button class="btn" data-act="all" data-do="resume">Resume All</button>` : "";
  const paused = busy.every((a) => a.paused);
  return `<button class="btn" data-act="all" data-do="${paused ? "resume" : "pause"}">${paused ? "Resume All" : "Pause All"}</button><button class="btn" data-act="all" data-do="stop">Stop All</button>`;
}

// "message to you" said nothing about what the agent wrote
export function lastOf(a) {
  const to = /^message to (.+)$/.exec(a.last || "")?.[1];
  const m = to && app.chat.findLast((m) => m.from === a.name && (m.project || "main") === (a.project || "main") && nick(m.to).toLowerCase() === to.toLowerCase());
  if (!m?.text) return a.last || a.role || "No activity yet";
  return `${to === "you" ? "" : `To ${to}: `}${plain(m.text).slice(0, 200)}`;
}

export const tint = (n) => (here("agents").some((a) => a.name === n) ? shade(n) : "");
export const keyName = (k) => (k.app || k.label === names[k.provider] ? esc(k.label) : `${esc(k.label)} · ${names[k.provider]}`);
export const keyLinks = () => `<button type="button" class="link" data-act="add-key">Add API Key</button>${app.keys.some((k) => k.provider === "chatgpt") ? "" : ` · <button type="button" class="link" data-act="chatgpt">Sign in with ChatGPT</button>`}`;

// messages
const host = (url) => (URL.canParse(url) ? new URL(url).host : "");
const own = {
  link: (html, to) => `<span class="to-file" data-to="${esc(to)}">${html}</span>`,
  pic: (alt, to) => {
    if (!/^https?:/i.test(to)) return `<span class="pic-in" data-to="${esc(to)}">${esc(alt || to)}</span>`;
    if (!host(to)) return esc(alt || to);
    return app.open.has(`pic ${to}`) ? farPic(to, alt) : `<button class="far-pic" data-act="far-pic" data-url="${esc(to)}" data-alt="${esc(alt)}" title="${esc(to)}">${alt ? `<b>${esc(alt)}</b> ` : ""}Show picture from ${esc(host(to))}</button>`;
  },
};
export const farPic = (url, alt) => `<img class="pic" src="${esc(url)}" alt="${esc(alt)}" title="${esc(url)}" referrerpolicy="no-referrer">`;
export const md = (text) => mark(text, here("agents").map((a) => a.name), own);
export const long = (t) => String(t).split("\n").length > 12 || String(t).length > 1400;

export function bubble(text, k, draw = md) {
  if (!long(text)) return `<div class="bubble md">${draw(text)}</div>`;
  const open = app.open.has(k);
  return `<div class="bubble md long ${open ? "open" : ""}">${draw(text)}</div><button class="link more" data-act="more" data-k="${esc(k)}" aria-expanded="${open}">${open ? "Show less" : "Show more"}</button>`;
}

// files
export const src = (id) => `/api/uploads/${id}?files=${app.pass}`;
export const fileUrl = (of, path) => `/api/agents/${of}/file?path=${encodeURIComponent(path)}&files=${app.pass}`;
export const isPic = (f) => f.image || /\.(png|jpe?g|gif|webp|avif|bmp|ico|svg)$/i.test(f.name);
const spot = (f) => (f.path && f.of ? `data-of="${f.of}" data-path="${esc(f.path)}"` : `data-id="${f.id}"`) + ` data-name="${esc(f.name)}"`;
const arrow = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v8M4.5 7L8 10.5 11.5 7M3 13.5h10"/></svg>`;
export const getButton = (f, text) => `<button type="button" class="${text ? "btn" : "get"}" data-act="download" ${spot(f)} ${text ? "" : `title="Download" ${aria(`Download ${f.name}`)}`}>${text || arrow}</button>`;
export const pic = (f, alt = f.name) => `<span class="att pic-of" ${f.path && f.of ? `data-path="${esc(f.path)}"` : ""}><button class="shot" data-act="view" ${spot(f)} title="${esc(f.name)}"><img class="pic" src="${esc(f.path && f.of ? fileUrl(f.of, f.path) : src(f.id))}" alt="${esc(alt)}"></button>${getButton(f)}</span>`;

export function filesOf(list = []) {
  if (!list.length) return "";
  return `<div class="atts">${list.map(({ id, name, size, image }) => (image ? pic({ id, name }) : `<span class="att"><button class="doc" data-act="open-doc" data-id="${id}" data-name="${esc(name)}" title="Open ${esc(name)}">${esc(name)} <span class="muted">${bytes(size)}</span></button>${getButton({ id, name })}</span>`)).join("")}</div>`;
}

export const ruleText = (t) => esc(t).replace(/`([^`]+)`/g, `<span class="mono">$1</span>`);
export const found = (x, q) => !q || JSON.stringify(x).toLowerCase().includes(q);
