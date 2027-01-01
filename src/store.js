import { tried } from "./tried.js";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import "./procs.js";
import { after, folder, home, move, put, drop, add, firm, unspare, read, write, kept, text, wasHurt, short } from "./files.js";
import { runs } from "./checks.js";
import { viewer } from "./viewer.js";
import { apps, put as putApp } from "./providers/apps/list.js";

export { after, ahead, behind, landed, saved, text } from "./files.js";
export { folder, home, move, put, drop, add, firm, unspare, read, write, wasHurt };
const boxes = path.join(home, "sandboxes");

if (!fs.statSync(home, { throwIfNoEntry: false })?.isDirectory()) throw Object.assign(new Error(fs.existsSync(home) ? `There's a file at ${short(home)}, where mun keeps its folder. Move that file, then open mun again.` : `mun can't make its folder at ${short(home)}. If that's on another drive, plug it in, then open mun again.`), { code: "unread", title: "mun can't start" });

// a power cut can leave zeros where the last lines were
export const rows = (text) => text.split(/[\n\0]+/).filter(Boolean).flatMap((l) => {
  try {
    const x = JSON.parse(l);
    return x && typeof x === "object" ? [x] : [];
  } catch {
    return [];
  }
});

// logs only ever grew, and mun reads them whole
const FAT = 20e6;

export function thin(file, lines) {
  if ((fs.statSync(file, { throwIfNoEntry: false })?.size || 0) < FAT) return;
  put(file, fs.readFileSync(file, "utf8").split("\n").filter(Boolean).slice(-lines).join("\n") + "\n");
}

// these change with every step and mun can do without them
const busy = ["usage.json", "commands.json", "box-jobs.json", "left.json", "remotes.json"];
const quick = busy.slice(1);

export function load(name, fallback) {
  const file = path.join(home, name);
  return quick.includes(name) ? read(file, fallback) : kept(file, fallback);
}

export function save(name, data, mode = 0o600) {
  const keep = !busy.includes(name);
  return put(path.join(home, name), JSON.stringify(data, null, 2), { mode, sure: keep, keep });
}

export function within(base, p) {
  const rel = path.relative(base, p);
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
}

export function native(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
}

export const sameDir = (a, b) => a === b || native(a) === native(b);

const mark = (p) => {
  const s = fs.statSync(p, { bigint: true, throwIfNoEntry: false });
  return s && `${s.dev} ${s.ino}`;
};

// one folder can have many spellings on a mac or windows
export function under(base, p) {
  if (within(base, p)) return true;
  const want = mark(base);
  for (let at = p; want; at = path.dirname(at)) {
    if (mark(at) === want) return true;
    if (path.dirname(at) === at) break;
  }
  return false;
}

// home
export function mine(folder) {
  if (under(home, folder)) return () => false;
  const name = path.basename(home).toLowerCase();
  return (p) => path.basename(p).toLowerCase() === name && under(home, p);
}

export const newId = () => crypto.randomBytes(6).toString("hex");

const news = path.join(home, "chat-new.jsonl");
let added = 0;

const projects = load("projects.json", [{ id: "main", name: "Main", added: 0 }]);
const state = {
  keys: load("keys.json", []),
  agents: load("agents.json", []),
  rules: load("rules.json", {}),
  schedules: load("schedules.json", []),
  triggers: load("triggers.json", []),
  usage: load("usage.json", {}),
  apps: load("apps.json", []),
  chat: loadChat(),
  tasks: load("tasks.json", []),
  templates: load("templates.json", []),
  settings: load("settings.json", {}),
  projects,
};

export const inProject = (x, id) => (x.project || "main") === id;

// projects
export function listProjects() {
  return state.projects;
}

export function getProject(id) {
  return state.projects.find((p) => p.id === id);
}

export function current() {
  return [viewer().project, state.settings.project].find((id) => getProject(id)) || state.projects[0].id;
}

export function openProject(id) {
  viewer().project = id;
  setSettings({ project: id });
}

export function addProject(name) {
  const p = { id: newId(), name, added: Date.now() };
  state.projects.push(p);
  save("projects.json", state.projects);
  return p;
}

export function setProject(id, patch) {
  const p = getProject(id);
  Object.assign(p, patch);
  save("projects.json", state.projects);
  return p;
}

export function removeProject(id) {
  state.projects = state.projects.filter((p) => p.id !== id);
  state.chat = state.chat.filter((m) => !inProject(m, id));
  state.tasks = state.tasks.filter((t) => !inProject(t, id));
  save("projects.json", state.projects);
  fold();
  save("tasks.json", state.tasks);
}

// keys
const local = { id: "local", provider: "ollama", label: "Local", local: true };
const free = { id: "test", provider: "test", label: "Test", fixed: true };
const lent = [];
for (const x of state.apps) putApp(x);
const ran = () => Object.entries(apps).map(([id, a]) => ({ id, provider: id, label: a.name, app: true, ...(a.other && { other: true }) }));

export function addApp(x) {
  state.apps.push({ id: newId(), ...x });
  save("apps.json", state.apps);
  putApp(state.apps.at(-1));
  return state.apps.at(-1).id;
}

export function removeApp(id) {
  state.apps = state.apps.filter((x) => x.id !== id);
  save("apps.json", state.apps);
  delete apps[id];
}

export function listKeys() {
  return [local, ...(process.env.MUN_TEST_MODEL ? [free] : []), ...state.keys.filter((k) => !k.app), ...lent, ...ran().flatMap((x) => [x, ...state.keys.filter((k) => k.app && k.provider === x.id)])].map(({ secret, ...k }) => ({ ...k, hint: secret ? "…" + (secret.length > 9 ? secret.slice(-4) : "") : "", usage: usage(k.id) }));
}

export function getKey(id) {
  if (id === "local") return local;
  if (id === "test" && process.env.MUN_TEST_MODEL) return free;
  return ran().find((k) => k.id === id) || state.keys.find((k) => k.id === id) || lent.find((k) => k.id === id);
}

export function lend(key) {
  lent.push(key);
}

export function addKey({ provider, label, secret, url, free }) {
  const key = { id: newId(), provider, label: label || provider, secret: String(secret || "").trim(), added: Date.now() };
  if (url) key.url = url;
  if (free) key.free = true;
  state.keys.push(key);
  save("keys.json", state.keys);
  return key.id;
}

export function addAccount({ provider, label, dir }) {
  const key = { id: newId(), provider, label, app: true, dir, added: Date.now() };
  state.keys.push(key);
  save("keys.json", state.keys);
  return key;
}

export function putKey(fields) {
  let key = state.keys.find((k) => k.provider === fields.provider && k.account === fields.account);
  if (!key) state.keys.push((key = { id: newId(), added: Date.now() }));
  Object.assign(key, fields);
  save("keys.json", state.keys);
  return key;
}

export function removeKey(id) {
  state.keys = state.keys.filter((k) => k.id !== id);
  save("keys.json", state.keys);
}

const today = () => new Date().toDateString();

function usage(keyId) {
  const u = state.usage[keyId] || { input: 0, output: 0 };
  return { input: u.input, cached: u.cached || 0, output: u.output, cost: u.cost || 0, priced: u.priced !== false, requests: u.requests || 0, today: u.day === today() ? u.today : 0 };
}

export function addUsage(keyId, add, count = true) {
  const u = (state.usage[keyId] ||= { input: 0, output: 0 });
  u.input += add.input || 0;
  u.cached = (u.cached || 0) + (add.cached || 0);
  u.output += add.output || 0;
  if (add.guess) u.priced = false;
  u.cost = (u.cost || 0) + add.cost;
  if (count) {
    if (u.day !== today()) [u.day, u.today] = [today(), 0];
    u.today++;
    u.requests = (u.requests || 0) + 1;
  }
  save("usage.json", state.usage);
  return usage(keyId);
}

// uploads
const uploads = folder(path.join(home, "uploads"));
export const pics = ["image/png", "image/jpeg", "image/gif", "image/webp"];

// a long name lost its end, and a Word file with no .docx couldn't be read
function fitName(name) {
  const ext = path.extname(name).slice(0, 20);
  return name.length > 120 ? name.slice(0, 120 - ext.length).toWellFormed() + ext : name;
}

const starts = [["image/png", "89504e47"], ["image/jpeg", "ffd8ff"], ["image/gif", "474946"], ["image/webp", "52494646"]];

// a picture saved under another kind's name is turned down, and an iPhone's own kind is too
function really(bytes, type) {
  if (!pics.includes(type)) return type;
  if (bytes.subarray(4, 8).toString() === "ftyp") return "image/heic";
  const head = bytes.subarray(0, 12).toString("hex");
  return starts.find(([t, h]) => head.startsWith(h) && (t !== "image/webp" || bytes.subarray(8, 12).toString() === "WEBP"))?.[0] || type;
}

export function addUpload({ name, type, data }) {
  const bytes = Buffer.from(String(data || ""), "base64");
  const file = { id: newId(), name: fitName(path.basename(String(name || "file")).replace(/\s+/g, " ")) || "file", type: really(bytes, String(type || "application/octet-stream")), size: bytes.length };
  file.image = pics.includes(file.type);
  if (!bytes.length) throw new Error(`${file.name} is empty.`);
  if (file.image && bytes.length > 5e6) throw new Error(`${file.name} is ${(bytes.length / 1e6).toFixed(1)} MB. Images can be up to 5 MB.`);
  if (bytes.length > 20e6) throw new Error(`${file.name} is ${(bytes.length / 1e6).toFixed(1)} MB. Files can be up to 20 MB.`);
  folder(uploads);
  write(path.join(uploads, file.id), bytes, 0o600, true);
  write(path.join(uploads, file.id + ".json"), JSON.stringify(file), 0o600, true);
  return file;
}

export function getUpload(id) {
  if (!/^\w+$/.test(id)) return null;
  const file = path.join(uploads, id);
  try {
    return fs.existsSync(file) ? { ...JSON.parse(fs.readFileSync(`${file}.json`, "utf8")), file } : null;
  } catch {
    return null;
  }
}

// router
export function addRoute(entry) {
  add(path.join(home, "router.jsonl"), JSON.stringify(entry) + "\n");
  thin(path.join(home, "router.jsonl"), 500);
}

export function listRoutes() {
  try {
    return rows(fs.readFileSync(path.join(home, "router.jsonl"), "utf8")).slice(-500);
  } catch {
    return [];
  }
}

// settings
export function settings() {
  return state.settings;
}

export function setSettings(patch) {
  Object.assign(state.settings, patch);
  save("settings.json", state.settings);
  return state.settings;
}

const more = {};

export function hide(kind, list) {
  more[kind] = list;
}

export function secrets() {
  const creds = Object.values(load("chatgpt.json", {}).creds || {});
  const bridge = Object.values(load("bridge.json", {})).map((b) => b.token);
  return [...[...state.keys, ...lent].map((k) => k.secret), ...creds.flatMap((c) => [c.access, c.refresh, c.idToken]), ...bridge, load("github.json", {}).token, ...load("hosts.json", []).map((h) => h.token), ...Object.values(load("trackers.json", {})).map((t) => t.token), ...state.triggers.flatMap((t) => [t.token, t.secret]), ...Object.values(more).flat()].filter(Boolean);
}

// agents
export function listAgents() {
  return state.agents;
}

// the ones in the archive still own their folders, so only what runs agents leaves them out
export const live = () => state.agents.filter((a) => !a.archived);
export const shelf = () => state.agents.filter((a) => a.archived);

export function getAgentData(id) {
  return state.agents.find((a) => a.id === id);
}

function slug(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "agent";
}

export function place(folder) {
  const full = String(folder).trim().replace(/^~(?=$|[\\/])/, os.homedir());
  if (!path.isAbsolute(full)) throw new Error("Pick a full folder path, like ~/work or /Users/you/work.");
  fs.mkdirSync(full, { recursive: true });
  return fs.realpathSync(full);
}

export function addAgent({ keyId, name, model, cheap, role, folder, full, think, cap, screen, plan, mcp, mcpOff, project = "main" }) {
  const id = newId();
  if (!folder?.trim()) {
    const base = slug(name);
    const box = project === "main" ? boxes : path.join(boxes, slug(getProject(project).name));
    folder = path.join(box, base);
    let n = 2;
    while (fs.existsSync(folder)) folder = path.join(box, `${base}-${n++}`);
  }
  const agent = { id, keyId, name: name.trim(), model, cheap: String(cheap || "").trim(), role: role || "", folder: place(folder), full: full === true, think: ["off", "low", "medium", "high"].includes(think) ? think : tried[model]?.think || "medium", cap: Number(cap) > 0 ? Number(cap) : 0, screen: screen === true, plan: plan === true, mcp: Array.isArray(mcp) ? mcp.map(String) : [], ...(Array.isArray(mcpOff) && mcpOff.length && { mcpOff: mcpOff.map(String) }), project, added: Date.now() };
  state.agents.push(agent);
  save("agents.json", state.agents);
  return agent;
}

export function updateAgent(id, patch) {
  const a = getAgentData(id);
  Object.assign(a, patch);
  save("agents.json", state.agents);
  return a;
}

// the first one leads when no one else does, so it can't be another one after a restart
export function last(id) {
  state.agents = [...state.agents.filter((a) => a.id !== id), getAgentData(id)];
  save("agents.json", state.agents);
}

export function removeAgent(id) {
  state.agents = state.agents.filter((a) => a.id !== id);
  delete state.rules[id];
  state.schedules = state.schedules.filter((s) => s.agentId !== id);
  save("schedules.json", state.schedules);
  state.triggers = state.triggers.filter((t) => t.agentId !== id);
  save("triggers.json", state.triggers);
  save("agents.json", state.agents);
  save("rules.json", state.rules);
}

// templates
export function listTemplates() {
  return state.templates;
}

export function addTemplate(agent, name) {
  const t = { id: newId(), name, keyId: agent.keyId, model: agent.model, role: agent.role, full: agent.full, think: agent.think, folder: [boxes, fs.realpathSync(boxes)].some((b) => agent.folder.startsWith(b + path.sep)) ? "" : agent.folder, added: Date.now() };
  state.templates.push(t);
  save("templates.json", state.templates);
  return t;
}

export function removeTemplate(id) {
  state.templates = state.templates.filter((t) => t.id !== id);
  save("templates.json", state.templates);
}

export function agentDir(id) {
  const dir = path.join(home, "agents", id);
  try {
    if (fs.existsSync(home)) fs.mkdirSync(dir, { recursive: true });
  } catch {}
  return dir;
}

// rules
export function rulesFor(id) {
  return state.rules[id] || [];
}

const folderOf = (a, name) => (name ? a?.more?.find((m) => m.name === name) : a)?.folder;
const meant = (id, rule) => (rule.kind === "command" ? runs(folderOf(getAgentData(id), rule.repo) || home, rule.target) : undefined);

export function addRule(id, rule) {
  const list = (state.rules[id] ||= []);
  const old = !rule.by && list.find((r) => ["kind", "target", "act", "repo"].every((k) => r[k] === rule[k]));
  if (!old) list.push(rule);
  else if (!rule.walled) delete old.walled;
  if (old && rule.saw) old.saw = true;
  (old || rule).runs = rule.runs ?? meant(id, rule);
  save("rules.json", state.rules);
}

const early = Object.entries(state.rules).flatMap(([id, list]) => list.filter((r) => !r.runs && meant(id, r)).map((r) => (r.runs = meant(id, r))));
if (early.length) save("rules.json", state.rules);

export function removeRule(id, index) {
  state.rules[id]?.splice(index, 1);
  save("rules.json", state.rules);
}

export function dropRules(id, fn) {
  state.rules[id] = rulesFor(id).filter((r) => !fn(r));
  save("rules.json", state.rules);
}

// triggers
export function listTriggers() {
  return state.triggers;
}

export function saveTriggers(list) {
  state.triggers = list;
  save("triggers.json", list);
}

// schedules
export function listSchedules() {
  return state.schedules;
}

export function saveSchedules(list) {
  state.schedules = list;
  save("schedules.json", list);
}

// chat
export function chatLog() {
  return state.chat;
}

function loadChat() {
  const list = load("chat.json", []);
  const had = new Set(list.map((m) => m.id));
  const all = rows(text(news) || "");
  const cut = new Set(all.flatMap((m) => m.cut || []));
  // a project deleted right before a crash can still have some in there
  const more = all.filter((m) => m.id && !had.has(m.id) && projects.some((p) => p.id === (m.project || "main")));
  added = more.length + cut.size;
  return added ? [...list, ...more].filter((m) => !cut.has(m.id)).sort((a, b) => a.at - b.at) : list;
}

function fold() {
  clearTimeout(resting);
  resting = null;
  // a delete works on a full disk, and then the new messages were in neither file
  if (save("chat.json", state.chat)) return;
  added = 0;
  // what came in since is only in the journal, so then the next one takes it out
  after("chat", () => added || drop(news));
}

const REST = Number(process.env.MUN_FOLD_MS) || 30000;
let resting = null;

function jot(row) {
  add(news, `\n${JSON.stringify(row)}`);
  firm(news, 0);
  added++;
  if (added > 200) return fold();
  // a mun from before 0.2.4 doesn't read the journal, so it doesn't stay in there for long
  resting ??= setTimeout(fold, REST).unref();
}

export function pushChat(msg) {
  state.chat.push(msg);
  const mine = state.chat.filter((m) => inProject(m, msg.project));
  if (mine.length > 2000) {
    const old = new Set(mine.slice(0, mine.length - 2000));
    state.chat = state.chat.filter((m) => !old.has(m));
  }
  jot(msg);
}

export function cutChat(ids) {
  state.chat = state.chat.filter((m) => !ids.includes(m.id));
  jot({ cut: ids });
}

function flush() {
  if (added) fold();
}

flush();
const leaving = [];
export const atExit = (go) => leaving.push(go);
process.on("exit", () => {
  flush();
  for (const go of leaving) go();
});

// tasks
export function listTasks() {
  return state.tasks;
}

export function addTask({ title, notes, to, by, project }) {
  const task = { id: newId().slice(0, 6), title, notes: notes || "", to: to || "", by, project, status: "todo", at: Date.now(), updated: Date.now() };
  state.tasks.push(task);
  save("tasks.json", state.tasks);
  return task;
}

export function updateTask(id, patch) {
  const task = state.tasks.find((t) => t.id === id);
  if (!task) return null;
  Object.assign(task, patch, { updated: Date.now() });
  save("tasks.json", state.tasks);
  return task;
}

export function removeTask(id) {
  state.tasks = state.tasks.filter((t) => t.id !== id);
  save("tasks.json", state.tasks);
}
