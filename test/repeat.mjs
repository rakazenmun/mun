import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const env = process.env;
const times = Number(env.TIMES || 10);
const side = Number(env.SIDE || 2);
const busy = Number(env.BUSY || 0);
const cpu = process.platform === "linux" && env.CORE;
const limit = Number(env.LIMIT || 15) * 60000;
const files = process.argv.slice(2).flatMap((f) => (f.includes("*") ? fs.globSync(f) : [f])).map((f) => f.replaceAll("\\", "/"));
const keep = env.KEEP && path.resolve(env.KEEP);
if (keep) fs.mkdirSync(keep, { recursive: true });

function mixed(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const kids = new Set();
const win = process.platform === "win32";
const end = (kid) => {
  try {
    win ? kid.kill() : process.kill(-kid.pid);
  } catch {}
};
const slow = Array.from({ length: busy }, () => spawn(process.execPath, ["-e", "for(;;);"], { stdio: "ignore" }));
const todo = Array.from({ length: times }, (_, n) => mixed(files).map((file) => ({ file, n: n + 1 }))).flat();
const seen = new Map(files.map((f) => [f, { runs: 0, red: 0, ms: [], why: new Map(), left: new Map() }]));

function first(out) {
  const at = out.search(/^\s*not ok (?!.*# (SKIP|TODO))/m);
  if (at < 0) return "stopped with no failed test";
  const part = out.slice(at, at + 4000);
  const name = part.match(/not ok \d+ - (.*)/)[1];
  const why = part.match(/error: (?:\|-\s*\n\s*)?(.*)/)?.[1] || "";
  return `${name}: ${why}`.slice(0, 220);
}

function one({ file, n }, slot) {
  return new Promise((done) => {
    const line = [process.execPath, "--test-reporter=tap", file];
    if (cpu) line.unshift("taskset", "-c", cpu);
    if (process.platform === "linux" && file.includes("e2e")) line.unshift("xvfb-run", "-a", "-n", String(200 + slot * 20), "-s", "-screen 0 1440x900x24");
    const at = Date.now();
    const kid = spawn(line[0], line.slice(1), { env: { ...env, NODE_TEST_CONTEXT: "" }, windowsHide: true, detached: !win });
    kids.add(kid);
    let out = "";
    for (const s of [kid.stdout, kid.stderr]) s.setEncoding("utf8").on("data", (d) => (out += d));
    const stop = setTimeout(() => ((out += `\nnot ok 0 - ${file} was still running after ${limit / 60000} minutes\n`), end(kid)), limit);
    kid.on("close", (code) => {
      clearTimeout(stop);
      kids.delete(kid);
      const s = seen.get(file);
      const ms = Date.now() - at;
      s.runs++;
      s.ms.push(ms);
      for (const [, why] of out.matchAll(/^ok .* # SKIP (.+)$/gm)) s.left.set(why, (s.left.get(why) || 0) + 1);
      if (code !== 0) {
        s.red++;
        const why = first(out);
        s.why.set(why, (s.why.get(why) || 0) + 1);
        console.log(`RED ${file} round ${n} after ${Math.round(ms / 1000)}s\n    ${why}`);
        if (keep) fs.writeFileSync(path.join(keep, `${path.basename(file)}-${n}.txt`), out);
        else console.log(out);
      }
      done();
    });
  });
}

for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(1));
process.on("exit", () => (slow.forEach((k) => k.kill()), kids.forEach(end)));
await Promise.all(Array.from({ length: side }, async (_, slot) => {
  while (todo.length) await one(todo.shift(), slot);
}));

const rows = [...seen].sort((a, b) => b[1].red - a[1].red);
console.log(`\n${os.platform()} ${os.arch()}, ${times} rounds, ${side} side by side, ${busy} busy loops`);
for (const [file, s] of rows) {
  const mid = s.ms.sort((a, b) => a - b)[Math.floor(s.ms.length / 2)];
  console.log(`${s.red} of ${s.runs} red  ${Math.round(mid / 1000)}s  ${file}`);
  for (const [why, n] of s.why) console.log(`    ${n}x ${why}`);
  for (const [why, n] of s.left) console.log(`    left out ${n}x: ${why}`);
}
process.exit(rows.some(([, s]) => s.red) ? 1 : 0);
