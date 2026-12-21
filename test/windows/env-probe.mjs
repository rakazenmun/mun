import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "probe-"));
const cmd = 'powershell -NoProfile -Command "Write-Output ok"';

function time(env) {
  return new Promise((done) => {
    const t = Date.now();
    const c = spawn(cmd, { cwd, env, shell: true, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => spawn("taskkill", ["/pid", String(c.pid), "/T", "/F"]), 45000);
    c.on("close", () => {
      clearTimeout(timer);
      done(Date.now() - t);
    });
  });
}

const full = { ...process.env };
console.log(`full: ${await time(full)}ms`);
const slow = [];
for (const k of Object.keys(full).filter((k) => !/^(PATH|SystemRoot|COMSPEC)$/i.test(k))) {
  const env = { ...full };
  delete env[k];
  const ms = await time(env);
  if (ms > 3000) slow.push(k);
  console.log(`without ${k}: ${ms}ms`);
}
const base = { PATH: full.PATH, HOME: cwd, LANG: "en_US.UTF-8", TERM: "dumb", SystemRoot: full.SystemRoot, COMSPEC: full.COMSPEC };
console.log(`slow without: ${slow.join(", ")}`);
console.log(`mun's env: ${await time(base)}ms`);
console.log(`mun's env plus those: ${await time({ ...base, ...Object.fromEntries(slow.map((k) => [k, full[k]])) })}ms`);
