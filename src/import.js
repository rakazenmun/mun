import path from "node:path";
import * as store from "./store.js";
import * as guide from "./guide.js";
import * as mcp from "./mcp.js";
import * as old from "./old.js";
import { git } from "./git.js";
import { clean } from "./bus.js";
import { veil } from "./shown.js";
import * as cursor from "./old/cursor.js";
import * as vscode from "./old/vscode.js";
import { claudeHomes, codexHome, cursorHome, devinHomes, inside, isDir, isFile, projects, roam, textOf, userDir, windsurfHome } from "./old/homes.js";

const MONTH = 30 * 86400000;
const PLACES = 60;
const saved = store.load("import.json", {});
let held = null;

// rules for every project
const filesIn = (dir, end) => inside(dir).filter((it) => !it.isDirectory() && end.test(it.name)).map((it) => path.join(dir, it.name)).sort();

const ruleFiles = {
  cursor: () => filesIn(path.join(cursorHome(), "rules"), /\.mdc?$/),
  claudecode: () => claudeHomes().map((d) => path.join(d, "CLAUDE.md")),
  codex: () => ["AGENTS.override.md", "AGENTS.md"].map((f) => path.join(codexHome(), f)).filter(isFile).slice(0, 1),
  windsurf: () => [path.join(windsurfHome(), "memories", "global_rules.md"), ...devinHomes().flatMap((d) => [path.join(d, "global_rules.md"), ...filesIn(path.join(d, "rules"), /\.md$/)])],
  vscode: () => filesIn(path.join(userDir("Code"), "prompts"), /\.instructions\.md$/),
};

function ruleOf(name, raw) {
  const { body, when, always } = guide.parts(raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n"));
  const all = guide.tidy(veil(clean(when && !always ? `Only for this: ${when}\n\n${body}` : body)));
  const text = guide.cut(all);
  return body && text ? [{ id: store.newId(), name, text, more: text !== all, hid: guide.hides(raw), had: guide.kept(text) }] : [];
}

const rulesOf = (id, own) => [...ruleOf("User Rules", own), ...(ruleFiles[id]?.() || []).flatMap((f) => ruleOf(path.basename(f), textOf(f)))];

// rules in project folders, which mun reads from there when an agent works in one
const spots = [".cursor/rules", ".cursorrules", ".windsurf/rules", ".windsurfrules", ".devin/rules", "AGENTS.md", "CLAUDE.md", "AGENTS.local.md", "CLAUDE.local.md"];

async function placesOf(id) {
  const out = [];
  for (const folder of projects(id)) {
    if (out.length >= PLACES) break;
    const files = spots.flatMap((s) => (isDir(path.join(folder, s)) ? inside(path.join(folder, s)).filter((it) => it.isFile()).map((it) => `${s}/${it.name}`) : isFile(path.join(folder, s)) ? [s] : []));
    if (!files.length) continue;
    const known = await git(folder, "ls-files", "-z", "--", ...spots).then((t) => new Set(t.split("\0")), () => null);
    out.push({ folder, n: files.length, loose: known ? files.filter((f) => !known.has(f)).slice(0, 20) : [] });
  }
  return out;
}

// what mun can't bring
const cant = {
  cursor: ({ rules }) => [
    !rules.some((r) => r.name === "User Rules") && { what: "User Rules", why: "Cursor keeps these in your Cursor account, not on this computer. Copy them from Cursor's settings and add them here.", add: true },
    { what: "Model keys", why: "Add the ones you use on the API Keys page.", at: "keys" },
    isFile(path.join(cursorHome(), "hooks.json")) && { what: "Hooks", why: "mun has nothing like them." },
    isDir(path.join(cursorHome(), "commands")) && { what: "Commands", why: "mun reads commands in a project's .claude/commands folder." },
    isDir(path.join(cursorHome(), "skills")) && { what: "Skills", why: "mun reads the ones in ~/.agents/skills. Copy them there to use them." },
  ],
  claudecode: () => [{ what: "Your sign-in", why: "mun runs the Claude Code on this computer and uses its own sign-in." }],
  codex: () => [{ what: "Your sign-in", why: "mun runs the Codex on this computer and uses its own sign-in." }],
  windsurf: () => [{ what: "Chats and memories", why: "Windsurf saves them in a form only it can read." }],
  vscode: () => [{ what: "Your Copilot plan", why: "mun doesn't work with it." }],
  claude: () => [{ what: "Chats and projects", why: "They're in your Claude account, not on this computer." }],
};

// apps
const list = [
  { id: "cursor", name: "Cursor", keys: "cursor", here: () => cursor.has() },
  { id: "claudecode", name: "Claude Code", here: () => claudeHomes().some(isDir) },
  { id: "codex", name: "Codex", here: () => isDir(codexHome()) },
  { id: "windsurf", name: "Windsurf", keys: "cursor", here: () => [userDir("Windsurf"), windsurfHome(), ...devinHomes()].some(isDir) },
  { id: "vscode", name: "VS Code", keys: "vscode", here: () => vscode.has() },
  { id: "claude", name: "Claude Desktop", here: () => isDir(path.join(roam(), "Claude")) },
];

export const apps = () => list.map(({ id, name, here }) => ({ id, name, here: here(), was: saved[id] || null }));

export async function look(id) {
  const app = list.find((a) => a.id === id);
  if (!app) throw new Error("mun can't import from that app.");
  const got = old.reads.includes(id) ? await old.look(id) : null;
  const chats = got ? got.chats.filter((c) => c.had !== "same") : [];
  const [servers] = mcp.lookAround(id);
  const rules = rulesOf(id, got ? old.personal() : "");
  const about = got?.apps[0];
  const left = [
    ...(about?.left || []).map(({ n, why }) => ({ what: "Chats", n, why })),
    about?.odd && { what: "Chats", n: about.odd, why: "damaged" },
    ...servers.skipped.map((s) => ({ what: s.name, why: s.why })),
    ...servers.bad.map((why) => ({ what: "MCP servers", why })),
    servers.more && { what: "MCP servers", n: servers.more, why: "past the first 100" },
    ...cant[id]({ rules }),
  ].filter(Boolean);
  const recent = chats.filter((c) => c.at > Date.now() - MONTH);
  held = { app, all: chats.map((c) => c.id), month: recent.map((c) => c.id), servers: servers.found, rules, left };
  return { id, name: app.name, chats: { reads: !!got, all: chats.length, month: recent.length, had: got ? got.chats.length - chats.length : 0 }, servers: servers.found, rules, places: await placesOf(id), keys: app.keys || "", left };
}

// bring
const freeName = (name, from) => (guide.view().some((g) => g.yours && g.files.some((f) => f.path === name && f.from !== from)) ? `${name} from ${from}` : name);

export function bring({ app: id, chats, servers = [], rules = [], keys }) {
  if (held?.app.id !== id) throw new Error("This list is old. Go back and look again.");
  const { app, left } = held;
  const names = servers.map((p) => held.servers.find((s) => s.id === p.id)?.name);
  const notes = held.rules.filter((r) => rules.includes(r.id));
  const ids = { all: held.all, month: held.month }[chats] || [];
  if (!ids.length && !servers.length && !notes.length && keys !== true) throw new Error("Pick something first.");
  const own = notes.map((r) => ({ name: freeName(r.name, app.name), from: app.name, text: r.text }));
  if (own.length) guide.keep(own, true);
  if (servers.length) mcp.bring(servers);
  if (own.length) guide.keep(own);
  if (keys === true && app.keys) store.setSettings({ keys: app.keys });
  const came = [
    ids.length && { what: "chats", n: ids.length },
    servers.length && { what: "servers", names, all: names.filter((_, i) => servers[i].all === true) },
    notes.length && { what: "rules", names: notes.map((r) => r.name) },
    keys === true && app.keys && { what: "keys" },
  ].filter(Boolean);
  const more = [
    { all: 0, month: held.all.length - ids.length }[chats] ?? held.all.length,
    held.servers.filter((s) => !s.had && !servers.some((p) => p.id === s.id)).length,
    held.rules.filter((r) => !r.had && !notes.includes(r)).length,
  ];
  const out = { at: Date.now(), came, left: [...left, ...["Chats", "MCP servers", "Rules"].flatMap((what, i) => (more[i] ? [{ what, n: more[i], why: "not ticked" }] : []))] };
  held = null;
  saved[id] = out;
  store.save("import.json", saved);
  if (ids.length) {
    old.bring(ids);
    old.over().then(({ added, bad, why }) => {
      Object.assign(came[0], { n: added, done: true });
      if (bad) out.left.unshift({ what: "Chats", n: bad, why: why || "mun couldn't read them" });
      store.save("import.json", saved);
    });
  }
  return out;
}
