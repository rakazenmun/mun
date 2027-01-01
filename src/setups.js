import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse } from "./toml.js";
import { fill, hole, holesIn, hidden, isKey, loads, look, random, tidy, veil, words } from "./shown.js";
import { projects, roam as roamOf } from "./old/homes.js";

const FAT = 20e6;
const LONG = 3000;
const MOST = 100;

// places
const inside = (dir) => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};

export function spots({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const p = platform === "win32" ? path.win32 : path.posix;
  const roam = roamOf({ platform, env, home });
  const packs = platform === "win32" ? p.join(env.LOCALAPPDATA || p.join(home, "AppData", "Local"), "Packages") : "";
  const store = packs ? inside(packs).filter((d) => /^Claude_\w+$/.test(d)).map((d) => p.join(packs, d, "LocalCache", "Roaming", "Claude", "claude_desktop_config.json")) : [];
  const code = p.join(roam, "Code", "User");
  return [
    { id: "claude", name: "Claude Desktop", files: [p.join(roam, "Claude", "claude_desktop_config.json"), ...store] },
    { id: "claudecode", name: "Claude Code", files: [p.join(env.CLAUDE_CONFIG_DIR || home, ".claude.json")] },
    { id: "cursor", name: "Cursor", files: [p.join(home, ".cursor", "mcp.json")] },
    { id: "windsurf", name: "Windsurf", files: [p.join(home, ".codeium", "windsurf", "mcp_config.json"), p.join(platform === "win32" ? roam : env.XDG_CONFIG_HOME || p.join(home, ".config"), "devin", "mcp_config.json")] },
    { id: "vscode", name: "VS Code", files: [p.join(code, "mcp.json"), ...inside(p.join(code, "profiles")).map((d) => p.join(code, "profiles", d, "mcp.json")), p.join(env.COPILOT_HOME || p.join(home, ".copilot"), "mcp-config.json")] },
    { id: "codex", name: "Codex", files: [p.join(env.CODEX_HOME || p.join(home, ".codex"), "config.toml")] },
  ];
}

const local = { claudecode: [".mcp.json"], cursor: [".cursor", "mcp.json"], vscode: [".vscode", "mcp.json"] };
const inProjects = (app, where) => (local[app.id] ? projects(app.id, where).map((folder) => ({ folder, file: path.join(folder, ...local[app.id]) })) : []);

// reading
function load(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new Error("Its setup isn't a normal file.");
    if (stat.size > FAT) throw new Error(`Its setup file is over ${FAT / 1e6} MB.`);
    return fs.readFileSync(fd, "utf8").replace(/^\uFEFF/, "");
  } finally {
    fs.closeSync(fd);
  }
}

const space = (s) => s.replace(/[^\n]/g, " ");
const loose = (text) => text
  .replace(/"(?:[^"\\]+|\\[\s\S])*"?|\/\/[^\n]*|\/\*(?:[\s\S]*?\*\/|[\s\S]*)/g, (m) => (m[0] === '"' ? m : space(m)))
  .replace(/"(?:[^"\\]+|\\[\s\S])*"?|,(?=\s*[}\]])/g, (m) => (m[0] === '"' ? m : " "));

export function json(text) {
  try {
    return JSON.parse(text);
  } catch {}
  const plain = loose(text);
  try {
    return JSON.parse(plain);
  } catch (err) {
    const at = /position (\d+)/.exec(err.message)?.[1];
    throw Object.assign(new Error("Bad JSON"), { line: at && plain.slice(0, Number(at)).split("\n").length });
  }
}

// entries
const isMap = (x) => x && typeof x === "object" && !Array.isArray(x);
const pairs = (x) => (isMap(x) ? Object.entries(x) : []);
const web = /^(http|streamable-?http)$/i;
const run = /^(stdio|local)$/i;
const used = {
  all: ["type", "command", "args", "env", "url", "serverUrl", "headers", "cwd", "disabled", "enabled", "description", "name", "version", "gallery", "dev"],
  codex: ["env_vars", "bearer_token_env_var", "http_headers", "env_http_headers"],
};

const given = /^(path|home|user|logname|shell|term|lang|tmpdir|temp|tmp|appdata|localappdata|userprofile)$/i;

class Skip extends Error {}
const skip = (why) => {
  throw new Skip(why);
};

function filler(app, inputs, folder) {
  const mine = { userHome: os.homedir(), pathSeparator: path.sep, "/": path.sep, HOME: os.homedir(), USERPROFILE: os.homedir() };
  return (text) => {
    if (["claude", "codex"].includes(app.id)) return text;
    return text.replace(/\$\{([^{}]*)\}/g, (all, what) => {
      const [, kind, id, , other] = /^(?:(env|input):)?([^:]+)(:-([\s\S]*))?$/.exec(what) || [];
      if (!id) return skip(`It uses ${tidy(all, 40)}, which only ${app.name} can fill in.`);
      if (!kind && id === "CLAUDE_PROJECT_DIR" && folder) return folder;
      if (kind !== "input" && id in mine) return mine[id];
      if (!kind && folder && ["workspaceFolder", "workspaceRoot"].includes(id)) return folder;
      if (!kind && folder && id === "workspaceFolderBasename") return path.basename(folder);
      if (other !== undefined) return other;
      if (kind === "input" && !inputs.has(id)) skip(`It asks for ${tidy(id, 40)}, but the file doesn't say what that is.`);
      if (!kind && !/^[A-Za-z_]\w*$/.test(id) || /^workspace/i.test(id)) skip(`It needs a project open in ${app.name}.`);
      if (hidden(id) || id.length > 80) skip("It has hidden letters.");
      return hole(id);
    });
  };
}

const text = (v) => (["string", "number", "boolean"].includes(typeof v) ? String(v) : skip("Part of it isn't text."));

// each one is copied only when the person ticks it
const keyIn = (k, v) => !!v && !holesIn(v).length && (isKey(k) || veil(v) !== v || (random(v) && !/[\s/\\]/.test(v)) || (v.includes("://") && look({ url: v }).keys.length > 0));

function keysOf(s) {
  const of = (kind, map) => Object.entries(map).filter(([k, v]) => keyIn(k, v)).map(([name]) => ({ id: `${kind} ${name}`, name }));
  const line = look({ url: s.url, parts: s.parts }).keys.length > 0;
  return [...(line ? [{ id: "line", name: s.url ? "the key in its address" : "the key in its command", whole: true }] : []), ...of("env", s.env), ...of("header", s.headers)];
}

function entry(app, raw, { inputs, folder }) {
  if (!isMap(raw)) skip("Part of it isn't text.");
  if (typeof raw.serverUrl === "string" && !raw.url) raw = { ...raw, url: raw.serverUrl };
  const put = filler(app, inputs, folder);
  const kind = typeof raw.type === "string" ? raw.type : raw.url && !raw.command ? "http" : "stdio";
  if (/^sse$/i.test(kind)) skip("It uses SSE, an older kind of connection mun doesn't have.");
  if (!web.test(kind) && !run.test(kind)) skip(`mun can't use ${tidy(kind, 20)} servers.`);
  if (raw.headersHelper || raw.http_headers_helper) skip("It runs a command to get its key.");
  if (raw.envFile) skip("It keeps its keys in another file. Add it by hand.");
  if (raw.oauth?.clientId || raw.auth?.CLIENT_ID || raw.oauthClientId) skip(`Its sign-in is set up for ${app.name} only.`);
  const list = (x) => Object.fromEntries(pairs(x).filter(([, v]) => v !== null).map(([k, v]) => [hidden(k) || k.length > 100 ? skip("It has hidden letters.") : k, put(text(v))]));
  const s = { env: {}, headers: {}, may: [] };
  if (web.test(kind)) {
    if (typeof raw.url !== "string") skip("It has no address.");
    if (hidden(raw.url)) skip("It has hidden letters.");
    s.url = put(raw.url.trim());
    s.headers = { ...list(raw.headers), ...list(raw.http_headers) };
    if (typeof raw.bearer_token_env_var === "string") s.headers.Authorization = `Bearer ${named(raw.bearer_token_env_var)}`;
    for (const [k, v] of pairs(raw.env_http_headers)) s.headers[hidden(k) ? skip("It has hidden letters.") : k] = named(text(v));
    if (!/^\uE000/.test(s.url) && !/^https?:\/\/[^/]/i.test(s.url)) skip("Its address isn't a web address.");
  } else {
    if (typeof raw.command !== "string" || !raw.command.trim()) skip("It has no command.");
    const args = raw.args === undefined ? [] : Array.isArray(raw.args) ? raw.args.map(text) : skip("Part of it isn't text.");
    if ([raw.command, ...args, ...(raw.cwd ? [text(raw.cwd)] : [])].some(hidden)) skip("It has hidden letters.");
    const whole = raw.args === undefined && /\s/.test(raw.command.trim()) && !fs.existsSync(raw.command.trim());
    s.parts = (whole ? words(raw.command) : [raw.command.trim(), ...args]).map(put);
    s.env = list(raw.env);
    for (const v of Array.isArray(raw.env_vars) ? raw.env_vars : []) {
      const id = typeof v === "string" ? v : text(v?.name);
      if (id in s.env || given.test(id)) continue;
      s.env[id] = named(id);
      s.may.push(id);
    }
    const cwd = raw.cwd ? put(raw.cwd) : folder;
    if (cwd && !path.isAbsolute(cwd)) skip("Its folder isn't a full path.");
    if (cwd && !fs.existsSync(cwd)) skip("Its folder is gone.");
    if (cwd) s.cwd = cwd;
  }
  s.asks = [...new Set([s.url, s.cwd, ...(s.parts || []), ...Object.values(s.env), ...Object.values(s.headers)].flatMap((x) => holesIn(x ?? "")))];
  s.secret = s.asks.filter((k) => inputs.get(k) || isKey(k));
  if (s.asks.length > 20) skip("It asks for too much.");
  const starts = Object.entries(s.env).filter(([k]) => loads.test(k)).map(([, v]) => v);
  if (starts.some((v) => hidden(fill(v, {})))) skip("It has hidden letters.");
  if ([s.url, s.cwd, ...(s.parts || []), ...starts, ...Object.keys(s.env), ...Object.keys(s.headers)].join(" ").length > LONG) skip("It's too long to show in full.");
  if (look(s).unsure) skip("mun can't tell its key from the program it runs. Add it by hand.");
  s.keys = keysOf(s);
  if (raw.disabled === true || raw.enabled === false) s.off = true;
  s.left = Object.keys(raw).filter((k) => !used.all.includes(k) && !(app.id === "codex" && used.codex.includes(k))).filter((k) => k !== "tools" || String(raw.tools) !== "*").map((k) => tidy(k, 40)).slice(0, 8);
  return s;
}

const named = (id) => (/^[A-Za-z_]\w{0,79}$/.test(id) ? hole(id) : skip("One of its key names can't be used."));

// files
function groups(app, data) {
  if (app.id === "codex") return [{ list: data.mcp_servers }];
  if (app.id === "claudecode") return [{ list: data.mcpServers }, ...pairs(data.projects).map(([folder, p]) => ({ folder, list: p?.mcpServers, off: p?.disabledMcpServers }))];
  if (app.id === "vscode") return [{ list: data.servers }, { list: data.mcpServers }];
  return [{ list: data.mcpServers }];
}

export function read(app, file, home = "") {
  const out = { file, found: [], skipped: [], more: 0 };
  let data;
  try {
    out.file = fs.realpathSync(file);
    const text = load(file);
    // windsurf makes the file before there's anything to put in it
    if (app.id === "windsurf" && !text.trim()) return null;
    data = (app.id === "codex" ? parse : json)(text);
    if (!isMap(data)) throw new Error("Bad JSON");
  } catch (err) {
    if (["ENOENT", "ENOTDIR"].includes(err.code)) return null;
    if (/^Its /.test(err.message)) return { ...out, bad: err.message };
    if (err.code) return { ...out, bad: "mun couldn't open its setup file." };
    return { ...out, bad: err.line ? `Its setup file has a mistake on line ${err.line}.` : "Its setup file has a mistake in it." };
  }
  const inputs = new Map((Array.isArray(data.inputs) ? data.inputs : []).filter((i) => typeof i?.id === "string").map((i) => [i.id, i.password === true]));
  for (const { list, folder = home, off } of groups(app, data)) for (const [name, raw] of pairs(list)) {
    if (out.found.length + out.skipped.length >= MOST) {
      out.more++;
      continue;
    }
    const s = { name: tidy(name) || "No name" };
    try {
      if (folder && hidden(folder)) skip("It has hidden letters.");
      const got = entry(app, raw, { inputs, folder });
      Object.assign(s, got, home && { project: brief(home), home: got.cwd === home });
      if (Array.isArray(off) && off.includes(name)) s.off = true;
      out.found.push(s);
    } catch (err) {
      if (!(err instanceof Skip)) throw err;
      out.skipped.push({ name: s.name, why: err.message });
    }
  }
  return out;
}

const brief = (file) => {
  const home = os.homedir();
  return tidy(file.startsWith(home + path.sep) ? `~${file.slice(home.length)}` : file, 200);
};

export function all(where, only) {
  return spots(where).filter((app) => !only || app.id === only).map((app) => {
    const seen = [...app.files.map((file) => ({ file })), ...inProjects(app, where)].map(({ file, folder }) => {
      const s = read(app, file, folder);
      return s?.bad && folder ? { ...s, bad: s.bad.replace(/^Its setup(?: file)?/, brief(s.file)) } : s;
    }).filter(Boolean);
    return { id: app.id, name: app.name, files: seen.map((s) => brief(s.file)), bad: seen.map((s) => s.bad).filter(Boolean), found: seen.flatMap((s) => s.found), skipped: seen.flatMap((s) => s.skipped), more: seen.reduce((n, s) => n + s.more, 0) };
  });
}
