import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { Duplex } from "node:stream";
import { spawn, execFile, execFileSync } from "node:child_process";
import { tar } from "./procs.js";
import * as store from "./store.js";
import { send } from "./bus.js";
import { keeper, teller } from "./output.js";
import { log } from "./log.js";
import { inBox } from "./caches.js";
import { roots } from "./roots.js";
import { lookout, swept } from "./git.js";

const LIMIT = 60000;
const lima = path.join(store.home, "lima");
const limaSite = process.env.MUN_LIMA_RELEASE || "https://github.com/lima-vm/lima/releases";
const distro = "Ubuntu";
const state = { status: "off", error: "", pct: null, used: 0, vm: 0, boxes: [], screens: {} };
const ups = new Map();
let starting = null;
let stopper = null;
let measured = 0;
let measuring = null;
let step = "";
let rootless = false;

export const info = () => ({ ...state, on: on(), system: process.platform });
export const on = () => store.settings().boxes === true;
export const used = () => state.used + state.vm;
export const EARLY = "box not ready";

const journal = [];

function note(kind, text, out = "") {
  const entry = { at: Date.now(), kind, text: text.slice(0, 600), out: out.trim().slice(-4000) };
  journal.push(entry);
  if (journal.length > 400) journal.shift();
  send({ op: "boxlog", entry });
}

export const history = () => journal;

function set(patch) {
  if (patch.status && patch.status !== state.status) {
    note("step", `Boxes: ${patch.status}${patch.error ? `. ${patch.error}` : ""}`);
    log(patch.status === "error" ? "error" : "box", patch.error || `Boxes: ${patch.status}`);
  }
  Object.assign(state, patch);
  send({ op: "box", box: info() });
}

function stage(id, now, error = "") {
  if (state.screens[id]?.stage !== now || error) note("screen", `Screen ${id}: ${now}${error ? `. ${error}` : ""}`);
  if (error) log("error", `Screen: ${error}`);
  set({ screens: { ...state.screens, [id]: { stage: now, error } } });
}

const image = () => process.env.MUN_BOX_IMAGE || store.settings().boxImage || "docker.io/library/node:22-bookworm-slim";
const desk = () => process.env.MUN_DESKTOP_IMAGE || "mun-desktop:1";
const recipe = `FROM docker.io/library/debian:bookworm-slim
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends xvfb openbox xdotool ffmpeg imagemagick firefox-esr xterm fonts-dejavu-core ca-certificates curl git python3 nodejs npm && rm -rf /var/lib/apt/lists/*
ENV DISPLAY=:1
`;
const startDesk = "rm -f /tmp/.X1-lock /tmp/.X11-unix/X1; Xvfb :1 -screen 0 1280x800x24 -nolisten tcp -s 0 -dpms & for i in $(seq 150); do xdotool getdisplaygeometry >/dev/null 2>&1 && break; sleep 0.2; done; openbox & for i in $(seq 50); do xdotool get_num_desktops >/dev/null 2>&1 && break; sleep 0.1; done; mkdir -p /tmp/.mun-term; while true; do xterm -xrm '*printerCommand: cat > /tmp/.mun-term/new-$$ && mv /tmp/.mun-term/new-$$ /tmp/.mun-term/at-$$' -xrm '*printerAutoClose: true' -xrm '*printAttributes: 0'; sleep 1; done";
export const W = 1280;
export const H = 800;
export const online = () => store.settings().boxNet !== false;
const mem = () => Math.round((Number(store.settings().boxMemory) || 1) * 1024);

function which(name) {
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    const full = path.join(dir, name);
    if (fs.existsSync(full)) return full;
  }
  return null;
}

const limactl = () => path.join(lima, "bin", "limactl");

function engine() {
  if (process.env.MUN_BOX_ENGINE) return process.env.MUN_BOX_ENGINE.split(" ");
  if (process.platform === "darwin") return [limactl(), "shell", "--workdir", "/", "mun", "nerdctl"];
  // without --exec wsl runs the line through bash first so $() and $VARS ran outside the box
  if (process.platform === "win32") return ["wsl.exe", "-d", distro, "-u", "root", "--exec", "podman"];
  const bin = which("podman") || which("docker");
  return bin ? [bin] : null;
}

const linux = process.platform === "linux";
const selinux = linux && fs.existsSync("/sys/fs/selinux/enforce");
const podman = () => (engine() || []).some((x) => /podman/.test(x));
const docker = () => (engine() || []).some((x) => /docker$/.test(x));

function inside(folder) {
  if (process.platform !== "win32") return folder;
  const m = /^([a-zA-Z]):[\\/](.*)$/.exec(folder);
  return m ? `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, "/")}` : folder;
}

function sh(args, { signal, timeout = 120000, on: kill, bin, quiet, show } = {}) {
  const cmd = bin || engine();
  return new Promise((done) => {
    const child = spawn(cmd[0], [...cmd.slice(1), ...args], { windowsHide: true });
    let out = "";
    let err = "";
    const both = keeper();
    const live = teller(show, both);
    const add = (d, to) => {
      both.add(d);
      live.more();
      if (to === "out" && out.length < LIMIT * 2) out += d;
      if (to === "err" && err.length < LIMIT * 2) err += d;
    };
    child.stdout.setEncoding("utf8").on("data", (d) => add(d, "out"));
    child.stderr.setEncoding("utf8").on("data", (d) => add(d, "err"));
    const stop = () => {
      kill?.();
      try {
        child.kill("SIGKILL");
      } catch {}
    };
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      stop();
    }, timeout);
    signal?.addEventListener("abort", stop, { once: true });
    child.on("error", (e) => add(`\n${e.message}`, "err"));
    const at = Date.now();
    child.on("close", (code) => {
      clearTimeout(timer);
      live.end();
      signal?.removeEventListener("abort", stop);
      const said = both.text();
      if (!quiet || code !== 0) note("cmd", `${[...cmd, ...args].join(" ")}  →  exit ${code ?? "killed"} in ${((Date.now() - at) / 1000).toFixed(1)}s`, code === 0 ? err : said);
      done({ code, out, err, both: said, stopped: !!signal?.aborted, late });
    });
  });
}

function guard() {
  stopper ||= new AbortController();
  return AbortSignal.any([stopper.signal, AbortSignal.timeout(1800000)]);
}

export function cancel() {
  stopper?.abort();
}

function tidy(text) {
  const lines = text.trim().split("\n").filter((l) => !/level=(debug|info|warn)/.test(l));
  return lines.slice(-3).map((l) => {
    const m = /msg="((?:[^"\\]|\\.)*)"/.exec(l);
    return m ? m[1].replace(/\\n/g, " ").replace(/\\"/g, '"').replace(/\\\\/g, "\\") : l;
  }).join("\n");
}

const fixes = [
  [/^no engine$/, "Install Podman or Docker, then press Try Again."],
  [/permission denied.*docker/i, "Docker won't let you in. Run sudo usermod -aG docker $USER, restart the computer, then press Try Again. Podman works without this."],
  [/docker (api|daemon)/i, "Docker isn't running. Run sudo systemctl start docker, then press Try Again."],
  [/subuid/, "Podman has no user IDs to use. Run sudo usermod --add-subuids 100000-165535 --add-subgids 100000-165535 $USER, then podman system migrate, then press Try Again."],
];
const fix = (text) => linux && fixes.find(([re]) => re.test(text))?.[1];

const offline = (text) => /could not resolve|temporary failure resolving|no such host|network is unreachable|failed to fetch|dial tcp|i\/o timeout|tls handshake timeout/i.test(text);

async function must(args, opts) {
  const res = await sh(args, opts);
  if (res.stopped) throw new Error("stopped");
  if (res.code !== 0) throw new Error(tidy(res.both) || `exit code ${res.code}`);
  return res.out;
}

// mac vm
async function getLima() {
  if (fs.existsSync(limactl())) return;
  step = "downloading Lima, the tool that runs the Linux VM";
  set({ status: "downloading", error: "", pct: 0 });
  const arch = process.arch === "arm64" ? "arm64" : "x86_64";
  const latest = await fetch(`${limaSite}/latest`, { method: "HEAD", redirect: "manual", signal: guard() }).catch(() => null);
  const tag = /\/tag\/(v?(\d[^/]*))$/.exec(latest?.headers.get("location") || "");
  if (!tag) throw new Error(`Couldn't reach GitHub to find the newest Lima${latest ? ` (${latest.status})` : ""}. Check your internet and press Try Again.`);
  const asset = `lima-${tag[2]}-Darwin-${arch}.tar.gz`;
  const res = await fetch(`${limaSite}/download/${tag[1]}/${asset}`, { signal: guard() });
  if (!res.ok) throw new Error(`Couldn't download Lima (${res.status}).`);
  const total = Number(res.headers.get("content-length")) || 0;
  const parts = [];
  let got = 0;
  for await (const c of res.body) {
    parts.push(c);
    got += c.length;
    const pct = total ? Math.floor((got / total) * 100) : null;
    if (pct !== state.pct) set({ pct });
  }
  const file = path.join(os.tmpdir(), asset);
  fs.writeFileSync(file, Buffer.concat(parts));
  // a crash mid unpack left a limactl that looked installed but couldn't start the vm
  const next = lima + ".new";
  fs.rmSync(next, { recursive: true, force: true });
  fs.mkdirSync(next, { recursive: true });
  execFileSync(tar(), ["-xzf", file, "-C", next]);
  fs.rmSync(file, { force: true });
  fs.rmSync(lima, { recursive: true, force: true });
  fs.renameSync(next, lima);
}

function limaWhy(since) {
  const file = path.join(process.env.LIMA_HOME || path.join(os.homedir(), ".lima"), "mun", "ha.stderr.log");
  const lines = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n") : [];
  const bad = lines.filter((l) => /"level":"(fatal|error)"/.test(l)).map((l) => JSON.parse(l)).filter((l) => Date.parse(l.time) >= since).at(-1);
  return bad ? /Description="([^"]+)"/.exec(bad.msg)?.[1] || bad.msg : "";
}

const closing = () => new Promise((done) => execFile("pgrep", ["-f", "limactl stop mun$"], (err) => done(!err)));

async function startVm() {
  step = "starting the Linux VM";
  if (execFileSync("sysctl", ["-n", "kern.hv_support"], { encoding: "utf8" }).trim() === "0") throw new Error("This Mac can't run virtual machines, which boxes need. That happens when mun itself runs inside a virtual machine.");
  await getLima();
  step = "starting the Linux VM";
  // the mun before this one may still be closing the vm and lima says running until it's gone
  for (let i = 0; i < 240 && (await closing()); i++) {
    stopper?.signal.throwIfAborted();
    await new Promise((r) => setTimeout(r, 500));
  }
  const list = await sh(["list", "--json"], { bin: [limactl()] });
  const vm = list.out.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l)).find((v) => v.name === "mun");
  if (vm?.status === "Running") return;
  set({ status: "starting", error: "", pct: null });
  const gb = Number(store.settings().vmMemory) || 2;
  const args = vm ? ["start", "--tty=false", "mun"] : ["start", "--tty=false", "--name=mun", "--vm-type=vz", `--memory=${gb}`, "--cpus=2", "--mount-writable", "template://default"];
  const at = Date.now() - 1000;
  await must(args, { bin: [limactl()], timeout: 900000, signal: guard() }).catch((err) => {
    throw err.message === "stopped" ? err : new Error(limaWhy(at) || err.message);
  });
}

// windows wsl
async function startWsl() {
  const list = await sh(["-l", "-q"], { bin: ["wsl.exe"] });
  if (!list.out.replace(/\0/g, "").split(/\r?\n/).map((s) => s.trim()).includes(distro)) {
    set({ status: "starting", error: "" });
    const res = await sh(["--install", "-d", distro, "--no-launch"], { bin: ["wsl.exe"], timeout: 900000, signal: guard() });
    if (res.code !== 0) throw new Error("Windows needs WSL first. Open PowerShell as admin, run wsl --install, restart, then press Set Up again.");
  }
  const has = await sh(["-d", distro, "-u", "root", "--exec", "which", "podman"], { bin: ["wsl.exe"] });
  if (has.code !== 0) await must(["-d", distro, "-u", "root", "--exec", "sh", "-c", "apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq podman"], { bin: ["wsl.exe"], timeout: 900000, signal: guard() });
}

export function ready() {
  if (["ready", "building"].includes(state.status)) return Promise.resolve();
  if (starting) return starting;
  starting = (async () => {
    stopper = new AbortController();
    set({ status: "starting", error: "", pct: null });
    step = "starting the box engine";
    if (!process.env.MUN_BOX_ENGINE && process.platform === "darwin") await startVm();
    else if (!process.env.MUN_BOX_ENGINE && process.platform === "win32") await startWsl();
    else if (!engine()) throw new Error("no engine");
    if (linux && docker()) rootless = /rootless/.test((await sh(["info", "-f", "{{.SecurityOptions}}"], { quiet: true })).out);
    const has = await sh(["image", "inspect", image()], { signal: guard() });
    if (has.stopped) throw new Error("stopped");
    if (has.code !== 0) {
      step = "downloading the box image";
      set({ status: "pulling" });
      await must(["pull", image()], { timeout: 900000, signal: guard() });
    }
    set({ status: "ready", error: "", pct: null });
    measure();
  })()
    .catch((err) => {
      const why = stopper?.signal.aborted ? "You cancelled the box setup." : err.name === "TimeoutError" || err.message === "stopped" ? `Boxes aren't ready. ${step} took over 30 minutes, so mun stopped it.` : fix(err.message) ? `Boxes aren't ready. ${fix(err.message)}` : `Boxes aren't ready. mun couldn't finish ${step}: ${err.message}`;
      set({ status: "error", error: why, pct: null });
      throw new Error(why);
    })
    .finally(() => {
      starting = null;
      stopper = null;
    });
  return starting;
}

async function build() {
  const has = await sh(["image", "inspect", desk()]);
  if (has.code === 0) return;
  const dir = path.join(store.home, "desktop");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "Dockerfile"), recipe);
  set({ status: "building", pct: null });
  try {
    const res = await sh(["build", "-t", desk(), inside(dir)], { timeout: 1800000, signal: guard() });
    if (res.stopped) throw new Error("Building the screen took over 30 minutes, so mun stopped it.");
    if (res.code !== 0 && offline(res.both)) throw new Error("The screen needs internet the first time, to download its desktop. Connect to the internet and open the screen again. After that it works offline.");
    if (res.code !== 0) throw new Error(`mun couldn't build the screen image: ${tidy(res.both) || `exit code ${res.code}`}`);
  } catch (err) {
    throw new Error(stopper?.signal.aborted ? "You cancelled building the screen." : err.message);
  } finally {
    stopper = null;
    set({ status: "ready" });
  }
}

const locked = new Map();
const ran = new Set();
const spot = (p) => fs.lstatSync(p, { throwIfNoEntry: false });

const main = (agent) => roots(agent)[0].folder;
const extras = (agent) => roots(agent).slice(1);
const side = (name) => `/repos/${name}`;
export const spotIn = (agent) => (agent.extra ? side(agent.extra) : "/work");

function locks(folder, at = "/work") {
  const dot = path.join(folder, ".git");
  const mount = (p, ro) => ["-v", `${inside(dot)}${p}:${at}/.git${p}${ro}`];
  if (spot(dot)?.isFile()) return mount("", ":ro");
  if (!spot(dot)?.isDirectory() || !spot(path.join(dot, "config"))?.isFile()) return [];
  const hooks = path.join(dot, "hooks");
  if (!spot(hooks)) fs.mkdirSync(hooks);
  return [...mount("", ""), ...mount("/config", ":ro"), ...(spot(hooks).isDirectory() ? mount("/hooks", ":ro") : [])];
}

function setup(folder) {
  const s = fs.statSync(path.join(folder, ".git", "config"), { throwIfNoEntry: false });
  return s ? `${s.ino} ${s.mtimeMs}` : "";
}

function name(agent, git = locked.get(agent.id)?.git ?? !!locks(main(agent)).length) {
  const tag = crypto.createHash("sha1").update(`${main(agent)}${extras(agent).map((r) => `|${r.name}=${r.folder}`).join("")}|${mem()}|${online() ? "net" : "off"}|${agent.screen ? desk() + startDesk : image()}|${git ? "git" : "none"}${rootless ? "|rootless" : ""}${selinux ? "|selinux" : ""}`).digest("hex").slice(0, 6);
  return `mun-${agent.id}-${tag}`;
}

function base(agent) {
  const args = ["--memory", `${mem()}m`, "-v", `${inside(main(agent))}:/work`, ...(locked.get(agent.id).git ? locks(main(agent)) : []), ...extras(agent).flatMap((r) => ["-v", `${inside(r.folder)}:${side(r.name)}`, ...locks(r.folder, side(r.name))]), "-w", "/work", "-e", "HOME=/work", "--label", `mun.agent=${agent.id}`, ...(online() ? [] : ["--network", "none"])];
  if (linux && docker() && !rootless) args.push("--user", `${process.getuid()}:${process.getgid()}`);
  if (linux && podman() && process.getuid() !== 0) args.push("--userns=keep-id");
  if (selinux) args.push("--security-opt", "label=disable");
  if (podman()) args.push("--stop-timeout", "0");
  return args;
}

function up(agent) {
  const fail = (err) => {
    if (agent.screen) stage(agent.id, "error", err.message);
    throw err;
  };
  if (!ups.has(agent.id)) ups.set(agent.id, start(agent).catch(fail).finally(() => ups.delete(agent.id)));
  return ups.get(agent.id);
}

async function rows(agent) {
  const now = await sh(["ps", "-a", "--filter", `label=mun.agent=${agent.id}`, "--format", "{{.Names}} {{.Status}}"], { timeout: 20000 });
  if (now.code !== 0) throw new Error(`mun couldn't list its boxes. ${tidy(now.both) || `exit code ${now.code}`}`);
  return now.out.split("\n").map((l) => l.trim().split(/\s+/)).filter((r) => r[0]);
}

const eyes = new Map();

function eyesOn(agent, n) {
  const mine = eyes.get(agent.id) || new Map();
  eyes.set(agent.id, mine);
  for (const { folder } of roots(agent)) if (!mine.get(folder)) mine.set(folder, lookout(folder, () => again.set(n, sh(["restart", "-t", "0", n], { quiet: true }))));
}

export const tidyGit = (agent) => roots(agent).forEach((r) => swept(r.folder));

function eyesOff(id) {
  for (const eye of eyes.get(id)?.values() || []) eye?.close();
  eyes.delete(id);
}

async function start(agent) {
  if (process.platform === "darwin" && !process.env.MUN_BOX_ENGINE && !roots(agent).every((r) => r.folder.startsWith(os.homedir()))) throw new Error("On a Mac, boxes can only use folders inside your home folder.");
  await ready();
  const all = await rows(agent);
  const old = locked.get(agent.id);
  const git = !!locks(main(agent)).length && !all.some((r) => r[0] === name(agent, false));
  locked.set(agent.id, { git, setup: [git ? setup(main(agent)) : "", ...extras(agent).map((r) => setup(r.folder))].join("|") });
  const want = name(agent);
  for (const [n] of all) if (n !== want) await sh(["rm", "-f", n]);
  const mine = all.find((r) => r[0] === want);
  if (agent.screen && !/running|up/i.test(mine?.[1] || "")) stage(agent.id, "starting");
  if (!mine && agent.screen) await build();
  if (!mine) {
    const args = ["run", "-d", "--name", want, ...base(agent), ...(agent.screen ? [desk(), "sh", "-c", startDesk] : [image(), "sleep", "infinity"])];
    await sh(["rm", "-f", want]);
    const res = await sh(args, { timeout: 120000 });
    if (res.code !== 0) {
      const old = /already used by ID \\?"?([0-9a-f]{12,})/.exec(res.both)?.[1];
      if (!old) throw new Error(tidy(res.both) || `exit code ${res.code}`);
      await sh(["rm", "-f", old]);
      await must(args);
    }
  }
  else if (!/running|up/i.test(mine[1] || "")) await must(["start", want]);
  else if (old?.setup !== locked.get(agent.id).setup) await must(["restart", "-t", "0", want]);
  ran.add(want);
  if (old?.setup !== locked.get(agent.id).setup) eyesOff(agent.id);
  eyesOn(agent, want);
  const fresh = !/running|up/i.test(mine?.[1] || "");
  if (fresh) measured = 0;
  if (fresh) shown.delete(want);
  if (agent.screen && (fresh || !["live", "error"].includes(state.screens[agent.id]?.stage))) stage(agent.id, "ready");
  return want;
}

// a crash leaves box commands running inside the box so mun restarts those boxes next time
const busy = new Map();
const again = new Map();

function mark(n, by) {
  busy.set(n, (busy.get(n) || 0) + by);
  if (!busy.get(n)) busy.delete(n);
  store.save("box-jobs.json", [...busy.keys()]);
}

export async function run(agent, command, { signal, timeout = 120000, show } = {}) {
  const n = await up(agent);
  await again.get(n);
  mark(n, 1);
  let res;
  try {
    res = await sh(["exec", "-w", spotIn(agent), ...Object.entries(inBox(agent.folder)).flatMap(([k, v]) => ["-e", `${k}=${v}`]), n, "sh", "-c", command], { signal, timeout, show, on: () => again.set(n, sh(["restart", "-t", "0", n], { quiet: true })) });
  } finally {
    mark(n, -1);
  }
  return `${res.stopped ? "stopped" : res.late ? `stopped after ${timeout / 1000} seconds` : `exit code ${res.code}`}\n${res.both}`;
}

// terminal
const ending = (file) => `s=$(cat ${file}); rm -f ${file}; end() { for p in /proc/[0-9]*; do set -- $1 $(sed 's/.*) //' $p/stat 2>/dev/null); [ "$5" = "$s" ] && kill -$1 \${p#/proc/}; done; }; end HUP; sleep 1; end KILL; true`;

export async function seat(agent, tag) {
  const n = await up(agent);
  await again.get(n);
  const [file, ...first] = engine();
  const pid = `/tmp/.mun-${tag}`;
  const env = { ...inBox(agent.folder), TERM: "xterm-256color", COLORTERM: "truecolor" };
  // without it podman and docker keep Ctrl+P for themselves
  const keys = podman() || docker() ? ["--detach-keys", ""] : [];
  mark(n, 1);
  return {
    file,
    args: [...first, "exec", "-it", ...keys, "-w", spotIn(agent), ...Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]), n, "sh", "-c", `echo $$ > ${pid}; if command -v bash >/dev/null; then exec bash; fi; exec sh`],
    leave: () => sh(["exec", n, "sh", "-c", ending(pid)], { timeout: 10000, quiet: true }),
    done: () => mark(n, -1),
  };
}

// pages
const relay = `const net=require("net");const go=(hosts)=>{const s=net.connect({host:hosts[0],port:+process.argv[1]});s.on("connect",()=>{process.stdout.write("+");hosts=[];process.stdin.pipe(s).pipe(process.stdout)});s.on("error",()=>hosts.length>1?go(hosts.slice(1)):process.exit(1));s.on("close",()=>hosts.length||process.exit())};go(["127.0.0.1","::1"])`;

export async function reach(agent, port) {
  const n = await up(agent);
  const [cmd, ...args] = engine();
  const child = spawn(cmd, [...args, "exec", "-i", n, "node", "-e", relay, String(port)], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  const pipe = Duplex.from({ readable: child.stdout, writable: child.stdin });
  pipe.on("error", () => {});
  pipe.on("close", () => child.kill());
  const ok = await new Promise((done) => {
    child.on("error", () => done(false));
    child.on("exit", () => done(false));
    pipe.once("readable", () => done(pipe.read(1)?.toString() === "+"));
  });
  if (!ok) throw Object.assign(new Error("closed"), { code: "ECONNREFUSED" });
  return pipe;
}

// what it installed in there stays
export async function rest(id) {
  eyesOff(id);
  if (state.status !== "ready") return;
  const now = await sh(["ps", "--filter", `label=mun.agent=${id}`, "--format", "{{.Names}}"]);
  for (const n of now.out.split("\n").map((s) => s.trim()).filter(Boolean)) await sh(["stop", "-t", "2", n]);
  measure();
}

export async function remove(id) {
  eyesOff(id);
  const { [id]: gone, ...rest } = state.screens;
  set({ screens: rest });
  if (state.status !== "ready") return;
  const now = await sh(["ps", "-a", "--filter", `label=mun.agent=${id}`, "--format", "{{.Names}}"]);
  for (const n of now.out.split("\n").map((s) => s.trim()).filter(Boolean)) await sh(["rm", "-f", n]);
  measure();
}

function bytes(s) {
  const m = /([\d.]+)\s*([kmgt]?i?b)/i.exec(s || "");
  if (!m) return 0;
  const unit = m[2].toLowerCase();
  const mult = { b: 1, kb: 1e3, kib: 1024, mb: 1e6, mib: 1024 ** 2, gb: 1e9, gib: 1024 ** 3, tb: 1e12, tib: 1024 ** 4 }[unit] || 1;
  return Number(m[1]) * mult;
}

async function vm() {
  if (process.env.MUN_BOX_ENGINE) return 0;
  if (process.platform === "darwin") {
    const res = await sh(["-axo", "rss=,command="], { bin: ["ps"], quiet: true });
    return res.out.split("\n").filter((l) => /Virtualization\.VirtualMachine/.test(l)).reduce((t, l) => t + Number(l.trim().split(/\s+/)[0]) * 1024, 0);
  }
  if (process.platform === "win32") {
    const res = await sh(["-d", distro, "--exec", "free", "-b"], { bin: ["wsl.exe"], quiet: true });
    const row = res.out.split("\n").find((l) => l.startsWith("Mem:"));
    return row ? Number(row.trim().split(/\s+/)[2]) || 0 : 0;
  }
  return 0;
}

export const measure = () => (measuring ||= count().finally(() => (measuring = null)));

// it starts three programs, so it only runs when someone needs the number
export const remeasure = () => measuring || (Date.now() - measured > 9000 && measure());

async function count() {
  if (state.status !== "ready") return;
  measured = Date.now();
  const res = await sh(["stats", "--no-stream", "--format", "{{.ID}}\t{{.MemUsage}}"], { timeout: 20000, quiet: true });
  const ps = await sh(["ps", "--format", "{{.ID}}\t{{.Names}}"], { timeout: 20000, quiet: true });
  const names = ps.out.split("\n").map((l) => l.trim().split("\t")).filter((r) => r[1]?.startsWith("mun-"));
  const boxes = res.out.split("\n").map((l) => l.trim().split("\t")).flatMap(([id, use]) => {
    const n = id && names.find(([i]) => i.startsWith(id) || id.startsWith(i))?.[1];
    return n ? [{ name: n, size: bytes(use) }] : [];
  });
  const v = await vm().catch(() => 0);
  set({ boxes, used: boxes.reduce((t, b) => t + b.size, 0), vm: v });
}

export function boot() {
  if (!on()) return;
  const left = store.load("box-jobs.json", []);
  ready()
    .then(async () => {
      for (const n of left) if (!busy.has(n)) await sh(["restart", "-t", "0", n], { quiet: true });
      if (left.length) store.save("box-jobs.json", [...busy.keys()]);
    })
    .catch(() => {});
}

export function shutdown() {
  const cmd = engine();
  if (state.status !== "ready" || !cmd) return;
  const go = (bin, args) => spawn(bin, args, { detached: true, stdio: "ignore", windowsHide: true }).unref();
  if (process.platform === "darwin" && !process.env.MUN_BOX_ENGINE) return go(limactl(), ["stop", "mun"]);
  for (const n of new Set([...state.boxes.map((b) => b.name), ...ran])) go(cmd[0], [...cmd.slice(1), "stop", "-t", "0", n]);
}

process.on("exit", shutdown);

// screen
const held = new Set();
const streams = new Map();

export const holding = (id) => held.has(id);
export function hold(id, on) {
  if (on) held.add(id);
  else held.delete(id);
  send({ op: "screen", agentId: id, held: on });
}

const keyName = (k) => {
  if (!/^[\w+-]{1,40}$/.test(String(k))) throw new Error("Give key names like Return, ctrl+l or alt+Tab.");
  return String(k);
};
const px = (n, max) => String(Math.max(0, Math.min(max - 1, Math.round(Number(n) || 0))));

function moves(input) {
  const at = ["mousemove", px(input.x, W), px(input.y, H)];
  switch (input.action) {
    case "click": return [...at, "click", "1"];
    case "double_click": return [...at, "click", "--repeat", "2", "1"];
    case "right_click": return [...at, "click", "3"];
    case "move": return at;
    case "drag": return [...at, "mousedown", "1", "mousemove", px(input.to_x, W), px(input.to_y, H), "mouseup", "1"];
    case "type": return ["type", "--delay", "20", "--", String(input.text || "")];
    case "key": return ["key", "--clearmodifiers", keyName(input.text)];
    case "scroll": return [...at, "click", "--repeat", String(Math.min(20, Number(input.amount) || 3)), input.direction === "up" ? "4" : "5"];
    default: return null;
  }
}

const shown = new Set();
const windows = "for i in $(seq 60); do xdotool getactivewindow >/dev/null 2>&1 && break; [ $i -gt 15 ] && xdotool search --class xterm windowactivate >/dev/null 2>&1; sleep 0.2; done; xdotool key Shift_L; sleep 0.4";

async function desktop(agent) {
  const n = await up(agent);
  if (!shown.has(n)) await sh(["exec", n, "sh", "-c", windows], { timeout: 30000, quiet: true });
  shown.add(n);
  return n;
}

export async function look(agent) {
  const n = await desktop(agent);
  const res = await sh(["exec", n, "sh", "-c", "import -window root -resize 1024x640 -quality 70 jpg:- | base64 | tr -d '\\n'"], { timeout: 30000, quiet: true });
  if (res.code !== 0 || !res.out) throw new Error(`Couldn't take a screenshot. ${res.err.trim().split("\n").at(-1) || "The screen may still be starting, so wait and try again."}`);
  return { type: "image/jpeg", data: res.out.trim() };
}

const words = `cd /tmp/.mun-term 2>/dev/null && rm -f at-* new-*
echo "$(xdotool getactivewindow getwindowname 2>/dev/null)"
for w in $(xdotool search --onlyvisible --name '.+' 2>/dev/null); do xdotool getwindowname $w; done | sort -u
echo "@@mun"
n=0
for x in $(grep -lx xterm /proc/[0-9]*/comm 2>/dev/null); do
  id=\${x#/proc/}; id=\${id%/comm}
  for s in $(grep -lx "PPid:[[:space:]]*$id" /proc/[0-9]*/status 2>/dev/null); do
    t=$(readlink "\${s%/status}/fd/0")
    case "$t" in /dev/pts/*) printf '\\033[i' > "$t"; n=$((n+1));; esac
  done
done
for i in $(seq 20); do [ "$(ls at-* 2>/dev/null | wc -l)" -ge "$n" ] && break; sleep 0.05; done
for f in at-*; do [ -f "$f" ] && cat "$f" && echo "@@mun"; done; true`;
const TERM = 4000;

export async function read(agent) {
  const n = await desktop(agent);
  const res = await sh(["exec", n, "sh", "-c", words], { timeout: 30000, quiet: true });
  if (res.code !== 0) throw new Error(`mun couldn't read the screen. ${res.err.trim().split("\n").at(-1) || "It may still be starting, so wait and try again."}`);
  const [names, ...terms] = res.out.split("@@mun\n");
  const [front, ...open] = names.trimEnd().split("\n");
  const text = terms.map((t) => t.split("\n").map((l) => l.trimEnd()).join("\n").trim()).filter(Boolean).map((t) => t.slice(-TERM));
  return { front, open: open.filter(Boolean), terms: text };
}

export async function act(agent, input, signal, stuck = () => {}, see = look) {
  const waited = held.has(agent.id);
  if (waited) stuck(true);
  while (held.has(agent.id) && !signal?.aborted) await new Promise((r) => setTimeout(r, 500));
  if (signal?.aborted) throw new Error("Stopped.");
  if (waited) stuck(false);
  if (waited && !["screenshot", "look"].includes(input.action)) return { waited, seen: await see(agent) };
  const n = await desktop(agent);
  if (input.action === "wait") await new Promise((r) => setTimeout(r, Math.min(10, Number(input.amount) || 2) * 1000));
  else if (!["screenshot", "look"].includes(input.action)) {
    const args = moves(input);
    if (!args) throw new Error("action is one of screenshot, click, double_click, right_click, move, drag, type, key, scroll, wait.");
    const res = await sh(["exec", n, "xdotool", ...args], { timeout: 30000 });
    if (res.code !== 0) throw new Error(res.both.trim() || "That action failed.");
    await new Promise((r) => setTimeout(r, 400));
  }
  return { waited, seen: await see(agent) };
}

export async function input(agent, ev) {
  const n = await up(agent);
  const args = ev.type === "key" ? ["key", "--clearmodifiers", keyName(ev.key)] : moves({ action: ev.button === 2 ? "right_click" : ev.double ? "double_click" : "click", x: ev.x, y: ev.y });
  await sh(["exec", n, "xdotool", ...args], { timeout: 10000 });
}

function stop(agent, s) {
  try {
    s.child.kill();
  } catch {}
  sh(["exec", name(agent), "sh", "-c", `pkill -f '[${s.tag[0]}]${s.tag.slice(1)}'; true`], { quiet: true });
}

export const grab = (tag, display = ":1") => ["ffmpeg", "-loglevel", "error", "-f", "x11grab", "-framerate", "4", "-video_size", `${W}x${H}`, "-i", display, "-vf", "scale=960:600", "-metadata", `comment=${tag}`, "-f", "mjpeg", "-q:v", "7", "-"];

export async function watchScreen(agent, res) {
  let s = streams.get(agent.id);
  if (!s || s.quit) {
    const n = name(agent);
    const was = state.screens[agent.id]?.stage;
    const live = state.status === "ready" && (await rows(agent).catch((err) => {
      stage(agent.id, "error", err.message);
      throw err;
    })).some((r) => r[0] === n && /running|up/i.test(r[1] || ""));
    if (!live) {
      if (["ready", "connecting", "live"].includes(was)) stage(agent.id, "error", `${agent.name}'s desktop isn't running. It starts again the next time it uses its screen.`);
      throw new Error("The screen isn't running yet.");
    }
    const cmd = engine();
    const tag = `mun${Date.now()}`;
    const args = [...cmd.slice(1), "exec", n, ...grab(tag)];
    note("stream", `Stream started: ${[cmd[0], ...args].join(" ")}`);
    const child = spawn(cmd[0], args, { windowsHide: true });
    s = { child, tag, views: new Set(), buf: Buffer.alloc(0), err: "", seen: false };
    streams.set(agent.id, s);
    if (state.screens[agent.id]?.stage !== "error") stage(agent.id, "connecting");
    const late = setTimeout(() => {
      s.late = true;
      stop(agent, s);
    }, 20000);
    child.stderr.on("data", (d) => (s.err = (s.err + d).slice(-4000)));
    child.stdout.on("data", (d) => {
      s.buf = Buffer.concat([s.buf, d]);
      let end;
      while ((end = s.buf.indexOf(Buffer.from([0xff, 0xd9]))) !== -1) {
        const frame = s.buf.subarray(0, end + 2);
        s.buf = s.buf.subarray(end + 2);
        const start = frame.indexOf(Buffer.from([0xff, 0xd8]));
        if (start === -1) continue;
        const jpg = frame.subarray(start);
        s.seen = true;
        clearTimeout(late);
        if (state.screens[agent.id]?.stage !== "live") stage(agent.id, "live");
        for (const v of s.views) v.write(`--frame\r\ncontent-type: image/jpeg\r\ncontent-length: ${jpg.length}\r\n\r\n`), v.write(jpg), v.write("\r\n");
      }
    });
    child.on("error", (e) => (s.err += `\n${e.message}`));
    child.on("close", (code, sig) => {
      note("stream", `Stream ended: exit ${code ?? sig}${s.seen ? "" : ", no picture"}${s.late ? ", stopped after 20 seconds" : ""}${s.quit ? ", nobody watching" : ""}`, s.err);
      clearTimeout(late);
      if (streams.get(agent.id) !== s) return;
      streams.delete(agent.id);
      const why = tidy(s.err);
      if (s.seen || s.quit) stage(agent.id, "ready");
      else if (s.late) stage(agent.id, "error", `The screen didn't show a picture in 20 seconds.${why ? ` ${why}` : ""}`);
      else stage(agent.id, "error", `The screen stream stopped before it showed anything (exit ${code ?? sig}). ${why || "It gave no reason."}`);
      for (const v of s.views) v.end();
    });
  }
  res.writeHead(200, { "content-type": "multipart/x-mixed-replace; boundary=frame", "cache-control": "no-store" });
  s.views.add(res);
  res.on("close", () => {
    s.views.delete(res);
    if (!s.views.size) {
      s.quit = true;
      stop(agent, s);
    }
  });
}
