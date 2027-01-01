import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { pipeline } from "node:stream/promises";
import { spawn, execFileSync } from "node:child_process";
import { home, live, load as loadJson, save as saveJson, write } from "./store.js";
import { stuck } from "./files.js";
import { own } from "./errors.js";
import { print, same, tar } from "./procs.js";
import { send } from "./bus.js";
import { log } from "./log.js";

const dir = path.join(home, "ollama");
const models = path.join(home, "models");

// people who moved their ollama to another port told it so with this
export function moved(text) {
  const [, host = "", port] = /^(?:http:\/\/)?(127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1?\])?:(\d+)\/?$/i.exec(String(text || "").trim()) || [];
  return port ? `http://${host === "[::1]" ? host : "127.0.0.1"}:${port}` : "";
}

const outside = process.env.MUN_OLLAMA_HOST || moved(process.env.OLLAMA_HOST) || "http://127.0.0.1:11434";
const release = process.env.MUN_OLLAMA_RELEASE || "https://github.com/ollama/ollama/releases/latest/download";

const arm = process.arch === "arm64" || /^ARM/i.test(process.env.PROCESSOR_IDENTIFIER || "");
const assets = {
  darwin: "ollama-darwin.tgz",
  linux: arm ? "ollama-linux-arm64.tar.zst" : "ollama-linux-amd64.tar.zst",
  win32: arm ? "ollama-windows-arm64.zip" : "ollama-windows-amd64.zip",
};

// the mac build has no graphics card files, the others do
const weight = process.platform === "darwin" ? 0.2e9 : process.platform === "win32" && arm ? 0.5e9 : 1.8e9;

const state = { status: "off", url: null, done: 0, total: 0, error: "", lost: false };
let child = null;
let kept = 0;
let starting = null;

own.ollama = () => state.status === "running";

export const info = () => ({ ...state, installed: !!installed(), size: weight });

function set(patch) {
  if (patch.status && patch.status !== state.status) log(patch.status === "error" ? "error" : "local", `Ollama: ${patch.error || patch.status}`);
  Object.assign(state, patch);
  send({ op: "local", local: info() });
}

async function alive(url) {
  try {
    return (await fetch(url + "/api/version", { signal: AbortSignal.timeout(1500) })).ok;
  } catch {
    return false;
  }
}

// a busy ollama can be slow to answer, one that's gone says no at once. windows takes two seconds for that no
const gone = (url) => fetch(url + "/api/version", { signal: AbortSignal.timeout(4000) }).then((r) => void r.body?.cancel(), (err) => err.cause?.code === "ECONNREFUSED");

function find(from) {
  const name = process.platform === "win32" ? "ollama.exe" : "ollama";
  if (!fs.existsSync(from)) return null;
  for (const it of fs.readdirSync(from, { withFileTypes: true })) {
    const full = path.join(from, it.name);
    if (it.isFile() && it.name === name) return full;
    if (it.isDirectory()) {
      const got = find(full);
      if (got) return got;
    }
  }
  return null;
}

const installed = () => find(path.join(dir, "app"));

function port() {
  return new Promise((done) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => done(p));
    });
  });
}

// a crash leaves ollama serve running with a model in memory so mun picks it back up
async function adopt() {
  const left = loadJson("ollama-serve.json", null);
  if (!left) return false;
  const url = `http://127.0.0.1:${left.port}`;
  if (left.pid && same(left.pid, left.at, left.print) && (await alive(url))) {
    kept = left.pid;
    set({ status: "running", url, error: "" });
    return true;
  }
  fs.rmSync(path.join(home, "ollama-serve.json"), { force: true });
  return false;
}

async function launch(bin) {
  if (await adopt()) return;
  const p = await port();
  const url = `http://127.0.0.1:${p}`;
  fs.mkdirSync(models, { recursive: true });
  let no = null;
  // windows throws some of these here and not in the error event
  try {
    child = spawn(bin, ["serve"], { env: { ...process.env, OLLAMA_HOST: `127.0.0.1:${p}`, OLLAMA_MODELS: models }, stdio: "ignore", windowsHide: true });
  } catch (err) {
    throw barred(err);
  }
  if (child.pid) saveJson("ollama-serve.json", { pid: child.pid, port: p, at: Date.now(), print: print(child.pid) });
  const end = () => {
    fs.rmSync(path.join(home, "ollama-serve.json"), { force: true });
    child = null;
    if (state.status === "running" && state.url === url) set({ status: "off", url: null });
  };
  child.on("exit", end);
  // with nobody listening this ended mun, and again each time it opened
  child.on("error", (err) => {
    no = err;
    end();
  });
  for (let i = 0; i < 120; i++) {
    if (await alive(url)) return set({ status: "running", url, error: "" });
    if (!child) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  stop();
  if (no) throw barred(no);
  throw new Error("Local models couldn't start. Try again, or restart mun.");
}

const barred = (err) => new Error(`This computer didn't let Ollama run (${err.code}). Allow it in your antivirus, or install the Ollama app from ollama.com. Then try again.`);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// github latest redirects to a tag so pin it or a new release mid download mixes two files
async function pin(asset) {
  try {
    const res = await fetch(`${release}/${asset}`, { method: "HEAD", redirect: "manual" });
    const to = res.headers.get("location") || "";
    const m = to.match(/^(https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\/[^/]+)\//);
    if (m) return m[1];
  } catch {}
  return release;
}

async function grab(url, file, meta) {
  const part = file + ".part";
  let done = fs.existsSync(part) ? fs.statSync(part).size : 0;
  const stop = new AbortController();
  let idle = setTimeout(() => stop.abort(), 30000);
  try {
    const headers = done ? { range: `bytes=${done}-`, ...(meta.tag ? { "if-range": meta.tag } : {}) } : {};
    const res = await fetch(url, { headers, signal: stop.signal });
    if (res.status === 416) {
      if (done && done === meta.total) return true;
      fs.rmSync(part, { force: true });
      throw new Error("range");
    }
    if (!res.ok) throw Object.assign(new Error(`Couldn't download the Ollama runtime (${res.status}).`), { fatal: res.status < 500 && ![408, 429].includes(res.status) });
    if (res.status !== 206) done = 0;
    meta.tag = res.headers.get("etag") || res.headers.get("last-modified") || "";
    meta.total = res.status === 206 ? Number((res.headers.get("content-range") || "").split("/")[1]) || 0 : Number(res.headers.get("content-length")) || 0;
    save(file, meta);
    // sync writes on purpose, awaiting drain pauses undici and it can crash on a closed socket
    const out = fs.openSync(part, done ? "a" : "w");
    let last = 0;
    try {
      for await (const chunk of res.body) {
        clearTimeout(idle);
        idle = setTimeout(() => stop.abort(), 30000);
        fs.writeSync(out, chunk);
        done += chunk.length;
        if (Date.now() - last > 250) {
          last = Date.now();
          set({ done, total: meta.total, lost: false });
        }
      }
    } finally {
      fs.closeSync(out);
    }
    set({ done, total: meta.total, lost: false });
    return !meta.total || done >= meta.total;
  } finally {
    clearTimeout(idle);
  }
}

function save(file, meta) {
  write(file + ".json", JSON.stringify(meta));
}

function load(file) {
  try {
    return JSON.parse(fs.readFileSync(file + ".json", "utf8"));
  } catch {
    return {};
  }
}

async function sha(file) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

function forget(file) {
  for (const f of [file, file + ".part", file + ".json"]) fs.rmSync(f, { force: true });
}

async function download() {
  const asset = assets[process.platform];
  if (!asset) throw new Error("Local models don't run on this system yet.");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, asset);
  let meta = load(file);
  const whole = meta.base && meta.total && fs.statSync(file, { throwIfNoEntry: false })?.size === meta.total;
  if (!whole && (!meta.base || !fs.existsSync(file + ".part"))) meta = { base: await pin(asset) };
  set({ status: "downloading", done: fs.existsSync(file + ".part") ? fs.statSync(file + ".part").size : 0, total: meta.total || 0, error: "", lost: false });
  let misses = 0;
  let why = "";
  for (;;) {
    if (whole) break;
    const had = fs.existsSync(file + ".part") ? fs.statSync(file + ".part").size : 0;
    try {
      if (await grab(`${meta.base}/${asset}`, file, meta)) break;
    } catch (err) {
      if (err.fatal) throw err;
      why = ["open", "write"].includes(err.syscall) ? stuck(Object.assign(err, { saving: true })) : "";
      if (why && !["EACCES", "EPERM", "EBUSY"].includes(err.code)) throw new Error(why);
    }
    const now = fs.existsSync(file + ".part") ? fs.statSync(file + ".part").size : 0;
    misses = now > had ? 0 : misses + 1;
    set({ lost: true });
    if (misses >= 8) throw new Error(why || "The Ollama download keeps dropping. Check your internet and try again, it will pick up where it stopped.");
    await wait(Math.min(30000, 1000 * 2 ** misses));
  }
  if (!whole) fs.renameSync(file + ".part", file);
  set({ status: "checking" });
  const sums = await fetch(`${meta.base}/sha256sum.txt`).then((r) => (r.ok ? r.text() : "")).catch(() => "");
  const line = sums.split("\n").find((l) => l.trim().endsWith(asset));
  if (line && line.split(/\s+/)[0] !== (await sha(file))) {
    forget(file);
    throw new Error("The Ollama download didn't match its checksum, so mun deleted it. Try again.");
  }
  const app = path.join(dir, "app");
  // unpack beside it so a crash mid unpack can't leave half a program that looks installed
  const next = app + ".new";
  fs.rmSync(next, { recursive: true, force: true });
  fs.mkdirSync(next, { recursive: true });
  set({ status: "unpacking" });
  try {
    if (asset.endsWith(".zst") && zlib.createZstdDecompress) await untar(file, next);
    else execFileSync(tar(), ["-xf", file, "-C", next], { stdio: "pipe" });
  } catch (err) {
    fs.rmSync(next, { recursive: true, force: true });
    if (/no space left|not enough space/i.test(`${err.stderr} ${err.message}`)) throw new Error(stuck({ code: "ENOSPC" }));
    forget(file);
    throw new Error(asset.endsWith(".zst") && !zlib.createZstdDecompress ? "Couldn't unpack Ollama. Install zstd (like sudo apt install zstd) and try again." : `Couldn't unpack Ollama. ${String(err.stderr || err.message).trim()}`);
  }
  fs.rmSync(app, { recursive: true, force: true });
  fs.renameSync(next, app);
  forget(file);
  const bin = installed();
  if (!bin) throw new Error("The Ollama download had no program in it.");
  if (process.platform !== "win32") fs.chmodSync(bin, 0o755);
  return bin;
}

// most linux boxes have no zstd program so node unpacks it
async function untar(file, app) {
  const out = spawn(tar(), ["-xf", "-", "-C", app], { stdio: ["pipe", "ignore", "pipe"] });
  let err = "";
  out.stderr.on("data", (d) => (err += d));
  const done = new Promise((ok) => out.on("close", ok));
  const cut = await pipeline(fs.createReadStream(file), zlib.createZstdDecompress(), out.stdin).catch((e) => e);
  const code = await done;
  if (code) throw Object.assign(new Error(err || cut?.message), { stderr: err });
  if (cut && !["EPIPE", "ERR_STREAM_PREMATURE_CLOSE"].includes(cut.code)) throw cut;
}

export const busy = () => !!starting;

const on = () => state.status === "running" || state.status === "outside";
let closed = false;

// an ollama that isn't mun's child can end without a word
async function check() {
  const { url } = state;
  if (starting || !on() || !(await gone(url)) || state.url !== url) return;
  closed = state.status === "outside";
  if (!closed) fs.rmSync(path.join(home, "ollama-serve.json"), { force: true });
  kept = 0;
  set({ status: "off", url: null });
}

// the page shows an ollama app that was opened or closed after mun
export async function look() {
  await check();
  if (!starting && !on() && !installed() && (await alive(outside)) && !starting && !on()) set({ status: "outside", url: outside, error: "" });
}

function has(model) {
  const [name, tag = "latest"] = model.split(":");
  return fs.existsSync(path.join(models, "manifests", "registry.ollama.ai", ...(name.includes("/") ? [] : ["library"]), ...name.split("/"), tag));
}

// the ollama app can't see what mun downloaded, and agents were told to get their model again
async function better() {
  const want = [...new Set(live().filter((a) => a.keyId === "local").map((a) => a.model))];
  if (!installed() || !want.some(has)) return false;
  const { models: list = [] } = await fetch(outside + "/api/tags", { signal: AbortSignal.timeout(4000) }).then((r) => r.json()).catch(() => ({}));
  const there = (model) => list.some((m) => m.name === model || m.name === `${model}:latest`);
  return want.filter(has).length > want.filter(there).length;
}

export async function ready(how) {
  await check();
  return starting || (on() ? state.url : begin(how));
}

function begin({ install = false } = {}) {
  starting = (async () => {
    if ((await alive(outside)) && !(await better())) {
      set({ status: "outside", url: outside, error: "" });
      return outside;
    }
    let bin = installed();
    if (!bin && !install && closed) throw Object.assign(new Error(`Ollama isn't running at ${outside}.`), { app: true, fix: "Open the Ollama app or run `ollama serve`, then send the message again." });
    if (!bin && !install) throw Object.assign(new Error("Local models aren't set up yet. Open Local Models and download one."), { app: true, way: "local" });
    if (!bin) bin = await download();
    set({ status: "starting" });
    await launch(bin);
    return state.url;
  })()
    .catch((err) => {
      set(install || installed() ? { status: "error", error: err.message } : { status: "off", error: "" });
      throw err;
    })
    .finally(() => (starting = null));
  return starting;
}

export function boot() {
  if (installed()) ready().catch(() => {});
  else alive(outside).then((up) => up && set({ status: "outside", url: outside }));
}

export function stop() {
  if (kept) {
    try {
      process.kill(kept);
    } catch {}
    kept = 0;
    fs.rmSync(path.join(home, "ollama-serve.json"), { force: true });
  }
  if (!child) return;
  try {
    child.kill();
  } catch {}
  fs.rmSync(path.join(home, "ollama-serve.json"), { force: true });
  child = null;
}

process.on("exit", stop);
for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => {
  stop();
  process.exit(0);
});
