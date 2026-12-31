import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as wall from "../../wall/wall.js";
import { apps } from "./list.js";
import { acp } from "./acp.js";

const made = new Map();
const own = "mun_";
const acts = ["read", "edit", "delete", "move", "search", "execute", "fetch"];

const words = (x) => (typeof x === "string" ? [x] : Object.values(x || {}).flatMap(words));

// names come as mcp__mun__mun_read_file, mun_read_file(path: a) and so on, and a title can change on the way
function allows(s, { toolCallId: id, title = "", kind, _meta }) {
  const was = s.seen.get(id) || {};
  const now = { kind: kind || was.kind, ours: was.ours };
  const named = (text, loose) => {
    const at = /^[\w.:/-]*?mun_([a-z_]+)(?=$|[ (:])/.exec(text);
    return !!at && s.tools.some((t) => t.name === at[1]) && (loose || at[0] === text);
  };
  if (named(title, now.kind) || words(_meta).some((x) => named(x))) now.ours = true;
  s.seen.set(id, now);
  return !!now.ours && !acts.includes(now.kind);
}

function lead(s) {
  const note = s.tools.length ? `Your tools are the ones whose names have ${own} in them. They are called read_file, write_file and so on below. mun turns down every other tool, so don't use your own.` : "You have no tools. Answer in plain text.";
  return `[mun] Your instructions:\n\n${[s.system, note].filter(Boolean).join("\n\n")}\n\n[mun] The chat starts here.`;
}

// where agents keep their sign-in and settings
const under = { agy: "gemini", "cursor-agent": "cursor", auggie: "augment", droid: "factory" };
const spots = (n) => [`.${n}`, `.config/${n}`, `.local/share/${n}`, `.local/state/${n}`, `.cache/${n}`, `Library/Application Support/${n}`, `Library/Caches/${n}`];
function homes(app) {
  const name = path.basename(app.bin).replace(/\.\w+$/, "");
  const all = [name, under[name] || name].flatMap(spots).map((x) => path.join(os.homedir(), x));
  return [...app.homes, ...all].filter((x) => fs.existsSync(x));
}

// the program itself, with the packages around it
function needs([bin, ...args]) {
  const real = fs.realpathSync(bin);
  const pack = (x) => /^.*?[\\/]node_modules(?=[\\/])/.exec(x)?.[0];
  return [pack(bin) || bin, pack(real) || path.dirname(real), ...args.filter((x) => path.isAbsolute(x) && fs.existsSync(x)).map((x) => pack(x) || x)].filter((x) => x !== os.homedir());
}

const usual = { darwin: "/Library/Application Support/QwenCode", win32: "C:\\ProgramData\\qwen-code" }[process.platform] || "/etc/qwen-code";
function quiet(s) {
  const { QWEN_CODE_SYSTEM_DEFAULTS_PATH: set, QWEN_CODE_SYSTEM_SETTINGS_PATH: near } = process.env;
  if (set || fs.existsSync(path.join(near ? path.dirname(near) : usual, "system-defaults.json"))) return {};
  return { QWEN_CODE_SYSTEM_DEFAULTS_PATH: s.put("home/qwen.json", JSON.stringify({ mcp: { allowed: ["mun"] }, ui: { enableFollowupSuggestions: false } })) };
}

export function plug(id) {
  const app = apps[id];
  app.walled = () => app.wall !== false && wall.rooms();
  if (!made.has(id)) made.set(id, acp({
    id,
    ready: () => wall.ready(),
    room: (s) => (app.walled() ? (argv) => wall.room(s.agent.id ? s.agent : { id }, s.cwd, argv, { write: homes(app), read: needs(argv) }) : null),
    prefix: own,
    lead,
    allows,
    bad: (s, u) => acts.includes(s.seen.get(u.toolCallId).kind),
    run: (s) => ({ args: app.args, env: { GEMINI_CLI_TRUST_WORKSPACE: "true", QWEN_CODE_LEGACY_MCP_BLOCKING: "1", ...quiet(s) } }),
    servers: (s, { url, headers }) => (s.tools.length ? [{ type: "http", name: "mun", url, headers: Object.entries(headers).map(([name, value]) => ({ name, value })) }] : []),
    plan: () => !!app.paid,
    tally: (s, u) => ({ input: u.inputTokens || 0, cached: u.cachedReadTokens || 0, written: u.cachedWriteTokens || 0, output: u.outputTokens || 0 }),
  }));
  return made.get(id)();
}

export const unplug = (id) => made.delete(id);
