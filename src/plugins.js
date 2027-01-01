import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";
import { clear } from "./copies.js";
import * as store from "./store.js";
import * as broker from "./broker.js";
import * as agents from "./agent.js";
import { bus, send, clean } from "./bus.js";
import { addMaker, dropMaker } from "./providers/index.js";
import { more } from "./sources/list.js";
import { drop } from "./sources/added.js";
import { tools as core } from "./tools.js";
import { tidy } from "./shown.js";
import { theirs } from "../web/asks.js";
import { watch } from "./undo.js";
import { isDir } from "./look.js";
import * as wall from "./wall/wall.js";
import { holds, launch, LONG, loose, maker } from "./plugin-room.js";

export const access = {
  read: "Read your agents, projects and chats",
  talk: "Send messages to your agents as you",
  control: "Create, change and stop your agents",
  asks: "Answer permission asks and block tool calls",
  tools: "Give your agents new tools",
  models: "Add new model providers",
  issues: "Start agents from issues in another tracker",
  ui: "Add pages, panels, commands and settings to mun",
  theme: "Change how mun looks",
  network: "Use the internet",
  files: "Read and write files on your computer",
  commands: "Run programs on your computer, with the same access you have",
};

export const needs = {
  code: "Run its own code on this computer",
  page: "Run code in mun's window that can go online and do anything you can do in mun",
  ...access,
};

export const WAIT = 5000;
const kinds = ["text", "secret", "number", "switch", "select"];
const dir = path.join(store.home, "plugins");
const data = path.join(store.home, "plugin-data");
const live = new Map();
const stages = new Map();
let conf = store.load("plugins.json", {});
const shipped = fileURLToPath(new URL("../plugins/", import.meta.url));

store.folder(dir);
// without one, node looks for it all the way up and fails at the top of a network drive
if (process.platform === "win32" && /^[\\/]{2}/.test(dir) && !fs.existsSync(path.join(dir, "package.json"))) store.write(path.join(dir, "package.json"), "{}");
await clear(path.join(dir, ".stage"));

// npm ends with where its log is and that there's a newer npm, the reason stands first
function why(text) {
  const all = text.trim().split("\n");
  const npm = all.filter((l) => /^npm (error|ERR!) /.test(l) && !/complete log/.test(l)).map((l) => l.replace(/^npm (error|ERR!) /, ""));
  return npm.length ? npm.slice(0, 3).join(" ") : all.slice(-3).join(" ");
}

// only npm needs a shell on windows and its args are fixed
function run(cmd, args, cwd, env) {
  return new Promise((done, fail) => {
    execFile(cmd, args, { cwd, env: { ...process.env, ...env }, timeout: 300000, shell: cmd === "npm" && process.platform === "win32" }, (err, out, errs) => (err ? fail(new Error(err.code === "ENOENT" ? `${cmd} isn't installed.` : why(String(errs || err.message)))) : done(out)));
  });
}

function inside(base, file) {
  const full = path.resolve(base, String(file));
  const rel = path.relative(base, full);
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? full : null;
}

function read(folder) {
  let m;
  try {
    m = JSON.parse(fs.readFileSync(path.join(folder, "mun-plugin.json"), "utf8").replace(/^\ufeff/, ""));
    if (!m || typeof m !== "object") throw new Error("it has to start with {");
  } catch (err) {
    throw new Error(fs.existsSync(path.join(folder, "mun-plugin.json")) ? `mun-plugin.json isn't valid JSON: ${err.message}` : "There's no mun-plugin.json in that folder.");
  }
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(m.id || "")) throw new Error("The plugin id must be lowercase letters, numbers and dashes, like my-plugin.");
  m.name = tidy(m.name || "");
  if (!m.name) throw new Error("The plugin needs a name.");
  m.access = Array.isArray(m.access) ? m.access.map(String) : [];
  const odd = m.access.find((a) => !Object.hasOwn(access, a));
  if (odd) throw new Error(`Unknown access '${odd}'. Use: ${Object.keys(access).join(", ")}.`);
  for (const k of ["main", "web", "style"]) if (m[k] && !inside(folder, m[k])) throw new Error(`${k} has to be a file inside the plugin folder.`);
  if ((m.web || m.style) && !m.access.includes("ui")) throw new Error(`A plugin with a ${m.web ? "web" : "style"} file has to list 'ui' access.`);
  m.themes = Array.isArray(m.themes) ? m.themes.filter((t) => t?.id && t.name && inside(folder, t.css)) : [];
  if (m.themes.length && !m.access.includes("theme")) throw new Error("A plugin with themes has to list 'theme' access.");
  m.settings = Array.isArray(m.settings) ? m.settings.filter((s) => s?.key && kinds.includes(s.type || "text")) : [];
  return m;
}

const asks = (m) => Object.keys(needs).filter((k) => (k === "code" ? m.main : k === "page" ? m.web : m.access.includes(k)));

function shown(m) {
  const extra = (conf[m.id]?.more || []).filter((a) => !m.access.includes(a));
  const free = m.main && conf[m.id]?.from !== "built in" && !m.access.includes("commands") && !extra.includes("commands") ? loose(live.get(m.id)?.bare).filter((a) => !m.access.includes(a) && !extra.includes(a)) : [];
  return { id: m.id, name: m.name, version: tidy(m.version || "", 30), description: tidy(m.description || "", 300), author: tidy(m.author || ""), homepage: String(m.homepage || ""), access: [...m.access.map((a) => ({ id: a, label: access[a] })), ...extra.map((a) => ({ id: a, label: access[a], yours: true })), ...free.map((a) => ({ id: a, label: access[a], free: true }))], code: !!m.main, page: !!m.web };
}

function installed() {
  const out = [];
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (name.startsWith(".")) continue;
    const folder = path.join(dir, name);
    if (!isDir(folder)) continue;
    try {
      out.push({ folder, m: read(folder) });
    } catch (err) {
      out.push({ folder, m: { id: name, name, access: [], themes: [], settings: [] }, broken: err.message });
    }
  }
  return out.sort((a, b) => a.m.name.localeCompare(b.m.name));
}

function values(m) {
  const saved = conf[m.id]?.settings || {};
  return Object.fromEntries(m.settings.map((s) => [s.key, saved[s.key] ?? s.default ?? (s.type === "switch" ? false : s.type === "number" ? 0 : "")]));
}

function hide() {
  const out = [];
  for (const { m } of installed()) for (const s of m.settings) if (s.type === "secret" && conf[m.id]?.settings?.[s.key]) out.push(conf[m.id].settings[s.key]);
  store.hide("plugins", out);
}

export function list() {
  return installed().map(({ m, broken }) => {
    const p = live.get(m.id);
    const vals = values(m);
    return {
      ...shown(m),
      on: !!conf[m.id]?.on,
      from: conf[m.id]?.from || "",
      commit: conf[m.id]?.commit || "",
      error: broken || p?.error || "",
      log: p?.log.slice(-20) || [],
      web: m.web || "",
      style: m.style || "",
      themes: m.themes.map((t) => ({ id: t.id, name: t.name, css: t.css })),
      settings: m.settings.map((s) => ({ key: s.key, label: s.label || s.key, type: s.type || "text", hint: s.hint || "", options: s.options || [], value: s.type === "secret" ? "" : vals[s.key], set: s.type === "secret" ? !!vals[s.key] : undefined })),
      tools: p ? [...p.tools.keys()] : [],
      wants: p ? [...p.wants].filter((k) => !p.m.access.includes(k)) : [],
      at: p?.at || 0,
    };
  });
}

function changed() {
  send({ op: "plugins", plugins: list() });
}

function note(p, ...args) {
  const line = clean(args.map((a) => (typeof a === "string" ? a : a instanceof Error ? a.message : JSON.stringify(a))).join(" "));
  p.log.push({ at: Date.now(), text: line.slice(0, 1000) });
  if (p.log.length > 200) p.log.splice(0, p.log.length - 200);
}

function need(p, a) {
  if (!p.m.access.includes(a)) throw new Error(`${p.m.name} didn't list '${a}' access in mun-plugin.json.`);
}

function fit(p, patch) {
  if (patch?.full && !p.m.access.includes("commands")) {
    p.tried?.("commands");
    throw new Error(`${p.m.name} didn't list 'commands' access in mun-plugin.json, so it can't give an agent full access.`);
  }
  return patch;
}

const pub = (a) => a && { id: a.id, name: a.name, role: a.role || "", model: a.model, project: a.project || "main", folder: a.folder, status: a.status, provider: a.provider, full: !!a.full };

function find(x) {
  const all = agents.all();
  return all.find((a) => a.id === x) || all.find((a) => a.name.toLowerCase() === String(x).toLowerCase());
}

function sure(x) {
  const a = find(x);
  if (!a) throw new Error(`No agent called '${x}'.`);
  return a;
}

const events = ["message", "tool", "toolcall", "ask", "answered", "start", "stop", "status", "settings", "op"];
const reads = ["message", "tool", "ask", "answered", "start", "stop", "status", "op"];

function makeApi(p) {
  const own = path.join(data, p.m.id);
  fs.mkdirSync(own, { recursive: true });
  const box = path.join(own, "store.json");
  const saved = () => {
    try {
      return JSON.parse(fs.readFileSync(box, "utf8"));
    } catch {
      return {};
    }
  };
  return {
    id: p.m.id,
    name: p.m.name,
    dir: p.dir,
    dataDir: own,
    log: (...args) => note(p, ...args),
    notify: (text) => send({ op: "toast", text: `${p.m.name}: ${clean(text)}` }),
    on(event, fn) {
      if (!events.includes(event)) throw new Error(`Unknown event '${event}'. Use: ${events.join(", ")}.`);
      if (reads.includes(event)) need(p, "read");
      if (event === "toolcall") need(p, "asks");
      (p.hooks[event] ||= []).push(fn);
      return () => (p.hooks[event] = p.hooks[event].filter((f) => f !== fn));
    },
    store: {
      get: (k) => saved()[k],
      set: (k, v) => store.write(box, JSON.stringify({ ...saved(), [k]: v }, null, 2), 0o644),
      all: saved,
    },
    settings: {
      get: (k) => values(p.m)[k],
      all: () => values(p.m),
    },
    tools: {
      add(t) {
        need(p, "tools");
        if (!/^[a-zA-Z0-9_-]{1,64}$/.test(t?.name || "")) throw new Error("A tool name can use letters, numbers, _ and -, up to 64.");
        if (typeof t.run !== "function") throw new Error(`Tool ${t.name} needs a run function.`);
        if (core.some((c) => c.name === t.name) || t.name.startsWith("mcp_") || owner(t.name)) throw new Error(`There's already a tool called ${t.name}.`);
        p.tools.set(t.name, { name: t.name, description: String(t.description || ""), params: t.params || { type: "object", properties: {} }, run: t.run, when: t.when, test: t.test });
        return () => p.tools.delete(t.name);
      },
    },
    providers: {
      add(def) {
        need(p, "models");
        if (!/^[a-z0-9-]{1,40}$/.test(def?.id || "")) throw new Error("A provider id must be lowercase letters, numbers and dashes.");
        if (typeof def.make !== "function") throw new Error(`Provider ${def.id} needs a make function.`);
        addMaker(def.id, { name: def.name || def.id, make: def.make, prices: def.prices || {}, plugin: p.m.id });
        p.providers.push(def.id);
        return () => dropMaker(def.id);
      },
    },
    issues: {
      add(def) {
        need(p, "issues");
        const { id } = more(def);
        p.issues.push(id);
        return () => drop(id);
      },
    },
    routes: {
      add(method, route, fn) {
        p.routes.set(`${String(method).toUpperCase()} ${("/" + route).replace(/^\/+/, "/")}`, fn);
      },
    },
    agents: {
      list: () => (need(p, "read"), agents.all().map(pub)),
      get: (x) => (need(p, "read"), pub(find(x)) || null),
      events: (x) => (need(p, "read"), (agents.get(sure(x).id)?.events || []).map((e) => ({ ...e }))),
      send(to, text, opts = {}) {
        need(p, "talk");
        const a = to === "everyone" ? null : sure(to);
        const msg = agents.post({ from: "user", to: a ? a.name : "everyone", text: String(text), project: opts.project || a?.project || store.current() });
        if (!msg) throw new Error(`Couldn't send to ${to}.`);
        return msg;
      },
      create: (a) => (need(p, "control"), pub(agents.create(fit(p, a)))),
      edit: (x, patch) => (need(p, "control"), pub(agents.edit(sure(x).id, fit(p, patch)))),
      stop: (x) => (need(p, "control"), agents.stop(sure(x).id)),
      pause: (x) => (need(p, "control"), agents.pause(sure(x).id)),
      resume: (x) => (need(p, "control"), agents.resume(sure(x).id)),
      remove: (x) => (need(p, "control"), agents.remove(sure(x).id)),
    },
    projects: {
      list: () => (need(p, "read"), store.listProjects()),
      get: (id) => (need(p, "read"), store.getProject(id) || null),
      current: () => (need(p, "read"), store.current()),
    },
    chats: {
      list: (project) => (need(p, "read"), store.chatLog().filter((m) => !project || (m.project || "main") === project)),
    },
    tasks: {
      list: (project) => (need(p, "read"), store.listTasks().filter((t) => !project || (t.project || "main") === project)),
    },
    asks: {
      list: () => (need(p, "read"), broker.list()),
      answer: (id, choice) => (need(p, "asks"), !yours(id) && broker.answer(id, choice === "allow" ? "once" : choice)),
    },
  };
}

// asks that come from a rule or a project's notes are for the user alone
const yours = (id) => broker.list().some((r) => r.id === id && (r.rule || r.guide || theirs(r)));

function owner(name) {
  for (const p of live.values()) if (p.tools.has(name)) return p;
  return null;
}

const trusted = (m) => conf[m.id]?.from === "built in" || m.access.includes("commands");

async function within(p) {
  const real = makeApi(p);
  const [dir, own] = [p.dir, real.dataDir].map(store.native);
  const api = {
    ...real,
    dir,
    dataDir: own,
    tools: { add: (t) => real.tools.add(t.when ? { ...t, when: (a) => p.when.get(`${t.name} ${a.id}`) === true, test: t.when } : t) },
    providers: { add: (def) => real.providers.add(def?.use ? { ...def, make: maker(def) } : def) },
  };
  p.when = new Map();
  await wall.ready();
  const go = async (bare) => {
    p.child = null;
    p.child = launch({
      bare, dir, main: p.m.main, own, api,
      has: (k) => p.m.access.includes(k),
      tried: p.tried,
      note: (text) => note(p, text),
      gone: () => {
        if (live.get(p.m.id) !== p || p.error) return;
        p.error = "It stopped. Turn it off and on to start it again.";
        p.stops = [];
        unwind(p).then(changed);
      },
    });
    await p.child.ready;
  };
  p.stops.push(() => p.child?.stop());
  await go(false).catch(async (err) => {
    if (!p.child?.failed() || (await holds((k) => p.m.access.includes(k)))) throw err;
    p.bare = true;
    await go(true);
  });
}

// one that throws later, in a timer or a socket, took mun down with it each time mun opened
function caught(err) {
  const stack = String(err?.stack);
  const from = [...live.values()].filter((p) => p.here && conf[p.m.id]?.from !== "built in");
  const p = from.find((p) => [pathToFileURL(p.dir + path.sep).href, p.dir + path.sep].some((d) => stack.includes(d)));
  // a socket's own error names no file at all
  if (p || (from.length && !/^\s+at .*(app\.asar|[\\/](src|desktop)[\\/])/m.test(stack))) {
    for (const x of p ? [p] : from.length > 1 ? [] : from) {
      x.error ||= clean(err?.message || String(err));
      note(x, "Error:", err);
    }
    return changed();
  }
  process.off("uncaughtException", caught);
  if (process.emit("uncaughtException", err)) return;
  console.error(err);
  process.exit(1);
}

const soon = (going, ms, late) => {
  let timer;
  return Promise.race([going, new Promise((done, fail) => (timer = setTimeout(() => (late ? fail(new Error(late)) : done()), ms)))]).finally(() => clearTimeout(timer));
};

async function here(p) {
  p.here = true;
  if (!process.listeners("uncaughtException").includes(caught)) process.on("uncaughtException", caught);
  const mod = await import(pathToFileURL(path.join(p.dir, p.m.main)).href + "?v=" + Date.now());
  const start = mod.activate || mod.default;
  if (typeof start === "function") {
    const out = await soon(start(makeApi(p)), LONG, "It took too long to start.");
    if (typeof out === "function") p.stops.push(out);
  }
  if (typeof mod.deactivate === "function") p.stops.push(mod.deactivate);
}

async function activate(id) {
  const hit = installed().find((x) => x.m.id === id);
  if (!hit || hit.broken) return;
  const m = { ...hit.m, access: [...new Set([...hit.m.access, ...(conf[id]?.more || [])])] };
  const p = { m, dir: hit.folder, tools: new Map(), hooks: {}, routes: new Map(), providers: [], issues: [], stops: [], log: [], error: "", at: Date.now(), wants: new Set() };
  p.tried = (what) => {
    if (p.wants.has(what)) return;
    p.wants.add(what);
    changed();
  };
  live.set(id, p);
  if (m.main) {
    try {
      await (trusted(m) ? here(p) : within(p));
    } catch (err) {
      p.error = clean(err.message);
      note(p, "Failed to start:", err.message);
      await unwind(p);
    }
  }
}

async function unwind(p) {
  for (const stop of p.stops.splice(0).reverse()) await Promise.resolve().then(stop).catch((err) => note(p, "Failed to stop:", err.message));
  for (const id of p.providers.splice(0)) dropMaker(id);
  for (const id of p.issues.splice(0)) drop(id);
  p.tools.clear();
  p.hooks = {};
  p.routes.clear();
}

async function deactivate(id) {
  const p = live.get(id);
  if (!p) return;
  await unwind(p);
  live.delete(id);
}

function lay(src, target) {
  fs.mkdirSync(target, { recursive: true });
  for (const it of fs.readdirSync(src, { withFileTypes: true })) {
    const [a, b] = [path.join(src, it.name), path.join(target, it.name)];
    if (it.isDirectory()) lay(a, b);
    else fs.writeFileSync(b, fs.readFileSync(a));
  }
}

function seed() {
  if (!fs.existsSync(shipped)) return;
  const given = store.load("plugins-given.json", []);
  for (const { name: id } of fs.readdirSync(shipped, { withFileTypes: true }).filter((it) => it.isDirectory())) {
    const src = path.join(shipped, id);
    const target = path.join(dir, id);
    const fresh = !given.includes(id) && !fs.existsSync(target);
    const old = conf[id]?.from === "built in" && fs.existsSync(target) && read(src).version !== read(target).version;
    if (fresh || old) {
      // half a plugin with the new version on it was never put right
      const next = path.join(dir, `.${id}`);
      fs.rmSync(next, { recursive: true, force: true });
      lay(src, next);
      fs.rmSync(target, { recursive: true, force: true });
      store.move(next, target);
    }
    if (fresh) conf[id] = { on: true, from: "built in" };
    if (!given.includes(id)) given.push(id);
  }
  store.save("plugins.json", conf);
  store.save("plugins-given.json", given);
}

export async function boot() {
  seed();
  hide();
  // one that waits for something kept mun's window shut
  for (const { m } of installed()) if (conf[m.id]?.on) await soon(activate(m.id).then(changed), WAIT);
  changed();
}

export async function shutdown() {
  for (const id of [...live.keys()]) await deactivate(id);
}

// install
const ways = ["-c", "protocol.allow=never", ...["https", "ssh", "file"].flatMap((p) => ["-c", `protocol.${p}.allow=always`])];

async function pull({ repo, folder, commit }, stage) {
  const all = `${stage}-all`;
  const git = (...args) => run("git", ["-C", all, ...ways, "-c", "credential.helper=", ...args], undefined, { GIT_TERMINAL_PROMPT: "0" });
  fs.mkdirSync(all);
  try {
    await git("init", "-q");
    await git("remote", "add", "origin", repo);
    await git("fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", commit);
    await git("checkout", "-q", "FETCH_HEAD", "--", folder || ".");
    if (!fs.lstatSync(path.join(all, folder)).isDirectory()) throw new Error("Its folder is a link.");
    if (!folder) await clear(path.join(all, ".git"));
    fs.renameSync(path.join(all, folder), stage);
  } catch (err) {
    throw new Error(`Couldn't download it: ${err.message}`);
  } finally {
    await clear(all);
  }
}

// what people paste: a path from Copy as Path in quotes, or a link without its https
const pasted = (from) => from.replace(/^(["'])(.+)\1$/, "$2").trim().replace(/^(www\.)?(?=(github|gitlab)\.com\/)/i, "https://");

const inRepo = (from) => /^(https:\/\/github\.com\/[\w-]+\/[\w.-]+)\/tree\/(\w[\w.-]*)\/(\w[\w./-]*?)\/?$/.exec(from);

async function fetchTo(stage, from, listed) {
  if (listed?.near) return lay(listed.near, stage);
  if (listed) return pull(listed, stage);
  const [, repo, commit, folder] = inRepo(from) || [];
  if (repo && !folder.split("/").includes("..")) return pull({ repo, commit, folder }, stage);
  if (/^(https?:\/\/|git@|ssh:\/\/|file:\/\/)/.test(from) || from.endsWith(".git")) {
    if (from.startsWith("-") || /\s/.test(from)) throw new Error("That doesn't look like a git URL.");
    return run("git", [...ways, "clone", "-q", "--depth", "1", "--", from, stage]).catch((err) => {
      if (/could not read Username|repository not found/i.test(err.message)) throw new Error("There's no repo at that link, or it's private.");
      throw new Error(`Couldn't clone it: ${err.message}`);
    });
  }
  const src = path.resolve(from.replace(/^~(?=$|[\\/])/, os.homedir()));
  if (!fs.existsSync(src) || !fs.statSync(src).isDirectory()) throw new Error(`There's no folder at ${src}.`);
  read(src);
  // the sync one puts it in the wrong place on windows when the path has an accent
  await fs.promises.cp(src, stage, { recursive: true, filter: (f) => path.basename(f) !== ".git" });
}

export async function inspect(from, listed) {
  from = listed ? from : pasted(String(from || "").trim());
  if (!from) throw new Error("Give a folder or a git URL.");
  if (/^(http|git):\/\//i.test(from)) throw new Error("Use the https link. A plain http one can be changed on its way to you.");
  const stage = path.join(dir, ".stage", store.newId());
  fs.mkdirSync(path.dirname(stage), { recursive: true });
  try {
    await fetchTo(stage, from, listed);
    const m = read(stage);
    if (listed && m.id !== listed.id) throw new Error(`The list calls this plugin ${listed.id}, but it says it's ${m.id}. mun didn't add it.`);
    if (listed?.near.startsWith(shipped)) from = "built in";
    const token = store.newId();
    stages.set(token, { stage, m, from, commit: from === "built in" ? "" : listed?.commit });
    const had = installed().find((x) => x.m.id === m.id);
    const was = had && conf[m.id]?.from !== from ? conf[m.id]?.from || "somewhere else" : "";
    const now = asks(m);
    const old = had ? asks(had.m) : now;
    const said = listed ? listed.access.map((a) => a.id) : now;
    const differs = String(said) !== String(now);
    return {
      stage: token,
      plugin: { ...shown(m), themes: m.themes.length, settings: m.settings.length },
      update: !!had,
      was,
      needs: now.map((id) => ({ label: needs[id], more: !old.includes(id), unsaid: !said.includes(id) })),
      differs,
      quiet: !!had && !had.broken && !was && !differs && String(old) === String(now),
    };
  } catch (err) {
    await clear(stage);
    throw err;
  }
}

export function cancel(token) {
  const s = stages.get(token);
  if (s) clear(s.stage);
  stages.delete(token);
}

// before the old version goes, so one whose packages can't be had leaves it working
async function packages({ stage, m, commit }) {
  const pkg = path.join(stage, "package.json");
  if (!m.main || !fs.existsSync(pkg) || fs.existsSync(path.join(stage, "node_modules"))) return;
  const deps = JSON.parse(fs.readFileSync(pkg, "utf8")).dependencies || {};
  if (Object.keys(deps).length) await run("npm", [commit ? "ci" : "install", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], stage);
}

export async function install(token) {
  const s = stages.get(token);
  if (!s) throw new Error("That install timed out. Add the plugin again.");
  stages.delete(token);
  await packages(s).catch(async (err) => {
    await clear(path.join(s.stage, "node_modules"));
    stages.set(token, s);
    throw new Error(`Couldn't install its packages: ${err.message}`);
  });
  const target = path.join(dir, s.m.id);
  const old = installed().find((x) => x.m.id === s.m.id)?.m;
  await deactivate(s.m.id);
  await clear(target);
  store.move(s.stage, target);
  const was = conf[s.m.id] || {};
  if (was.from !== s.from) was.settings = Object.fromEntries((old?.settings || []).filter((x) => x.type !== "secret" && x.key in (was.settings || {})).map((x) => [x.key, was.settings[x.key]]));
  const on = !(old && s.commit) || !!was.on;
  conf[s.m.id] = { ...was, from: s.from, commit: s.commit, ...(was.from !== s.from && { more: [] }) };
  conf[s.m.id].on = on;
  store.save("plugins.json", conf);
  if (on) await activate(s.m.id);
  changed();
  return list().find((x) => x.id === s.m.id);
}

export async function allow(id, what) {
  const hit = installed().find((x) => x.m.id === id);
  if (!hit) throw new Error("No such plugin.");
  if (!["files", "network", "commands"].includes(what)) throw new Error("Pick an access from its row.");
  conf[id] = { ...conf[id], more: [...new Set([...(conf[id]?.more || []), what])] };
  store.save("plugins.json", conf);
  await deactivate(id);
  if (conf[id].on) await activate(id);
  changed();
}

export async function toggle(id, on) {
  if (!installed().some((x) => x.m.id === id)) throw new Error("No such plugin.");
  conf[id] = { ...conf[id], on: !!on };
  store.save("plugins.json", conf);
  await deactivate(id);
  if (on) await activate(id);
  changed();
}

export function setValues(id, input) {
  const hit = installed().find((x) => x.m.id === id);
  if (!hit) throw new Error("No such plugin.");
  const next = { ...conf[id]?.settings };
  for (const s of hit.m.settings) {
    if (!(s.key in input)) continue;
    const v = input[s.key];
    if (s.type === "secret" && !String(v ?? "").trim()) continue;
    if (s.type === "number") next[s.key] = Number(v) || 0;
    else if (s.type === "switch") next[s.key] = v === true || v === "on" || v === "true";
    else if (s.type === "select" && s.options?.length && !s.options.includes(v)) throw new Error(`${s.label || s.key} has to be one of: ${s.options.join(", ")}.`);
    else next[s.key] = String(v ?? "");
  }
  conf[id] = { ...conf[id], settings: next };
  store.save("plugins.json", conf);
  hide();
  const p = live.get(id);
  if (p) emit(p, "settings", values(hit.m));
  changed();
}

export async function remove(id) {
  await deactivate(id);
  await clear(path.join(dir, id));
  fs.rmSync(path.join(data, id), { recursive: true, force: true });
  delete conf[id];
  store.save("plugins.json", conf);
  hide();
  changed();
}

export function file(id, rel) {
  const p = live.get(id);
  if (!p || !(p.m.access.includes("ui") || p.m.access.includes("theme"))) return null;
  const full = inside(p.dir, rel);
  if (!full || !fs.existsSync(full)) return null;
  const real = fs.realpathSync(full);
  return inside(fs.realpathSync(p.dir), real) && fs.statSync(real).isFile() ? real : null;
}

export async function route(id, method, sub, body, query) {
  const p = live.get(id);
  const fn = p?.routes.get(`${method} /${sub}`);
  if (!fn) throw Object.assign(new Error("Not found."), { status: 404 });
  return fn(body, query);
}

// agents
export function tools(agent) {
  const out = [];
  for (const p of live.values()) for (const t of p.tools.values()) {
    try {
      if (t.when && !t.when(pub(agent))) continue;
    } catch {
      continue;
    }
    out.push({ name: t.name, description: t.description, params: t.params });
  }
  return out;
}

export const has = (name) => !!owner(name);

export async function settle(agent) {
  const all = [...live.values()].flatMap((p) => [...p.tools.values()].filter((t) => t.test).map((t) => Promise.resolve(t.test(pub(agent))).then((yes) => p.when.set(`${t.name} ${agent.id}`, !!yes), () => p.when.set(`${t.name} ${agent.id}`, false))));
  if (all.length) await Promise.race([Promise.all(all), new Promise((r) => setTimeout(r, 2000).unref())]);
}

export async function call(agent, c, ctx) {
  const p = owner(c.name);
  if (!p) throw new Error(`${c.name} isn't available. Its plugin may be off.`);
  const t = p.tools.get(c.name);
  const done = await watch(agent);
  let res;
  try {
    res = await t.run(c.input || {}, {
      agent: pub(agent),
      signal: ctx.signal,
      ask: async ({ target, reason, detail } = {}) => (await ctx.ask({ kind: "plugin", target: `${p.m.name} · ${target || t.name}`, reason, detail: detail || "" })) === "allow",
    });
  } finally {
    await done(`${p.m.name} · ${t.name}`);
  }
  if (typeof res === "string") return { output: res, label: t.name };
  if (res && typeof res === "object" && "output" in res) return { output: String(res.output ?? ""), label: res.label ?? t.name, note: res.note || "", files: !!res.files };
  return { output: res === undefined ? "Done." : JSON.stringify(res), label: t.name };
}

export async function check(agent, c) {
  for (const p of live.values()) for (const fn of p.hooks.toolcall || []) {
    try {
      const out = await fn({ agent: pub(agent), name: c.name, input: c.input || {} });
      if (typeof out === "string" && out.trim()) return `${p.m.name} blocked this: ${out.trim()}`;
    } catch (err) {
      note(p, "toolcall hook failed:", err.message);
    }
  }
  return null;
}

// events
function emit(p, event, payload) {
  const out = [];
  for (const fn of p.hooks[event] || []) {
    try {
      out.push(Promise.resolve(fn(payload)).catch((err) => note(p, `${event} hook failed:`, err.message)));
    } catch (err) {
      note(p, `${event} hook failed:`, err.message);
    }
  }
  return out;
}

function all(event, payload) {
  for (const p of live.values()) emit(p, event, payload);
}

const seen = new Set();
const status = new Map();
const busy = ["working", "waiting"];

bus.on("out", (o) => {
  if (!live.size) return;
  if (o.op === "chat") all("message", { ...o.msg });
  else if (o.op === "event" && o.event.type === "tool" && ["done", "failed", "denied"].includes(o.event.status)) {
    const k = `${o.event.agentId}:${o.event.n}`;
    if (!seen.has(k)) {
      seen.add(k);
      if (seen.size > 2000) seen.delete(seen.values().next().value);
      all("tool", { agentId: o.event.agentId, agent: agents.get(o.event.agentId)?.data.name, name: o.event.name, label: o.event.label, status: o.event.status, output: o.event.output || "" });
    }
  } else if (o.op === "request") ask(o.request);
  else if (o.op === "answered") all("answered", { id: o.id, choice: o.choice });
  else if (o.op === "agent") {
    const was = status.get(o.agent.id);
    status.set(o.agent.id, o.agent.status);
    if (was !== o.agent.status) {
      const a = pub(o.agent);
      all("status", { ...a, was: was || "" });
      if (busy.includes(o.agent.status) && !busy.includes(was)) all("start", a);
      if (!busy.includes(o.agent.status) && busy.includes(was)) all("stop", a);
    }
  }
  all("op", o);
});

async function ask(req) {
  for (const p of live.values()) {
    for (const fn of p.hooks.ask || []) {
      let out;
      try {
        out = await fn({ ...req });
      } catch (err) {
        note(p, "ask hook failed:", err.message);
        continue;
      }
      if (!["allow", "once", "always", "deny"].includes(out)) continue;
      if (!p.m.access.includes("asks")) {
        note(p, "Tried to answer an ask without 'asks' access.");
        continue;
      }
      if (yours(req.id)) {
        note(p, "Left an ask alone, because only the user can answer it.");
        continue;
      }
      if (broker.answer(req.id, out === "allow" ? "once" : out)) note(p, `Answered ${req.agent}'s ask about ${req.target}: ${out}`);
      return;
    }
  }
}
