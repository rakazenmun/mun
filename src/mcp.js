import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "./store.js";
import * as setups from "./setups.js";
import { fill, holesIn, look, quote, scheme, secretish, words } from "./shown.js";
import { where as whereIs, place as ownPlace } from "./clis.js";
import { isFile } from "./look.js";
import { real } from "./tools.js";
import { here } from "./into.js";
import { roots } from "./roots.js";
import { spot as place } from "./page/gate.js";
import { bus, clean, send } from "./bus.js";
import * as broker from "./broker.js";
import { viewer } from "./viewer.js";
import * as wall from "./wall/wall.js";
import * as walls from "./mcp-wall.js";
import { Pipe } from "./pipe.js";
import { why } from "./reach.js";

export { words };

let servers = store.load("mcp.json", []).map((s) => (s.url || s.wall ? s : { ...s, wall: { old: true } }));
let auth = store.load("mcp-auth.json", {});
let home = "";
const live = new Map();
const loans = new Map();
const waiting = new Map();
const verifiers = new Map();

let kit;
async function load() {
  kit ||= Object.assign({}, ...(await Promise.all([
    import("@modelcontextprotocol/sdk/client/index.js"),
    import("@modelcontextprotocol/sdk/client/streamableHttp.js"),
    import("@modelcontextprotocol/sdk/client/auth.js"),
    import("@modelcontextprotocol/sdk/types.js"),
  ])));
}

const LONGEST = 30 * 60000;
const wait = () => Number(process.env.MUN_MCP_WAIT_MS) || 300000;

const parts = (s) => s.parts || words(s.command);
const shown = (s) => look(s.url ? s : { ...s, parts: parts(s) });

const keyed = (v) => v.length > 6 && /[^a-z-]/.test(v) && !/[('"`]$/.test(v);

function hide() {
  const out = [];
  for (const s of servers) {
    for (const [k, v] of Object.entries(s.headers || {})) if (secretish.test(k)) out.push(v, String(v).replace(scheme, ""));
    for (const [k, v] of Object.entries(s.env || {})) if (secretish.test(k)) out.push(v);
    for (const v of Object.values(s.env || {})) if (String(v).includes("://")) out.push(...look({ url: String(v) }).keys.filter(keyed));
    out.push(...(s.typed || []), ...shown(s).keys.filter(keyed));
  }
  for (const a of Object.values(auth)) out.push(a?.tokens?.access_token, a?.tokens?.refresh_token);
  store.hide("mcp", out.filter(Boolean));
}

hide();

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

export function list() {
  return servers.map((s) => {
    const l = live.get(s.id) || {};
    const { text } = shown(s);
    return { id: s.id, name: s.name, ...(s.url ? { url: text } : { command: text }), cwd: s.cwd, env: Object.keys(s.env || {}), headers: Object.keys(s.headers || {}), all: !!s.all, weight: weigh(l.tools), access: accessOf(s, l), changers: changers(s), status: l.status || "off", error: l.error || "", signin: l.signin || "", tools: (l.tools || []).map((t) => t.name) };
  });
}

// what its tools add to each message an agent sends, in tokens
const weigh = (tools = []) => Math.round(tools.reduce((n, t) => n + JSON.stringify([t.name, t.description, t.inputSchema]).length, 0) / 4);

function accessOf(s, l) {
  const a = walls.facts(s, parts(s), foundOf(s), loans.get(s.id));
  return a && { ...a, ...(l.pipe?.who?.no.size && { tried: [...l.pipe.who.no.keys()].slice(0, 5) }) };
}

function changed() {
  send({ op: "mcp", servers: list() });
}

// sign in
export function setHome(url) {
  home = url;
}

const landing = () => `${viewer().origin?.replace("//localhost", "//127.0.0.1") || home}/mcp/callback`;

function keep(id, patch) {
  auth = { ...auth, [id]: { ...auth[id], ...patch } };
  store.save("mcp-auth.json", auth);
  hide();
}

function signer(s, link, transport) {
  const redirect = landing();
  const mine = () => auth[s.id] || {};
  return {
    get redirectUrl() {
      return redirect;
    },
    get clientMetadata() {
      return { client_name: "mun", redirect_uris: [redirect], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" };
    },
    state() {
      const state = crypto.randomBytes(16).toString("hex");
      waiting.set(state, { id: s.id, transport: transport() });
      return state;
    },
    clientInformation: () => mine().client,
    saveClientInformation: (client) => keep(s.id, { client, redirect }),
    tokens: () => mine().tokens,
    saveTokens: (tokens) => keep(s.id, { tokens }),
    redirectToAuthorization: (url) => link(url.href),
    saveCodeVerifier: (v) => verifiers.set(s.id, v),
    codeVerifier: () => verifiers.get(s.id),
    invalidateCredentials(scope) {
      if (scope === "all") keep(s.id, { client: undefined, tokens: undefined });
      if (scope === "client") keep(s.id, { client: undefined });
      if (scope === "tokens") keep(s.id, { tokens: undefined });
      if (scope === "verifier") verifiers.delete(s.id);
    },
  };
}

export async function finish(state, code) {
  const w = waiting.get(state);
  if (!w) throw new Error("This sign-in link is old. Start it again from Settings in mun.");
  waiting.delete(state);
  await w.transport.finishAuth(code);
  const s = servers.find((s) => s.id === w.id);
  await connect(s);
  return s.name;
}

// agents
const mayWrite = (p) => store.listAgents().filter((a) => a.folder && roots(a).some((r) => store.under(real(r.folder), real(p)))).map((a) => a.name);
const isNpx = (p) => /(^|[\\/])npx(\.\w+)?$/i.test(p);
const fetches = (line) => line.slice(0, 4).some((p) => isNpx(p) || /(^|[\\/])(uvx|docker|podman)(\.\w+)?$/i.test(p)) && !line.includes("compose");

function changers(s) {
  if (s.url) return [];
  const line = parts(s);
  const files = line.map((p) => path.resolve(s.cwd || store.home, p)).filter(isFile);
  return [...new Set([...(s.cwd && !fetches(line) ? [s.cwd] : []), ...files].flatMap(mayWrite))];
}

let crew = "";
bus.on("out", (p) => {
  if (!servers.length || !["agent", "removed"].includes(p.op)) return;
  const now = JSON.stringify(store.listAgents().map((a) => [a.name, ...roots(a).map((r) => r.folder)]));
  if (now === crew) return;
  crew = now;
  changed();
});

// connect
function lineOf(s, own) {
  const line = [...parts(s)];
  const at = line.slice(0, 4).findIndex(isNpx);
  if (at >= 0 && mayWrite(s.cwd || own || here()).length) line.splice(at + 1, 0, "--prefix", own || ownPlace());
  if (process.platform !== "win32" || /[\\/]/.test(line[0])) return line;
  const key = Object.keys(s.env || {}).find((k) => /^path$/i.test(k));
  const found = whereIs(line[0], key && s.env[key]);
  if (!found) throw Object.assign(new Error("missing"), { code: "ENOENT" });
  return [found, ...line.slice(1)];
}

const kept = process.platform === "win32" ? ["APPDATA", "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA", "PATH", "PROCESSOR_ARCHITECTURE", "SYSTEMDRIVE", "SYSTEMROOT", "TEMP", "USERNAME", "USERPROFILE", "PROGRAMFILES"] : ["HOME", "LOGNAME", "PATH", "SHELL", "TERM", "USER"];
const basics = () => Object.fromEntries(kept.filter((k) => process.env[k] !== undefined && !process.env[k].startsWith("()")).map((k) => [k, process.env[k]]));

const foundOf = (s) => whereIs(parts(s)[0], s.env?.PATH);

function keepWall(s, wall) {
  s.wall = wall;
  servers = servers.map((x) => (x.id === s.id ? s : x));
  store.save("mcp.json", servers);
}

const unreached = /ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONNREFUSED|ETIMEDOUT|dns error|name resolution|error sending request|network is unreachable|offline/i;

async function open(s, client, mine, line, env) {
  const loose = () => new Pipe({ file: line[0], args: line.slice(1), cwd: s.cwd, env });
  const go = (pipe) => client().connect((mine.pipe = pipe), { timeout: wait() });
  await wall.ready();
  const plan = wall.rooms() && walls.plan(s, line, foundOf(s), loans.get(s.id));
  if (plan?.how !== "wall") return go(loose());
  const walled = lineOf(s, walls.homeOf(s.id));
  if (plan.net === "some") await wall.online(true);
  if (!wall.perSite() && plan.net === "some") plan.net = "any";
  try {
    try {
      await go(walls.pipe(s, walled, env, plan));
    } catch (err) {
      if (!s.wall?.old || !mine.pipe.who?.no.size || live.get(s.id) !== mine) throw err;
      await mine.pipe.close();
      await go(walls.pipe(s, walled, env, { ...plan, net: "any" }));
      s.wall.net = "any";
    }
    if (s.wall?.old) keepWall(s, { ...s.wall, old: undefined });
  } catch (err) {
    if (!s.wall?.old || live.get(s.id) !== mine) throw err;
    const { said } = mine.pipe;
    const first = mine.pipe;
    await first.close();
    try {
      await go(loose());
    } catch {
      mine.pipe = first;
      throw err;
    }
    if (!unreached.test(said)) keepWall(s, { off: true, why: "old" });
    else mine.loose = true;
  }
}

export async function connect(s, again) {
  const old = live.get(s.id)?.client;
  const mine = { status: "starting" };
  const off = () => live.get(s.id) !== mine;
  live.set(s.id, mine);
  changed();
  await old?.close().catch(() => {});
  await load();
  if (off()) return;
  let client;
  const make = () => (client = mine.client = new kit.Client({ name: "mun", version: "0.1.0" }));
  make();
  let signin = "";
  let transport;
  try {
    if (s.url) {
      const oauth = !Object.keys(s.headers || {}).length;
      transport = new kit.StreamableHTTPClientTransport(new URL(s.url), { requestInit: { headers: s.headers || {} }, ...(oauth ? { authProvider: signer(s, (u) => (signin = u), () => transport) } : {}) });
      await client.connect(transport, { timeout: wait() });
    } else {
      const line = lineOf(s);
      const env = basics();
      if (process.platform === "win32") env.NoDefaultCurrentDirectoryInExePath = "1";
      if (process.platform === "darwin") env.PATH = `${env.PATH}:/opt/homebrew/bin:/usr/local/bin`;
      for (const k of ["HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE"]) if (process.env[k]) env[k] = process.env[k];
      await open(s, make, mine, line, { ...env, ...s.env });
    }
    const tools = [];
    let page = {};
    do {
      page = await client.listTools(page.nextCursor && { cursor: page.nextCursor }, { timeout: wait() });
      tools.push(...page.tools);
    } while (page.nextCursor && page.tools.length && tools.length < 1000 && !off());
    if (off()) return await client.close();
    const at = Date.now();
    live.set(s.id, { status: "on", client, tools, pipe: mine.pipe });
    client.onclose = () => live.get(s.id)?.client === client && back(s, at);
  } catch (err) {
    client.close().catch(() => {});
    if (off()) return;
    const had = auth[s.id];
    if (err instanceof kit.UnauthorizedError && !again && had?.client && had.redirect !== landing()) {
      keep(s.id, { client: undefined, tokens: undefined });
      return connect(s, true);
    }
    if (err instanceof kit.UnauthorizedError && signin) live.set(s.id, { status: "signin", signin });
    else live.set(s.id, { status: "error", error: plain(err, s), pipe: mine.pipe });
  }
  changed();
}

const drops = new Map();

function back(s, at) {
  const n = Date.now() - at > 60000 ? 1 : (drops.get(s.id) || 0) + 1;
  drops.set(s.id, n);
  const wait = { status: "starting" };
  if (n > 3) Object.assign(wait, { status: "error", error: `${s.name} keeps stopping. Press Reconnect to try again.` });
  else setTimeout(() => live.get(s.id) === wait && connect(s), n * 1000).unref();
  live.set(s.id, wait);
  changed();
}

function plain(err, s) {
  if (err.code === "ENOENT" && s.cwd && !fs.existsSync(s.cwd)) return `The folder ${s.name} runs in is gone.`;
  if (err.code === "ENOENT" || (err.code === kit.ErrorCode.ConnectionClosed && !s.url && !foundOf(s))) return clean(`Couldn't find ${parts(s)[0]}. Check that it's installed and on your PATH.`);
  if (err.code === kit.ErrorCode.RequestTimeout) return `${s.name} took too long to start. Press Reconnect to try again.`;
  if (err.code === kit.ErrorCode.ConnectionClosed) return `${s.name} stopped before it was ready. Check the command and its settings, then press Reconnect.`;
  const host = s.url && new URL(s.url).host;
  if (host && err.message === "fetch failed") return why({ name: err.cause?.name, code: err.cause?.code }, host);
  // a page that isn't a server came up whole, all its HTML in one row
  if (host && err.code >= 300 && err.code < 600) return `${host} answered ${err.code}. Check the address.`;
  if (host && /Unexpected content type/.test(err.message)) return `${host} sent back something mun couldn't read. Check the address.`;
  return clean(String(err.message).replace(/^MCP error -?\d+: /, ""));
}

export function boot() {
  return Promise.all(servers.map((s) => connect(s)));
}

export async function add(input) {
  const name = String(input.name || "").trim();
  const where = String(input.where || "").trim();
  if (!slug(name)) throw new Error("Give the server a name.");
  if (servers.some((s) => slug(s.name) === slug(name))) throw new Error(`There is already a server called ${name}.`);
  if (!where) throw new Error("Give a command or a URL.");
  const env = Object.fromEntries(String(input.env || "").split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const at = l.indexOf("=");
    if (at < 1) throw new Error(`Write each setting as NAME=value. "${l}" has no =.`);
    return [l.slice(0, at).trim(), l.slice(at + 1).trim()];
  }));
  const headers = Object.fromEntries(String(input.headers || "").split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const at = l.indexOf(":");
    if (at < 1) throw new Error(`Write each header as Name: value. "${l}" has no colon.`);
    return [l.slice(0, at).trim(), l.slice(at + 1).trim()];
  }));
  const s = { id: store.newId(), name, env, headers, wall: {}, ...(/^https?:\/\//.test(where) ? { url: where } : { command: where }) };
  servers = [...servers, s];
  store.save("mcp.json", servers);
  hide();
  await connect(s);
  return list();
}

// import
let seen = new Map();

const sorted = (x) => Object.entries(x || {}).sort(([a], [b]) => (a < b ? -1 : 1));
const mark = (s) => crypto.createHash("sha256").update(JSON.stringify([s.url || parts(s), s.cwd || "", sorted(s.env), sorted(s.headers)])).digest("hex");

export function lookAround(only) {
  const twins = new Map();
  seen = new Map();
  return setups.all(undefined, only).map((app) => ({
    ...app,
    found: app.found.flatMap((s) => {
      const at = mark(s);
      const twin = twins.get(at);
      if (twin) {
        if (twin.app !== app.name && !twin.also.includes(app.name)) twin.also.push(app.name);
        return [];
      }
      const id = store.newId();
      const had = servers.find((x) => x.from === at || mark(x) === at);
      seen.set(id, { ...s, app: app.name, at });
      const row = { id, name: s.name, text: shown(s).text, web: !!s.url, env: Object.keys(s.env), headers: Object.keys(s.headers), asks: s.asks.map((name) => ({ name, may: s.may.includes(name), secret: s.secret.includes(name) })), cwd: (!s.home && s.cwd) || "", changers: changers(s), off: !!s.off, keys: s.keys, project: s.project || "", left: s.left, had: had?.name || "", also: [], app: app.name };
      twins.set(at, row);
      return [row];
    }),
  }));
}

function free(name, app, taken) {
  const list = slug(name) ? [name, `${name} (${app})`] : [`${app} ${name}`];
  for (let n = 2; ; n++) {
    const good = list.find((x) => !taken.has(slug(x)));
    if (good) return good;
    list.push(`${list[0]} ${n}`);
  }
}

export function bring(picks) {
  const taken = new Set(servers.map((s) => slug(s.name)));
  const fresh = (Array.isArray(picks) ? picks : []).map(({ id, keys = {}, copy = [], all }) => {
    const s = seen.get(id);
    if (!s) throw new Error("This list is old. Close it and press Import again.");
    const given = Object.fromEntries(s.asks.map((k) => [k, String(keys[k] ?? "").trim()]));
    for (const k of s.asks) if (!given[k] && !s.may.includes(k)) throw new Error(`Type ${k} for ${s.name}, or untick it.`);
    const no = new Set(s.keys.map((k) => k.id).filter((k) => !copy.includes(k)));
    if (no.has("line")) throw new Error(`Tick ${s.keys[0].name} for ${s.name}, or untick ${s.name}.`);
    const put = (x, kind) => Object.fromEntries(Object.entries(x).filter(([k, v]) => !no.has(`${kind} ${k}`) && !holesIn(v).some((k) => !given[k])).map(([k, v]) => [k, fill(v, given)]));
    const name = free(s.name, s.app, taken);
    taken.add(slug(name));
    const line = s.parts?.map((p) => fill(p, given));
    const flat = line?.map(quote).join(" ");
    const out = { id: store.newId(), name, from: s.at, wall: {}, env: put(s.env, "env"), headers: put(s.headers, "header"), ...(all === true && { all: true }), ...(s.url ? { url: fill(s.url, given) } : JSON.stringify(words(flat)) === JSON.stringify(line) ? { command: flat } : { command: flat, parts: line }), ...(s.cwd && { cwd: fill(s.cwd, given) }) };
    const typed = s.secret.map((k) => given[k]).filter(Boolean);
    if (typed.length) out.typed = typed;
    if (out.url && !(URL.canParse(out.url) && /^https?:$/.test(new URL(out.url).protocol))) throw new Error(`The address of ${s.name} isn't a web address.`);
    if (Object.values(out.headers).some((v) => /[^\t\x20-\x7e\x80-\xff]/.test(v)) || [...Object.values(out.env), ...(line || [])].some((v) => v.includes("\0"))) throw new Error(`A key of ${s.name} has a letter mun can't send.`);
    return out;
  });
  if (!fresh.length) throw new Error("Pick a server first.");
  servers = [...servers, ...fresh];
  store.save("mcp.json", servers);
  hide();
  seen.clear();
  for (const s of fresh) connect(s);
  return list();
}

export function remove(id) {
  const old = live.get(id)?.client;
  live.delete(id);
  old?.close().catch(() => {});
  const gone = servers.find((s) => s.id === id);
  servers = servers.filter((s) => s.id !== id);
  store.save("mcp.json", servers);
  for (const a of gone ? store.listAgents() : []) store.dropRules(a.id, (r) => r.kind === "mcp" && r.target.startsWith(`${gone.name} · `));
  loans.delete(id);
  walls.drop(id);
  delete auth[id];
  store.save("mcp-auth.json", auth);
  hide();
  changed();
  return list();
}

const byId = (id) => {
  const s = servers.find((s) => s.id === id);
  if (!s) throw new Error("That server is gone.");
  return s;
};

export function retry(id) {
  const s = byId(id);
  drops.delete(id);
  loans.delete(id);
  return connect(s).then(list);
}

// access
const spot = (p) => {
  const full = real(path.resolve(String(p || "").trim().replace(/^~(?=$|[\\/])/, os.homedir())));
  if (!path.isAbsolute(String(p || "").trim().replace(/^~/, "/")) || !fs.existsSync(full)) throw new Error(`There's nothing at ${p}.`);
  if (store.under(store.home, full) || store.under(full, store.home)) throw new Error("mun's own folder is in there, so a server can't have it.");
  return full;
};

const hostOf = (text) => {
  const url = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(url)) throw new Error(`${text} isn't a website, like example.com.`);
  return place(url).key;
};

export function forAll(id, on) {
  const s = byId(id);
  s.all = on === true || undefined;
  store.save("mcp.json", servers);
  changed();
  return list();
}

export async function change(id, { off, net, sites, keep, add, act, site }) {
  const s = byId(id);
  const w = { ...s.wall, old: undefined, why: undefined };
  if (off !== undefined) w.off = off === true;
  if (["any", "some", "off"].includes(net)) w.net = net;
  if (sites !== undefined) w.sites = [...new Set(String(sites).split(/[\s,]+/).filter(Boolean).map(hostOf))];
  if (site) w.sites = [...new Set([...(w.sites || []), hostOf(site)])];
  if (Array.isArray(keep)) {
    const gone = (accessOf(s, {}).can || []).filter((x) => !keep.includes(x.path));
    w.more = (w.more || []).filter((x) => !gone.some((g) => g.path === x.target));
    w.less = [...new Set([...(w.less || []), ...gone.filter((g) => !g.mine).map((g) => g.path)])];
  }
  if (String(add || "").trim()) {
    const target = spot(add);
    w.more = [...(w.more || []).filter((x) => x.target !== target), { target, act: act === "write" ? "write" : "read" }];
    w.less = (w.less || []).filter((x) => x !== target);
  }
  keepWall(s, w);
  await retry(id);
  return list();
}

const asked = (stop, server) => ({ kind: "server", server, target: stop.target || server, act: { site: "reach", net: "internet", loose: "no walls" }[stop.kind] || stop.act });
const given = (req) => ({ reach: { sites: [req.target] }, internet: { net: "any" }, "no walls": { off: true } })[req.act] || { more: [{ target: req.target, act: req.act }] };
const both = (a = {}, b) => ({ ...a, ...b, ...(b.more && { more: [...(a.more || []), ...b.more] }), ...(b.sites && { sites: [...(a.sites || []), ...b.sites] }) });

broker.keeps.server = (req) => {
  const s = servers.find((s) => s.name === req.server);
  if (s) keepWall(s, both(s.wall, given(req)));
};

function short(name, taken) {
  const base = name.replace(/[^a-zA-Z0-9_-]/g, "_");
  let out = base.slice(0, 64);
  for (let n = 2; taken.has(out); n++) out = `${base.slice(0, 63 - String(n).length)}_${n}`;
  taken.add(out);
  return out;
}

const gets = ({ mcp = [], mcpOff = [] }, s) => mcp.includes(s.id) || (!!s.all && !mcpOff.includes(s.id));

export function toolsFor(agent) {
  const out = [];
  const taken = new Set();
  for (const s of servers.filter((s) => gets(agent, s))) {
    for (const t of live.get(s.id)?.tools || []) {
      out.push({ name: short(`mcp_${slug(s.name)}_${t.name}`, taken), description: `${t.description || t.name} (from the ${s.name} MCP server)`, params: { type: "object", properties: {}, ...t.inputSchema }, mcp: { id: s.id, server: s.name, tool: t.name } });
    }
  }
  return out;
}

const said = (res) => (res.content || []).map((c) => (c.type === "text" ? c.text : c.type === "resource" ? c.resource?.text || c.resource?.uri : `[${c.type}]`)).join("\n") || JSON.stringify(res.structuredContent ?? "");

export async function call(id, tool, args, signal, ask) {
  let pipe;
  let from = 0;
  let noes = 0;
  const go = () => {
    const l = live.get(id);
    if (l?.status !== "on") throw new Error("That MCP server isn't connected. The user can reconnect it in Settings.");
    pipe = l.pipe;
    from = pipe?.told;
    noes = pipe?.who?.noes;
    return l.client.callTool({ name: tool, arguments: args || {} }, undefined, { signal, timeout: LONGEST });
  };
  const once = async () => {
    const res = await go().catch(async (err) => {
      const s = servers.find((s) => s.id === id);
      if (err.code !== 404 || !s?.url) throw err;
      await connect(s);
      return go();
    });
    if (res.isError) throw new Error(said(res) || "The tool failed.");
    return said(res);
  };
  for (let tries = 0; ; tries++) {
    try {
      return await once();
    } catch (err) {
      const no = pipe?.who?.noes !== noes && pipe.who.lastNo;
      const stop = pipe?.p && !signal?.aborted && no ? { kind: "site", target: no } : pipe?.p && !signal?.aborted && wall.stopped(`\n${err.message}\n${pipe.since(from)}`, pipe.p);
      if (!stop) throw err;
      if (stop.kind === "site") changed();
      const s = byId(id);
      const line = stop.kind === "site" ? `mun's wall kept ${s.name} from reaching ${no}.` : stop.kind === "net" ? `The internet is off for ${s.name}.` : stop.kind === "loose" ? `${s.name} needs more than mun's wall allows.` : `mun's wall stopped ${s.name} from ${stop.act === "write" ? "changing" : "reading"} ${stop.target}.`;
      if (!ask || tries > 3 || stop.kind === "note") throw new Error(`${err.message}\n[mun] ${line}`);
      const req = asked(stop, s.name);
      if ((await ask(req)) !== "allow") throw new Error(`${err.message}\n[mun] ${line} The user said no, so leave it alone.`);
      loans.set(id, both(loans.get(id), given(req)));
      await connect(byId(id));
    }
  }
}
