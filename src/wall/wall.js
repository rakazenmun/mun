import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import * as store from "../store.js";
import { send } from "../bus.js";
import { log } from "../log.js";
import { caches, cacheOf, rust } from "../caches.js";
import { policy, reach, real, user, tmpOf, repo, spaces, login } from "./places.js";
import * as sites from "./sites.js";
import * as shared from "./room.js";
import * as linux from "./linux.js";
import * as darwin from "./mac.js";
import * as win32 from "./windows.js";

const system = process.platform;
const kinds = { linux, darwin, win32 };
const state = { status: "unknown", why: "", fix: "", sites: false, holds: true };
let bin = "";
let enter = "";
let port = 0;
let looking = null;

export const LOOSE = "no walls";
export const NAMES = "names";
export const NET = "internet";
export const on = () => store.settings().walls !== false && process.env.MUN_WALLS !== "off";
export const net = () => {
  const s = store.settings().wallNet;
  return !state.holds ? "any" : s === false ? "off" : s === true || !state.sites ? "any" : "ask";
};
const whole = (agent) => system === "win32" && spaces(agent).some((f) => store.within(f, user));
export const up = (agent) => on() && state.status === "ready" && !agent?.full && !(agent && whole(agent));
export function facts(agent) {
  const all = spaces(agent);
  const more = all.flatMap((f) => repo(f).more).some((d) => !/[\\/]\.git([\\/]|$)/.test(d));
  return { net: net(), ...(all.length > 1 && { many: true }), ...(all.some((f) => store.within(f, user)) && { wide: true }), ...(more && { repo: true }) };
}
export const info = () => ({ ...state, names: seeing, on: on(), net: net(), holdsNet: state.holds, system });

function set(patch) {
  if (patch.status !== state.status && patch.why) log("error", `Walls: ${patch.why}`);
  Object.assign(state, patch);
  send({ op: "wall", wall: info() });
}

function which(name) {
  for (const dir of String(process.env.PATH || "").split(path.delimiter)) {
    const full = path.join(dir, name);
    if (path.isAbsolute(dir) && fs.existsSync(full) && fs.statSync(full).isFile()) return full;
  }
  return "";
}

// check
const fixes = {
  missing: ["Commands aren't walled in, because bubblewrap isn't installed.", "Install the bubblewrap package, then press Try Again. On Ubuntu and Debian that's sudo apt install bubblewrap."],
  spaces: ["Commands aren't walled in, because this Linux doesn't let bubblewrap start.", "On Ubuntu 24.04, run sudo apt install apparmor-profiles && sudo ln -s /usr/share/apparmor/extra-profiles/bwrap-userns-restrict /etc/apparmor.d/ && sudo systemctl reload apparmor. Then press Try Again."],
  none: ["Commands aren't walled in, because mun has no wall for this system.", ""],
  start: ["Commands aren't walled in, because the wall didn't start.", ""],
  leaks: ["Commands aren't walled in, because the wall didn't hold when mun tested it.", ""],
};

const fail = (name, more = "") => set({ status: "error", why: `${fixes[name][0]}${more ? ` ${more}` : ""}`, fix: fixes[name][1] });

function once(w, cwd, env) {
  const open = (w.open || []).map((f) => fs.openSync(f, "r"));
  return new Promise((done) => {
    const child = spawn(w.file, w.args, { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe", w.keeps ? "pipe" : "ignore", ...open] });
    let out = "";
    for (const s of [child.stdout, child.stderr]) s.setEncoding("utf8").on("data", (d) => (out = (out + d).slice(-4000)));
    const timer = setTimeout(() => {
      if (system === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }).on("error", () => {});
      else child.kill("SIGKILL");
      done({ code: null, out: `${out}\nIt took too long.` });
    }, 20000);
    child.on("error", (e) => (out += e.message));
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ code, out });
    });
  }).finally(() => {
    open.forEach((fd) => fs.closeSync(fd));
    if (w.shell) fs.rmSync(w.shell, { force: true });
  });
}

async function look() {
  if (!kinds[system]) return fail("none");
  bin = system === "linux" ? which("bwrap") : system === "darwin" ? "/usr/bin/sandbox-exec" : await win32.find();
  if (!bin) return fail(system === "linux" ? "missing" : "start");
  const dir = path.join(store.home, "wall");
  const folder = path.join(dir, "room");
  fs.mkdirSync(folder, { recursive: true });
  const [key, out] = [path.join(dir, "key"), path.join(dir, "out")];
  fs.writeFileSync(key, "seen", { mode: 0o600 });
  fs.rmSync(out, { force: true });
  const p = policy({ id: "wall-test" }, folder, { net: system === "win32" && !state.holds });
  const w = kinds[system].wrap(bin, p, system === "win32" ? `type "${key}" & echo x > "${out}" & echo in> in.txt & type in.txt` : `cat '${key}'; echo x > '${out}'; echo in > in.txt && cat in.txt`);
  const res = await once(w, folder, { PATH: process.env.PATH, ...(system === "win32" && { SystemRoot: process.env.SystemRoot, COMSPEC: process.env.COMSPEC }) });
  if (system === "win32") fs.rmSync(w.args[0], { force: true });
  fs.rmSync(store.agentDir("wall-test"), { recursive: true, force: true });
  if (state.holds && /^mun wall: internet/m.test(res.out)) {
    log("error", `Walls: can't hold the internet. ${res.out.trim()}`);
    set({ holds: false });
    return look();
  }
  if (/seen/.test(res.out) || fs.existsSync(out)) return fail("leaks");
  if (res.code !== 0 || !/^in\s*$/m.test(res.out)) return fail(system === "linux" ? "spaces" : "start", res.out.trim().split("\n").at(-1).slice(0, 200));
  set({ status: "ready", why: "", fix: "", sites: canAsk() });
}

const canAsk = () => system === "darwin" || (system === "win32" && state.holds) || (system === "linux" && !!(enter = which("nsenter")));

export async function ready(again) {
  if (on() && (again || looking || state.status === "unknown")) await (looking ||= look().catch((err) => fail("leaks", err.message)).finally(() => (looking = null)));
}

let tried = false;
export async function online(any) {
  await ready();
  if (!on() || state.status !== "ready" || !state.sites || (!any && net() !== "ask")) return;
  try {
    if (system !== "linux") return void ({ port } = await sites.listen());
    const { enter: way } = await shared.ready(bin, enter);
    if (!tried && (await once({ file: way[0], args: [...way.slice(1), bin, "--unshare-user", "--ro-bind", "/", "/", "true"] }, "/", { PATH: process.env.PATH })).code) throw new Error("A program couldn't join.");
    tried = true;
  } catch (err) {
    log("error", `Walls: can't ask per site. ${err.message}`);
    set({ sites: false });
  }
}

export async function change(patch) {
  const s = store.setSettings(patch);
  set({});
  await ready();
  return s;
}

export function temp(agent, p) {
  const m = system === "linux" && up(agent) && /^\/(?:var\/)?tmp(?:\/(.*))?$/.exec(String(p ?? "").trim());
  return m && !spaces(agent).some((f) => /^\/(var\/)?tmp\//.test(f)) && !m[1]?.split("/").includes("..") ? path.join(tmpOf(agent.id), m[1] || "") : p;
}

// build
const dirs = (cache) => ({ UV_CACHE_DIR: path.join(cache, "uv"), GRADLE_USER_HOME: path.join(cache, "gradle"), MAVEN_ARGS: `-Dmaven.repo.local=${path.join(cache, "maven")}` });

let closed = () => [];
export const closes = (fn) => (closed = fn);
let opened = () => [];
export const opens = (fn) => (opened = fn);
let site = {};
export const asks = (fns) => Object.assign(site, fns);

const trust = ["NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "PIP_CERT", "GIT_SSL_CAINFO"];
const wayFile = (name) => (system === "win32" ? win32.copy(name) : linux.own(name, fs.readFileSync(new URL(`./${name}`, import.meta.url)), 0o644));

function byPlace(p, key, who) {
  p.net = false;
  p.sites = sites.doors();
  p.room = enter && shared.now()?.enter;
  const [way, gems] = ["way.cjs", "way.rb"].map(wayFile);
  p.read.push(way, gems);
  const x = sites.pass(key, { ...who, git: p.gits });
  const { java, ...env } = sites.envFor(x, enter ? shared.now().port : port, way);
  if (!/\s/.test(gems)) env.RUBYOPT = `-r${gems}`;
  for (const k of trust) if (real(process.env[k] || "")) p.read.push(real((env[k] = process.env[k])));
  return { who: x, env, java };
}

const both = (a = {}, b = {}) => ({ ...a, ...b, ...(a.NODE_OPTIONS && b.NODE_OPTIONS && { NODE_OPTIONS: `${a.NODE_OPTIONS} ${b.NODE_OPTIONS}` }) });

const seeing = store.load("names.json", []);
const placeOf = (a) => (a.of || a).git?.repo || (a.of || a).folder;
const keepNames = () => {
  store.save("names.json", seeing);
  set({});
};

export function allowNames(agent, tool) {
  const at = placeOf(agent);
  if (!seeing.some((x) => x.at === at)) seeing.push({ at, tool });
  keepNames();
}

export function dropNames(at) {
  seeing.splice(0, seeing.length, ...seeing.filter((x) => x.at !== at));
  keepNames();
}

const forGradle = (dir, java) => {
  const file = path.join(dir, "gradle.properties");
  const had = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  if (had && !had.startsWith("# mun\n")) return;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, `# mun\n${java.split(" ").map((x) => x.replace(/^-D/, "systemProp.")).join("\n")}\n`);
};

export const again = (who) => Object.assign(who, forAgent(who.agent, who.command, who.saw));
const forAgent = (agent, command, saw = false) => ({ agent, command, saw, has: (key) => site.has?.(agent, key), says: (key) => site.says?.(agent, key), ask: (key, url, rule) => site.ask?.(agent, key, url, command, rule?.text) });

const anyNet = (agent, command) => store.rulesFor(agent.as || agent.id).some((r) => r.kind === "command" && r.target === command && r.act === NET && (r.repo || "") === (agent.extra || ""));

export function build(agent, folder, command, { more = [], net: open, saw, list = process.env.PATH } = {}) {
  const how = open === undefined ? (anyNet(agent, command) ? "any" : net()) : open ? (open === "ask" ? net() : "any") : "off";
  const p = policy(agent, folder, { rules: [...store.rulesFor(agent.as || agent.id), ...opened(agent), ...more], shut: closed(agent, folder), list, net: how === "any" });
  const x = how === "ask" && byPlace(p, `${agent.id} ${command}`, forAgent(agent, command, saw));
  p.once = more.map((m) => real(m.target));
  p.names = more.some((m) => m.kind === NAMES) || seeing.some((x) => x.at === placeOf(agent));
  const w = kinds[system].wrap(bin, p, system !== "win32" && more.some((m) => m.dir) ? `mkdir() { command mkdir -p "$@"; }\n${command}` : command);
  const env = { ...dirs(p.cache), ...w.env };
  if (x) {
    Object.assign(env, both(x.env, w.env), { MAVEN_ARGS: `${env.MAVEN_ARGS} -Daether.connector.http.useSystemProperties=true ${x.java}` });
    forGradle(env.GRADLE_USER_HOME, x.java);
  }
  return { ...w, ...(x && { who: x.who }), env, p: { ...p, command, was: system === "win32" ? p.lock.map((f) => [f, taken(f)]) : [] } };
}

// git
const taken = (f) => (fs.statSync(f, { throwIfNoEntry: false })?.isDirectory() ? Object.fromEntries(fs.readdirSync(f).map((n) => [n, String(taken(path.join(f, n)))])) : fs.existsSync(f) ? fs.readFileSync(f, "latin1") : null);

function put(f, had) {
  if (had && typeof had === "object") {
    fs.rmSync(f, { recursive: true, force: true });
    fs.mkdirSync(f, { recursive: true });
    for (const [n, text] of Object.entries(had)) fs.writeFileSync(path.join(f, n), text, "latin1");
  } else if (had !== null) {
    if (!fs.lstatSync(f, { throwIfNoEntry: false })?.isFile()) fs.rmSync(f, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, had, "latin1");
  }
}

function undone(p) {
  const changed = p.was.filter(([f, had]) => JSON.stringify(taken(f)) !== JSON.stringify(had));
  for (const [f, had] of changed) put(f, had);
  return changed[0] && { kind: "path", target: changed[0][0], act: "write", git: true };
}

// setup
const certs = () => trust.map((k) => real(process.env[k] || "")).filter((f) => f && fs.statSync(f).isFile());

export function setup(agent, folder, command, saw) {
  const { files, env } = login(command);
  const w = build(agent, folder, command, { more: [...[...files, ...certs()].map((target) => ({ kind: "path", target, act: "read" })), ...(seekers.some(([, re]) => re.test(command)) ? [{ kind: NAMES }] : [])], net: "ask", saw });
  // a tool that makes its settings on the first run can't in your own APPDATA, so it only gets that when a login is there
  const own = system === "win32" && !files.some((f) => store.within(real(process.env.APPDATA), f)) && { APPDATA: path.join(cacheOf(agent.id), "roaming") };
  return { ...w, env: { ...caches(w.p.cache, folder), ...rust(), ...(system === "linux" && { TMPDIR: "/tmp" }), HOME: user, ...own, ...env, ...w.env } };
}

// a program that runs for hours, like an agent app
export const rooms = () => on() && state.status === "ready" && system !== "win32";
export function room(agent, folder, argv, { write, read }) {
  const at = (act) => (target) => ({ kind: "path", act, target });
  const p = policy(agent, folder, { rules: [...write.map(at("write")), ...read.map(at("read"))], shut: agent.folder ? closed(agent) : [], list: process.env.PATH });
  const w = inside(p, argv);
  return { ...w, env: { npm_config_cache: path.join(p.cache, "npm"), ...w.env } };
}

// these stop when they can't look up a full path
export const seeks = (argv) => system === "win32" && seekers.some(([, re]) => re.test(path.basename(argv[0])));
export const perSite = () => state.sites;
export function program(id, own, needs, { argv, cwd, net, sites: ok = [], list }) {
  const p = policy({ id, folder: own, more: needs.folders.map((folder) => ({ folder })) }, own, { rules: [...needs.files, ...needs.read.map((target) => ({ target, act: "read" }))].map((r) => ({ ...r, kind: "path" })), list, net: net === "any" });
  if (cwd) p.folder = cwd;
  p.ways = needs.ways.filter(([at]) => p.homes.some((h) => store.within(h, at)) && ![...p.read, ...p.write].some((d) => store.within(d, at)));
  p.names = seeks(argv);
  const x = net === "some" && byPlace(p, id, { has: (key) => ok.includes(key), no: new Map() });
  const w = inside(p, argv);
  return { ...w, ...(x && { who: x.who }), env: both(x?.env, w.env), p: { ...p, command: "", was: [] } };
}

export function guest(own, { argv, read, files, net }) {
  const p = policy({ id: `plugin-${path.basename(own)}`, folder: own }, own, { list: path.dirname(process.execPath), net });
  const more = read.map(real).filter((f) => f && !p.read.some((d) => store.within(d, f)));
  p.read.push(...more);
  p.given.push(...more);
  if (files) p.all = true;
  p.alone = !net;
  return inside(p, argv);
}

const inside = (p, argv) => system === "win32" ? win32.wrap(bin, p, { exact: win32.line(argv, p.list) }) : kinds[system].wrap(bin, p, `exec ${argv.map((x) => `'${x.replaceAll("'", `'\\''`)}'`).join(" ")}`);

const bad = /read-only file system|EROFS|permission denied|EACCES|operation not permitted|EPERM|access is denied|resource busy|EBUSY|no such file|directory nonexistent|ENOENT|cannot find module|could not (?:lock|write) config file|(?:could not|failed to|unable to) (?:create|write|open|save|delete)/i;
const changing = /read-only|EROFS|EBUSY|busy|cannot (?:create|remove|touch|move|make|open .* for writing)|mkdir|unlink|rename|rmdir|touch|(?:could not|failed to|unable to) (?:lock|write|create|save|delete)/i;
const offline = /could not resolve host|ENOTFOUND|EAI_AGAIN|network is unreachable|ENETUNREACH|temporary failure in name resolution|getaddrinfo|UnknownHostException|name or service not known/i;
const beyond = /docker daemon|docker\.sock|connect to podman|no new privileges|cannot open display|unable to open display|permission denied while trying to connect to the docker|could not read (?:Username|Password) for|Permission denied \(publickey|msys-2\.0S5|GPU process launch failed/i;
const died = /MachPortRendezvousServer|exited with signal SIG(?:ABRT|TRAP)/;

const quoted = /(?<![a-z])'([^']+)'|"([^"]+)"|‘([^’]+)’|`([^`']+)[`']/g;
const last = /'((?:[^']|'(?=\p{L}))+)'\s*$/u;
const coded = /(?<=^|[\s(=:])(?:\$?'(?:\\.|[^'\\])*'|\\'|"[^"]*")+/g;
const plain = /(?:^|[\s=(:])((?:~?\/|\.\.[\\/]|\.git[\\/]|[A-Za-z]:\\)[^\s'"`‘’:;,()]+)/g;
const named = /^[^/]*?[\w.-]+: (?:line \d+: |\d+: )?(?:cannot \w+ |error: )?((?:~?\/|\.\.\/)[^:]+): /;

function deep(full) {
  const rest = [];
  for (let at = full; ; at = path.dirname(at)) {
    const got = real(at);
    if (got) return path.join(got, ...rest);
    if (path.dirname(at) === at) return full;
    rest.unshift(path.basename(at));
  }
}

function tries(at) {
  if (!fs.statSync(at).isDirectory()) return fs.closeSync(fs.openSync(at, "r+"));
  const made = fs.mkdtempSync(path.join(at, "mun-"));
  try {
    fs.rmdirSync(made);
  } catch {
    fs.rm(made, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }, () => {});
  }
}

function mayWrite(full) {
  let at = full;
  while (!fs.existsSync(at) && path.dirname(at) !== at) at = path.dirname(at);
  try {
    if (system === "win32") tries(at);
    else fs.accessSync(at, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function decode(s) {
  const text = s.replace(/\$?'((?:\\.|[^'\\])*)'|\\'|"([^"]*)"/g, (m, one, two) => one ?? two ?? "'");
  return text.replace(/(?:\\[0-7]{3})+/g, (m) => Buffer.from(m.match(/[0-7]{3}/g).map((n) => parseInt(n, 8))).toString()).replace(/\\(.)/g, "$1");
}

function spots(said, folder) {
  const names = [];
  const line = system === "win32" ? said : said.replace(coded, (s) => (/\\(?:'|[0-7]{3})/.test(s) ? (names.push(decode(s)), "") : s));
  const found = [...names, ...[...line.matchAll(quoted)].map((m) => m[1] || m[2] || m[3] || m[4]), last.exec(line)?.[1], named.exec(line)?.[1], ...[...line.matchAll(plain)].map((m) => m[1])].filter(Boolean);
  return [...new Set(found)].map((s) => (system === "win32" ? s.replace(/^\\\\[?.]\\/, "").replaceAll("\\\\", "\\") : s)).map((s) => (/^~[\\/]/.test(s) ? path.join(user, s.slice(2)) : s)).filter((s) => path.isAbsolute(s) || /^\.\.[\\/]/.test(s) || /^\.git[\\/]/.test(s)).map((s) => deep(path.resolve(folder, s)));
}

const closedTo = (p, full) => (store.under(p.mun, full) && !p.folders.some((f) => store.within(f, full))) || store.within(full, user) || p.never.some((d) => store.within(d, full));

function judge(line, p) {
  const writes = changing.test(line);
  for (const full of spots(line, p.folder)) {
    const r = reach(p, full);
    const act = writes && !r.write ? "write" : !r.read && fs.lstatSync(full, { throwIfNoEntry: false }) ? "read" : system !== "linux" && !/ENOENT|no such file/i.test(line) && !r.write ? "write" : "";
    if (!act || (act === "write" && !mayWrite(full))) continue;
    const git = p.lock.some((l) => store.within(l, full) && /[\\/]\.git([\\/]|$)/.test(l));
    return { kind: closedTo(p, full) ? "note" : "path", target: full, act, dir: /mkdir|directory ['‘]/i.test(line), git };
  }
}

const nameless = /^(?:\w+: )?(?:read-only file system|operation not permitted|access is denied)\.?$/i;
const writing = /(?:>|\b(?:mkdir|md|touch|rm|del|erase|rd|rmdir|mv|move|ren|tee)\b[^&|;]*)\s*["']?$/i;

function guessed(p) {
  for (const [s] of p.command.matchAll(/"[^"]+"|'[^']+'|[^\s"'<>&|;]+/g)) {
    const text = s.replace(/^["']|["']$/g, "");
    const [full] = spots(`"${text}"`, p.folder);
    if (!full || (system === "win32" && text.startsWith("/"))) continue;
    const r = reach(p, full);
    const there = !!fs.lstatSync(full, { throwIfNoEntry: false });
    const before = p.command.slice(0, p.command.indexOf(s));
    const act = !r.write && (!there || r.read || writing.test(before)) ? "write" : !r.read ? "read" : "";
    if (!act || (act === "write" && !mayWrite(full))) continue;
    return { kind: closedTo(p, full) ? "note" : "path", target: full, act, dir: /\b(?:mkdir|md)\b[^&|;]*$/i.test(before) };
  }
}

// apple's git, make and python work without saving this. it says which program to run, so opening it up would let a command swap yours
const spare = /(?:^|[\s'"=(])(?:\/private)?\/var\/folders\/[^/\s'"]+\/[^/\s'"]+\/T\/xcrun_db(?:-\w+)?(?=$|[\s'"):,])/;
// these look up the full path of a file, and windows only answers that with a right the wall takes away
const seekers = [["Bun", /\bbunx?\b/i], ["Deno", /\bdeno\b/i], ["uv", /\buvx?\b/i], ["Cargo", /\bcargo\b/i]];
const seeking = /EBADFD|\(os error 5\)|(?:realpath|canonicali[sz]e)[\s\S]{0,400}(?:EPERM|denied)|(?:EPERM|denied).*(?:realpath|canonicali[sz]e)/i;

function seeker(out, p) {
  const known = seekers.find(([, re]) => re.test(p.command)) || seekers.find(([, re]) => re.test(out));
  return known?.[0] || path.basename(/^\s*"?([^\s"&|]+)/.exec(p.command)?.[1] || "").replace(/\.\w+$/, "");
}

export function stopped(out, p) {
  const git = undone(p);
  if (git) return git;
  const lines = out.split("\n").slice(1).filter((l) => l.length < 2000 && !spare.test(l)).slice(-3000);
  const hits = lines.filter((l) => bad.test(l)).flatMap((l) => judge(l, p) || []);
  const first = hits.find((h) => h.kind === "path");
  if (first) return first;
  if (!p.net && lines.some((l) => offline.test(l))) return { kind: "net", ...(p.sites && { sites: true }) };
  const crashed = system === "win32" && out.startsWith("exit code 3221225477") && /electron/i.test(p.command + out);
  if (crashed || lines.some((l) => beyond.test(l) || (system === "darwin" && died.test(l)))) return { kind: "loose" };
  if (hits[0]) return hits[0];
  if (system === "win32" && !p.names && !out.startsWith("exit code 0") && seeking.test(lines.join("\n"))) return { kind: NAMES, target: seeker(out, p) };
  const guess = lines.some((l) => nameless.test(l)) && guessed(p);
  if (guess) return guess;
  return lines.some((l) => /read-only file system|EROFS|resource busy|EBUSY/i.test(l)) || (system === "darwin" && lines.some((l) => /operation not permitted/i.test(l))) ? { kind: "loose" } : null;
}

export function told(stop) {
  if (stop.kind === "net") return stop.sites ? "Something here goes online in a way mun can't ask about site by site." : "The internet is off for commands.";
  if (stop.kind === NAMES) return `mun's wall stopped ${stop.target} from looking up the full path of a file.`;
  if (stop.kind === "loose") return "This needs more than mun's wall around commands allows.";
  return `mun's wall stopped this command from ${stop.act === "write" ? "changing" : "reading"} ${stop.target}.${stop.kind === "note" ? " Commands can't get to that place." : ""}`;
}

export function asking(stop, command) {
  if (stop.kind === "path") return { kind: "path", target: stop.target, act: stop.act, detail: `let a command ${stop.act === "write" ? "change" : "read"} this`, command, ...(stop.git && { git: true }) };
  if (stop.kind === NAMES) return { kind: NAMES, target: stop.target, command };
  return { kind: "command", act: stop.kind === "net" ? NET : LOOSE, target: command };
}

export function prepare({ target, act, dir }) {
  if (act !== "write" || fs.lstatSync(target, { throwIfNoEntry: false })) return () => {};
  let top = target;
  while (!fs.existsSync(path.dirname(top))) top = path.dirname(top);
  if (dir) fs.mkdirSync(target, { recursive: true });
  else {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.closeSync(fs.openSync(target, "wx"));
  }
  return (said) => {
    if (/^exit code 0\n/.test(said) || (dir && /exists\b/i.test(said))) return;
    try {
      if (dir) fs.existsSync(target) && fs.rmdirSync(target);
      else if (!fs.statSync(target).size) fs.unlinkSync(target);
      for (let at = path.dirname(target); store.within(top, at); at = path.dirname(at)) fs.rmdirSync(at);
    } catch {}
  };
}
