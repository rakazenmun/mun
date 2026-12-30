import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../bin/mun.js", import.meta.url));
const ssh = fileURLToPath(new URL("fake-ssh.js", import.meta.url));
const top = fs.mkdtempSync(path.join(os.tmpdir(), "mun-connect-"));
const far = path.join(top, "far");
const near = path.join(top, "near");
const mode = path.join(top, "mode");
const log = path.join(top, "log");
for (const d of [far, near]) fs.mkdirSync(d);
const base = { PATH: process.env.PATH, HOME: near, MUN_NO_OPEN: "1", MUN_SSH: ssh, FAKE_HOME: far, FAKE_LOG: log, FAKE_MODE: mode, TMPDIR: top };
const there = { PATH: process.env.PATH, HOME: far, MUN_OLLAMA_HOST: "http://127.0.0.1:9", PORT: "0" };
const opts = { skip: process.platform === "win32" };
const jobs = [];

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(check, ms = 20000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) {
    const out = await check();
    if (out) return out;
  }
  throw new Error(`timed out: ${jobs.at(-1)?.out}`);
}

function connect(...args) {
  const child = spawn(process.execPath, [bin, "connect", ...args], { env: base, stdio: ["ignore", "pipe", "pipe"] });
  const job = { child, out: "" };
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (job.out += d));
  job.done = new Promise((done) => child.on("close", (code) => done(Object.assign(job, { code }))));
  job.sees = (re) => until(() => re.exec(job.out) || (child.exitCode !== null && Promise.reject(new Error(job.out))));
  job.end = () => (child.kill(), job.done);
  jobs.push(job);
  return job;
}

const mun = (...args) => new Promise((done) => execFile(process.execPath, [bin, ...args], { env: there }, (err, out, bad) => done({ code: err?.code || 0, out: out + bad })));
const link = /http:\/\/127\.0\.0\.1:(\d+)\/#in=([\da-z]{5}-[\da-z]{5})/;

async function signIn(job) {
  const [, port, code] = await job.sees(link);
  const url = `http://127.0.0.1:${port}`;
  const { token } = await (await fetch(`${url}/api/devices`, { method: "POST", body: JSON.stringify({ code }) })).json();
  return { url, token, state: async () => (await fetch(`${url}/api/state`, { headers: { "x-mun-token": token } })).json() };
}

test.after(async () => {
  for (const j of jobs) await j.end();
  await mun("stop", "--now");
  await fs.promises.rm(top, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
});

test("a computer without mun says so", opts, async () => {
  const { code, out } = await connect("me@far").done;
  assert.equal(code, 1);
  assert.match(out, /mun isn't on me@far yet\. Install it there/);
});

test("one command starts mun there, signs this browser in and leaves mun running", opts, async () => {
  const serve = spawn(process.execPath, [bin, "serve"], { env: there });
  await new Promise((done) => serve.stdout.once("data", done));
  serve.kill();
  await new Promise((done) => serve.on("exit", done));
  assert.ok(fs.statSync(path.join(far, ".mun", "mun")).mode & 0o100);

  const job = connect("me@far", "--", "-p", "2222");
  const page = await signIn(job);
  assert.match(job.out, /mun is running on .+ now, and keeps running when you close this\./);
  const state = await page.state();
  assert.equal(state.home, far);
  assert.match(state.devices[0].name, / on /);
  const args = JSON.parse(fs.readFileSync(log, "utf8").trim().split("\n").at(-1));
  assert.deepEqual(args.slice(args.indexOf("-p"), args.indexOf("-p") + 3), ["-p", "2222", "me@far"]);
  await job.end();
  assert.match((await mun("link")).out, /^http:\/\/localhost:\d+\/#in=/);
});

test("the page comes back after the connection drops and after mun restarts", opts, async () => {
  const job = connect("me@far");
  const page = await signIn(job);
  const kids = execFileSync("ps", ["-o", "pid=,ppid=", "-A"], { encoding: "utf8" }).split("\n").map((l) => l.trim().split(/\s+/).map(Number)).filter(([, up]) => up === job.child.pid);
  for (const [pid] of kids) process.kill(pid);
  await job.sees(/Connection lost\. Trying again\./);
  await assert.rejects(page.state());
  await job.sees(/Connected again\./);
  assert.equal((await page.state()).home, far);

  assert.match((await mun("stop")).out, /mun stopped/);
  await job.sees(/mun closed on/);
  await assert.rejects(page.state());
  const serve = spawn(process.execPath, [bin, "serve"], { env: there, detached: true, stdio: "ignore" });
  serve.unref();
  await job.sees(/mun is back on/);
  assert.equal((await page.state()).home, far);
  await job.end();
});

test("the port stays taken while the connection is down, so no other program gets the browser's key", opts, async () => {
  const job = connect("me@far");
  const { url } = await signIn(job);
  await mun("stop");
  await job.sees(/mun closed on/);
  const port = Number(new URL(url).port);
  const free = await new Promise((done) => {
    const s = net.createServer().once("error", () => done(false)).listen(port, "127.0.0.1", () => s.close(() => done(true)));
  });
  assert.equal(free, false);
  await job.end();
});

test("connections started at once each get a port and share the mun they start", opts, async () => {
  assert.match((await mun("stop")).out, /mun stopped|isn't running/);
  const said = path.join(far, ".mun", "log.txt");
  const starts = () => (fs.readFileSync(said, "utf8").match(/ start mun /g) || []).length;
  const was = starts();
  const all = Array.from({ length: 4 }, () => connect("me@far"));
  const ports = await Promise.all(all.map(async (j) => (await j.sees(link))[1]));
  assert.equal(new Set(ports).size, 4);
  for (const p of ports) assert.equal((await fetch(`http://127.0.0.1:${p}/icon.svg`)).status, 200);
  assert.equal(starts(), was + 1);
  for (const j of all) await j.end();
});

test("what the other computer prints can't draw in the terminal or pick the link", opts, async () => {
  fs.writeFileSync(mode, "noise");
  const job = connect("me@far");
  await signIn(job);
  assert.doesNotMatch(job.out, /not json/);
  await job.end();
  fs.writeFileSync(mode, "refused");
  const bad = await connect("me@far").done;
  assert.equal(bad.code, 1);
  assert.match(bad.out, /Permission denied \(publickey\)\.\\u\{1b\}\[31m/);
  fs.writeFileSync(mode, "closed");
  const shut = await connect("me@far").done;
  assert.equal(shut.code, 1);
  assert.match(shut.out, /mun's page didn't come through/);
  fs.rmSync(mode);
});

test("a wrong computer name can't add options to ssh", opts, async () => {
  const before = fs.readFileSync(log, "utf8");
  for (const args of [[], ["--", "-oProxyCommand=touch x"], ["me@far -oProxyCommand=x"]]) {
    const { code } = await connect(...args).done;
    assert.equal(code, 2, args.join());
  }
  assert.equal(fs.readFileSync(log, "utf8"), before);
});

test("serve, link and stop say what's going on", opts, async () => {
  await mun("stop");
  assert.match((await mun("link")).out, /mun isn't running here/);
  assert.match((await mun("stop")).out, /mun isn't running here/);
  for (const at of ["http://x.example", "x.example", "https://x.example/path", "https://me:pw@x.example"]) assert.equal((await mun("serve", "--at", at)).code, 2, at);
  assert.equal((await mun("serve", "--boot", "maybe")).code, 2);
  const serve = spawn(process.execPath, [bin, "serve", "--at", "https://home.example.ts.net"], { env: there });
  await new Promise((done) => serve.stdout.once("data", done));
  assert.match((await mun("link")).out, /^https:\/\/home\.example\.ts\.net\/#in=/);
  const two = await mun("serve");
  assert.equal(two.code, 0);
  assert.match(two.out, /already running/);
  serve.kill("SIGHUP");
  await wait(300);
  assert.equal(serve.exitCode, null);
  assert.match((await mun("stop")).out, /mun stopped/);
});
