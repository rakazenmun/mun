import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { pipeline } from "node:stream/promises";
import { spawn, execFileSync } from "node:child_process";
import { home } from "./store.js";
import { send } from "./bus.js";

const dir = path.join(home, "ollama");
const models = path.join(home, "models");
const outside = process.env.MUN_OLLAMA_HOST || "http://127.0.0.1:11434";
const release = process.env.MUN_OLLAMA_RELEASE || "https://github.com/ollama/ollama/releases/latest/download";

const assets = {
  darwin: "ollama-darwin.tgz",
  linux: process.arch === "arm64" ? "ollama-linux-arm64.tar.zst" : "ollama-linux-amd64.tar.zst",
  win32: "ollama-windows-amd64.zip",
};

const state = { status: "off", url: null, done: 0, total: 0, error: "" };
let child = null;
let starting = null;

export const info = () => ({ ...state, installed: !!installed() });

function set(patch) {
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

async function launch(bin) {
  const p = await port();
  const url = `http://127.0.0.1:${p}`;
  fs.mkdirSync(models, { recursive: true });
  child = spawn(bin, ["serve"], { env: { ...process.env, OLLAMA_HOST: `127.0.0.1:${p}`, OLLAMA_MODELS: models }, stdio: "ignore", windowsHide: true });
  child.on("exit", () => {
    child = null;
    if (state.status === "running" && state.url === url) set({ status: "off", url: null });
  });
  for (let i = 0; i < 120; i++) {
    if (await alive(url)) return set({ status: "running", url, error: "" });
    if (!child) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  stop();
  throw new Error("Local models couldn't start. Try again, or restart mun.");
}

async function download() {
  const asset = assets[process.platform];
  if (!asset) throw new Error("Local models don't run on this system yet.");
  set({ status: "downloading", done: 0, total: 0, error: "" });
  const res = await fetch(`${release}/${asset}`);
  if (!res.ok) throw new Error(`Couldn't download the Ollama runtime (${res.status}).`);
  const total = Number(res.headers.get("content-length")) || 0;
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, asset);
  const out = fs.createWriteStream(file);
  const hash = crypto.createHash("sha256");
  let done = 0;
  let last = 0;
  for await (const chunk of res.body) {
    out.write(chunk);
    hash.update(chunk);
    done += chunk.length;
    if (Date.now() - last > 250) {
      last = Date.now();
      set({ done, total });
    }
  }
  await new Promise((r) => out.end(r));
  const sums = await fetch(`${release}/sha256sum.txt`).then((r) => (r.ok ? r.text() : "")).catch(() => "");
  const line = sums.split("\n").find((l) => l.trim().endsWith(asset));
  if (line && line.split(/\s+/)[0] !== hash.digest("hex")) {
    fs.rmSync(file, { force: true });
    throw new Error("The Ollama download didn't match its checksum, so mun deleted it. Try again.");
  }
  const app = path.join(dir, "app");
  fs.rmSync(app, { recursive: true, force: true });
  fs.mkdirSync(app, { recursive: true });
  set({ status: "unpacking" });
  try {
    if (asset.endsWith(".zst") && zlib.createZstdDecompress) await untar(file, app);
    else execFileSync("tar", ["-xf", file, "-C", app], { stdio: "pipe" });
  } catch (err) {
    fs.rmSync(file, { force: true });
    throw new Error(asset.endsWith(".zst") && !zlib.createZstdDecompress ? "Couldn't unpack Ollama. Install zstd (like sudo apt install zstd) and try again." : `Couldn't unpack Ollama. ${String(err.stderr || err.message).trim()}`);
  }
  fs.rmSync(file, { force: true });
  const bin = installed();
  if (!bin) throw new Error("The Ollama download had no program in it.");
  if (process.platform !== "win32") fs.chmodSync(bin, 0o755);
  return bin;
}

// most linux boxes have no zstd program so node unpacks it
async function untar(file, app) {
  const tar = spawn("tar", ["-xf", "-", "-C", app], { stdio: ["pipe", "ignore", "pipe"] });
  let err = "";
  tar.stderr.on("data", (d) => (err += d));
  const done = new Promise((ok, no) => tar.on("close", (code) => (code ? no(Object.assign(new Error(err), { stderr: err })) : ok())));
  await pipeline(fs.createReadStream(file), zlib.createZstdDecompress(), tar.stdin);
  await done;
}

export function ready({ install = false } = {}) {
  if (state.status === "running" || state.status === "outside") return Promise.resolve(state.url);
  if (starting) return starting;
  starting = (async () => {
    if (await alive(outside)) {
      set({ status: "outside", url: outside, error: "" });
      return outside;
    }
    let bin = installed();
    if (!bin && !install) throw new Error("Local models aren't set up yet. Open Local Models and download one.");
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
  if (!child) return;
  try {
    child.kill();
  } catch {}
  child = null;
}

process.on("exit", stop);
for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => {
  stop();
  process.exit(0);
});
