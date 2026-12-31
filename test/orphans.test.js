import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mun-orphans-"));
const bin = path.join(dir, "bin");
const tool = (name, text) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
const alive = (pid) => {
  try {
    return process.kill(pid, 0) && !/^Z/.test(spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim() || "Z");
  } catch {
    return false;
  }
};

test.before(() => {
  fs.mkdirSync(bin);
  tool("cmd", 'shift\nexec sh -c "$1"');
  tool("powershell.exe", 'at=$(node -p "new Date().toISOString()")\nsleep "${MUN_SLOW:-2}"\necho "$(cat "$MUN_KID") $at"');
  tool("taskkill", 'kill -9 "$2"');
  fs.writeFileSync(path.join(dir, "win.mjs"), `Object.defineProperty(process, "platform", { value: "win32" });\nprocess.env.comspec = ${JSON.stringify(path.join(bin, "cmd"))};\n`);
});
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

function mun(code) {
  const kid = path.join(dir, "kid");
  fs.rmSync(kid, { force: true });
  const text = `
    const { run, endLeft, looked } = await import(${JSON.stringify(new URL("../src/tools.js", import.meta.url).href)});
    let last = performance.now();
    let stood = 0;
    let early = false;
    const look = () => { stood = Math.max(stood, performance.now() - last); last = performance.now(); };
    const go = (id) => run("sleep 60 & echo $! > kid; echo hi", ${JSON.stringify(dir)}, new AbortController().signal, true, id, 30000);
    setInterval(look, 20);
    ${code}
    look();
    console.log(JSON.stringify({ stood, early }));
    process.exit();`;
  const env = { ...process.env, MUN_HOME: path.join(dir, "home"), MUN_KID: kid, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  const got = spawnSync(process.execPath, ["--import", path.join(dir, "win.mjs"), "--input-type=module", "-e", text], { env, encoding: "utf8" });
  assert.equal(got.status, 0, got.stderr);
  return { ...JSON.parse(got.stdout), pid: Number(fs.readFileSync(kid, "utf8")) };
}

async function ended(pid) {
  for (let i = 0; alive(pid) && i < 50; i++) await new Promise((r) => setTimeout(r, 100));
  const left = alive(pid);
  if (left) process.kill(pid, "SIGKILL");
  return !left;
}

const fake = { skip: process.platform === "win32" };

test("mun keeps answering while Windows looks for what a test left running", fake, async () => {
  const { stood, early, pid } = mun('let done = false; await go(""); looked().then(() => (done = true)); await new Promise((r) => setTimeout(r, 50)); early = !done; await looked();');
  assert.ok(stood < 1000, `it stood still for ${Math.round(stood)} ms`);
  assert.ok(early, "the result waited for the look");
  assert.ok(await ended(pid));
});

test("mun keeps answering while Windows looks for what a stopped agent left running", fake, async () => {
  const { stood, pid } = mun('await go("a"); await endLeft("a");');
  assert.ok(stood < 1000, `it stood still for ${Math.round(stood)} ms`);
  assert.ok(await ended(pid));
});

test("what a stopped agent left running ends too when Windows needs longer than 10 seconds to find it", fake, async () => {
  const { pid } = mun('process.env.MUN_SLOW = "11"; await go("a"); await endLeft("a");');
  assert.ok(await ended(pid));
});

test("what an agent left running still ends when mun closes during that look", fake, async () => {
  const { pid } = mun('await go("a"); endLeft("a"); await new Promise((r) => setTimeout(r, 100));');
  assert.ok(await ended(pid));
});

test("what a test left running still ends when mun closes during that look", fake, async () => {
  const { pid } = mun('go(""); await new Promise((r) => setTimeout(r, 1800));');
  assert.ok(await ended(pid));
});
