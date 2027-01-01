import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as store from "./store.js";
import * as box from "./box.js";
import * as local from "./local.js";
import { cleaner } from "./share.js";
import { plain } from "./hide.js";
import { cleanWith, lines } from "./log.js";
import { names } from "./errors.js";
import { roots } from "./roots.js";
import { apps } from "./clis.js";
import { machine, most, recent } from "./machine.js";
import { user } from "./who.js";

const root = fileURLToPath(new URL("..", import.meta.url));

// clean
const KEEP = "\u2060home\u2060";
const known = /(^|\.)(github\.com|githubusercontent\.com|ollama\.com|docker\.io|docker\.com|anthropic\.com|openai\.com|googleapis\.com|openrouter\.ai|debian\.org|ubuntu\.com|microsoft\.com)$|^localhost$|^127\.0\.0\.1$|^0\.0\.0\.0$/i;
const files = /\.(c?js|mjs|jsonl?|txt|log|exe|sock|ya?ml|t?gz|zip|zst|dmg|service|slice|scope|image)$/i;
const system = /^\/(usr|bin|sbin|opt|lib|dev|proc|sys|run|etc|api|Applications\/mun\.app)(\/|$)|^[a-z]:\\(Program Files|Windows)/i;
const folders = ["lima", "ollama", "models", "desktop"];

const ours = (h) => h.toLowerCase().split(".").every((w) => plain.has(w) || /^\d{1,3}$/.test(w));
const real = (p) => (fs.existsSync(p) ? fs.realpathSync(p) : p);
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const host = (url) => (url && URL.canParse(url) ? new URL(url).hostname : "");

function people() {
  const bots = Object.values(store.load("bridge.json", {}));
  const mcp = store.load("mcp.json", []);
  const own = [...store.listAgents().map((a) => a.name), ...store.listProjects().map((p) => p.name).filter((n) => n !== "Main"), ...store.listTemplates().map((t) => t.name)];
  const keys = store.listKeys();
  const labels = keys.map((k) => k.label).filter((l) => !["Local", "Test", ...Object.values(names)].includes(l));
  const hosts = [...keys.map((k) => host(k.url)), ...mcp.map((s) => host(s.url))].filter((h) => h && !known.test(h));
  const plugins = Object.entries(store.load("plugins.json", {})).filter(([, p]) => p.from !== "built in").map(([id]) => id);
  return [...own, ...labels, ...hosts, ...plugins, ...mcp.map((s) => s.name), ...bots.flatMap((b) => [b.owner, b.bot]), user(), os.hostname()].filter((n) => String(n || "").length > 1).map(String).sort((a, b) => b.length - a.length);
}

function homePath(m) {
  const [first] = m.slice(KEEP.length).split(/[\\/]/).filter(Boolean);
  if (!first) return "~/.mun";
  return folders.includes(first) || files.test(m) && !/[\\/].*[\\/]/.test(m.slice(KEEP.length)) ? "~/.mun" + m.slice(KEEP.length) : `~/.mun/${/^[\w-]+$/.test(first) ? first : "[hidden]"}`;
}

const short = (s) => (s.length > 4000 ? s.slice(0, 4000).replace(/\S*$/, "…") : s);

export function clean(text) {
  let s = short(String(text ?? "")).replaceAll("[path hidden]", "\u2060path\u2060");
  for (const f of store.listAgents().flatMap((a) => roots(a).map((r) => r.folder)).sort((a, b) => b.length - a.length)) for (const p of [f, f.replaceAll("\\", "/")]) if (!store.within(store.home, f)) s = s.replaceAll(p, "[folder]");
  for (const p of [store.home, real(store.home)]) for (const q of [p, p.replaceAll("\\", "/")]) s = s.replaceAll(q, KEEP);
  s = cleaner([]).hide(s.replaceAll("~/.mun", KEEP));
  s = s.replace(/\b[a-z][a-z+]{1,9}:\/\/[^\s"'`<>)\]]+/gi, (u) => (known.test(host(u)) ? `https://${host(u)}` : "[address hidden]"));
  s = s.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+(?::\S+)?/g, "[address hidden]");
  s = s.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, (ip) => (/^(127\.|0\.0\.0\.0)/.test(ip) ? ip : "[address hidden]"));
  s = s.replace(/(?<![\w/-])(?:[a-z0-9-]+\.)+[a-z]{2,}\b(?![\w.]* is not (?:a |defined|iterable))/gi, (h) => (known.test(h) || files.test(h) || ours(h) ? h : "[address hidden]"));
  s = s.replace(/(?<![\w.~:/\]\u2060-])\/[^\s"'`,;()<>[\]]+|(?<!\w)[a-z]:\\[^\s"'`]+|\\\\[^\s"'`]+/gi, (p) => (system.test(p) ? p : "[path hidden]"));
  for (const n of people()) s = s.replace(new RegExp(`(?<![\\p{L}\\p{N}_])${escRe(n)}(?![\\p{L}\\p{N}_])`, "giu"), "[name]");
  s = s.replace(new RegExp(`${KEEP}[^\\s"'\`,;()<>]*`, "g"), homePath);
  return s.replaceAll("\u2060path\u2060", "[path hidden]");
}

cleanWith(clean);

// facts
function boxes() {
  const b = box.info();
  if (!b.on) return "off";
  const bad = Object.values(b.screens).filter((x) => x.stage === "error").length;
  return [`on, ${b.status}, internet ${box.online() ? "on" : "off"}`, clean(b.error), bad && `${bad} screen${bad === 1 ? "" : "s"} with an error`].filter(Boolean).join(". ").replaceAll("..", ".");
}

function services() {
  const used = new Set(store.listAgents().map((a) => store.getKey(a.keyId)?.provider).filter(Boolean));
  const all = [...used].map((p) => names[p] || (p === "custom" ? "a custom server" : p === "test" ? "the test model" : apps[p] ? "an added agent" : "a plugin's model"));
  return [...new Set(all)].join(", ") || "none yet";
}

export function report(version) {
  const l = local.info();
  const on = Object.values(store.load("plugins.json", {})).filter((p) => p.on);
  return `${[
    ...machine(version),
    `Boxes: ${boxes()}`,
    `Models from: ${services()}`,
    `Ollama: ${[l.status, clean(l.error)].filter(Boolean).join(". ")}`,
    `Plugins: ${on.length} on, ${on.filter((p) => p.from !== "built in").length} added by you`,
    `MCP servers: ${store.load("mcp.json", []).length}`,
  ].join("\n")}\n\n${recent(lines())}`;
}

export function page(version) {
  const data = { version, text: report(version), max: most };
  return fs.readFileSync(path.join(root, "web", "report.html"), "utf8").replace("null</script>", () => `${JSON.stringify(data).replaceAll("<", "\\u003c")}</script>`);
}
