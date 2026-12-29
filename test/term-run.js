import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../bin/mun.js", import.meta.url));
const tty = fileURLToPath(new URL("in-terminal.py", import.meta.url));

export const place = (name) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `mun-${name}-`)));

export function wipe(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (err) {
    if (process.platform !== "win32") throw err;
  }
}

export function folder(top, name, files = {}) {
  const dir = path.join(top, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  return dir;
}

export function mun(args, { cwd, env = {}, input, rows, cols = 80 } = {}) {
  const all = { ...process.env, CI: "", NO_COLOR: "", MUN_OLLAMA_HOST: "http://127.0.0.1:9", ...env };
  for (const k of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "OPENROUTER_API_KEY"]) if (!env[k]) delete all[k];
  const child = rows ? spawn("python3", [tty, String(rows), String(cols), process.execPath, bin, ...args], { cwd, env: { ...all, TERM: "xterm-256color" } }) : spawn(process.execPath, [bin, ...args], { cwd, env: all });
  const job = { child, out: "", err: "" };
  child.stdout.setEncoding("utf8").on("data", (d) => (job.out += d));
  child.stderr.setEncoding("utf8").on("data", (d) => (job.err += d));
  if (input !== undefined) child.stdin.end(input);
  else if (!rows) child.stdin.end();
  job.done = new Promise((go) => child.on("close", (code) => go(Object.assign(job, { code }))));
  job.key = (text) => child.stdin.write(text);
  job.sees = async (want, ms = 20000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const rows = look(job.out, cols);
      if (want instanceof RegExp ? want.test(rows.join("\n")) : want(rows)) return rows;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`never saw ${want} in:\n${look(job.out, cols).join("\n")}\n${job.err}`);
  };
  return job;
}

export function look(text, cols = 80) {
  const rows = [[]];
  let x = 0;
  for (const [bit] of text.matchAll(/\x1b\[[\d;?]*[a-zA-Z]|[\s\S]/gu)) {
    if (bit === "\x1b[2K") rows[rows.length - 1] = [];
    else if (/^\x1b\[[\d;]*m$/.test(bit)) continue;
    else if (bit === "\r") x = 0;
    else if (bit === "\n") rows.push([]);
    else if (bit < " " || bit[0] === "\x1b") throw new Error(`a terminal code got through: ${JSON.stringify(bit)}`);
    else {
      if (x === cols) {
        rows.push([]);
        x = 0;
      }
      rows.at(-1)[x++] = bit;
    }
  }
  return rows.map((r) => Array.from(r, (c) => c || " ").join("").trimEnd());
}

const bases = new Set();
export const closeApps = () => bases.forEach((c) => c.kill("SIGKILL"));
process.on("exit", closeApps);

export async function openApp(env) {
  const child = spawn(process.execPath, [bin], { env: { ...process.env, ...env, ANTHROPIC_API_KEY: "", PORT: "0", MUN_NO_OPEN: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9" } });
  bases.add(child);
  let out = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (out += d));
  let got;
  for (const end = Date.now() + 30000; !(got = /(http:\S+?)\/\?k=(\w+)/.exec(out)); await new Promise((r) => setTimeout(r, 25))) if (Date.now() > end) throw new Error(`mun didn't open: ${out}`);
  const [, base, token] = got;
  const api = async (method, url, data) => (await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined })).json();
  const close = () => new Promise((done) => (child.on("close", done), child.kill(process.platform === "win32" ? "SIGKILL" : "SIGTERM"), bases.delete(child)));
  return { child, api, token, base, close };
}

export const records = (job) => job.out.split("\n").filter(Boolean).map((l) => JSON.parse(l));
