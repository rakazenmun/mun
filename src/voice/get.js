import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { tar } from "../procs.js";

const wait = (ms, signal) => new Promise((done) => {
  const t = setTimeout(done, ms);
  signal.addEventListener("abort", () => (clearTimeout(t), done()), { once: true });
});
const sizeOf = (file) => fs.statSync(file, { throwIfNoEntry: false })?.size || 0;

export const placeOf = (home, part) => path.join(home, part.dir);
export const has = (home, parts) => !!parts && parts.every((p) => fs.existsSync(path.join(placeOf(home, p), "done")));

async function grab(part, file, on, signal) {
  const from = sizeOf(file);
  if (from === part.size) return;
  const idle = new AbortController();
  let timer = setTimeout(() => idle.abort(), 30000);
  try {
    const res = await fetch(part.url, { headers: from ? { range: `bytes=${from}-` } : {}, signal: AbortSignal.any([signal, idle.signal]) });
    if (!res.ok) {
      if (res.status === 416) fs.rmSync(file, { force: true });
      throw Object.assign(new Error(`The download answered with ${res.status}.`), { final: res.status < 500 && ![408, 416, 429].includes(res.status) });
    }
    let at = res.status === 206 ? from : 0;
    const out = fs.openSync(file, at ? "a" : "w");
    try {
      for await (const chunk of res.body) {
        clearTimeout(timer);
        timer = setTimeout(() => idle.abort(), 30000);
        fs.writeSync(out, chunk);
        at += chunk.length;
        on(at);
      }
    } finally {
      fs.closeSync(out);
    }
    if (at < part.size) throw new Error("cut off");
  } finally {
    clearTimeout(timer);
  }
}

async function fits(file, sum) {
  const [kind, want] = [sum.slice(0, sum.indexOf("-")), sum.slice(sum.indexOf("-") + 1)];
  const hash = crypto.createHash(kind);
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("base64") === want;
}

const untar = (file, to, signal) => new Promise((done, fail) => {
  const kid = spawn(tar(), ["-xf", file, "-C", to], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true, signal });
  let err = "";
  kid.stderr.on("data", (d) => (err += d));
  kid.on("error", fail);
  kid.on("close", (code) => (code ? fail(new Error(err.trim() || `tar ended with ${code}`)) : done()));
});

export async function get(home, parts, tell, signal) {
  fs.mkdirSync(home, { recursive: true });
  const need = parts.filter((p) => !has(home, [p]));
  const total = need.reduce((n, p) => n + p.size, 0);
  const room = need.reduce((n, p) => n + p.full + p.size - sizeOf(path.join(home, `${p.dir}.part`)), 0);
  const { bavail, bsize } = fs.statfsSync(home);
  if (bavail * bsize < room) throw new Error(`Voice typing needs ${(room / 1e9).toFixed(1)} GB free to set up, and this disk has ${((bavail * bsize) / 1e9).toFixed(1)} GB.`);
  let before = 0;
  for (const p of need) {
    const file = path.join(home, `${p.dir}.part`);
    for (let misses = 0; ; ) {
      const had = sizeOf(file);
      tell({ status: "downloading", done: before + had, total, lost: misses > 0 });
      try {
        await grab(p, file, (n) => tell({ status: "downloading", done: before + n, total, lost: false }), signal);
        break;
      } catch (err) {
        if (signal.aborted) return false;
        if (err.final || ["ENOSPC", "EACCES", "EROFS"].includes(err.code)) throw err;
      }
      misses = sizeOf(file) > had ? 1 : misses + 1;
      if (misses > 8) throw new Error("The download keeps dropping. Check your internet and try again, it goes on where it stopped.");
      tell({ status: "downloading", done: before + sizeOf(file), total, lost: true });
      await wait(Math.min(30000, 500 * 2 ** misses), signal);
      if (signal.aborted) return false;
    }
    before += p.size;
    tell({ status: "unpacking", done: before, total, lost: false });
    if (!(await fits(file, p.sum))) {
      fs.rmSync(file, { force: true });
      throw new Error("The download didn't match its checksum, so mun deleted it. Try again.");
    }
    const to = placeOf(home, p);
    const next = `${to}.new`;
    fs.rmSync(next, { recursive: true, force: true });
    fs.rmSync(to, { recursive: true, force: true });
    fs.mkdirSync(next, { recursive: true });
    try {
      await untar(file, next, signal);
    } catch (err) {
      fs.rmSync(next, { recursive: true, force: true });
      if (signal.aborted) return false;
      if (/bzip2/.test(err.message)) throw new Error("Couldn't unpack the speech model. Install bzip2 (like sudo apt install bzip2) and try again.");
      throw err;
    }
    fs.rmSync(path.join(next, p.inside, "test_wavs"), { recursive: true, force: true });
    fs.renameSync(path.join(next, p.inside), to);
    fs.rmSync(next, { recursive: true, force: true });
    fs.writeFileSync(path.join(to, "done"), "");
    fs.rmSync(file, { force: true });
  }
  return true;
}
