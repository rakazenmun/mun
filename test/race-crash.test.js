import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mockServer } from "./mock.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const mock = await mockServer();
const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-race-crash-")));
const home = path.join(top, ".mun");
const dir = path.join(top, "work");
process.env.MUN_HOME = home;
fs.mkdirSync(home);
fs.mkdirSync(dir);
fs.writeFileSync(path.join(dir, "a.txt"), "a\n");
fs.writeFileSync(path.join(dir, "b.txt"), "b\n");
fs.writeFileSync(path.join(home, "keys.json"), JSON.stringify([{ id: "k1", provider: "anthropic", label: "mine", secret: "sk-ant-test-race-crash-11", added: 1 }]));
fs.writeFileSync(path.join(home, "agents.json"), JSON.stringify(["Ada", "Bo"].map((name, i) => ({ id: `a${i}`, keyId: "k1", name, model: "claude-test", role: "", folder: fs.mkdtempSync(path.join(top, "box-")), full: false, added: 1 }))));

let mun = null;

function open() {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [path.join(root, "bin", "mun.js")], { env: { ...process.env, PORT: "0", MUN_NO_OPEN: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: mock.url }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => {
      out += d;
      const m = /localhost:(\d+)\/\?k=(\w+)/.exec(out);
      if (m) done((mun = { child, base: `http://localhost:${m[1]}`, token: m[2] }));
    });
    child.stderr.on("data", (d) => (err += d));
    child.on("exit", (code) => fail(new Error(`mun quit with ${code}\n${err}`)));
  });
}

function crash() {
  const { child } = mun;
  mun = null;
  return new Promise((done) => {
    child.removeAllListeners("exit");
    child.on("exit", done);
    child.kill("SIGKILL");
  });
}

async function api(method, url, data) {
  const res = await fetch(mun.base + url, { method, headers: { "x-mun-token": mun.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error("timed out");
}

const race = async () => (await api("GET", "/api/state")).races.at(-1);
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];
const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");

test.after(async () => {
  if (mun) await crash();
  mock.server.close();
  await fs.promises.rm(top, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
});

test("a crash mid race keeps every copy and Try Again picks the job up", async () => {
  await open();
  mock.queue.by.Ada = [[{ tool: "write_file", input: { path: "a.txt", content: "ada\n" } }, { tool: "write_file", input: { path: "new/n.txt", content: "n\n" } }], say("Ada is done.")];
  Object.defineProperty(mock.queue.fail, "anthropic", { get: () => (mock.seen.at(-1).body && JSON.stringify(mock.seen.at(-1).body.system || "").includes("You are Bo,") && mock.hang ? { hang: true } : null) });
  mock.hang = true;
  await api("POST", "/api/races", { job: "Go", ids: ["a0", "a1"], folder: dir });
  await until(async () => {
    const r = await race();
    return r.lanes[0].count === 2 && r.lanes[1].state === "running";
  });
  await crash();
  await open();
  const r = await race();
  assert.equal(r.status, "open");
  assert.deepEqual(r.lanes.map((l) => l.state), ["done", "cut"]);
  assert.equal(r.lanes[0].answer, "Ada is done.");
  assert.match(r.lanes[1].why, /mun closed while Bo was working/);
  assert.equal(read("a.txt"), "a\n");
  assert.deepEqual((await api("GET", "/api/state")).agents.map((a) => a.name), ["Ada", "Bo"]);
  mock.hang = false;
  mock.queue.by.Bo = [[{ text: "Bo is done." }]];
  await api("POST", `/api/races/${r.id}/1/retry`);
  await until(async () => (await race()).lanes[1].answer === "Bo is done.");
});

test("a crash while a copy lands puts the real folder back", async () => {
  const r = await race();
  await crash();
  const undo = await import("../src/undo.js");
  const mine = r.lanes[0].folder;
  undo.land("a0", r.id, "Go", [
    { path: path.join(dir, "a.txt"), show: "a.txt", from: path.join(mine, "a.txt") },
    { path: path.join(dir, "new", "n.txt"), show: "new/n.txt", from: path.join(mine, "new", "n.txt") },
    { path: path.join(dir, "new"), show: "new", from: path.join(mine, "new"), dir: true },
  ]);
  assert.equal(read("a.txt"), "ada\n");
  fs.renameSync(path.join(dir, "new", "n.txt"), path.join(dir, "new", "n.txt.mun-new"));
  const file = path.join(home, "races.json");
  const list = JSON.parse(fs.readFileSync(file, "utf8"));
  Object.assign(list.at(-1), { status: "keeping", winner: 0 });
  fs.writeFileSync(file, JSON.stringify(list));

  await open();
  assert.equal((await race()).status, "open");
  assert.equal(read("a.txt"), "a\n");
  assert.deepEqual(fs.readdirSync(dir).sort(), ["a.txt", "b.txt"]);
  const kept = await api("POST", `/api/races/${r.id}/0/keep`);
  assert.equal(kept.status, "kept");
  assert.equal(read("a.txt"), "ada\n");
  assert.equal(read("new/n.txt"), "n\n");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, "agents.json"), "utf8")).map((a) => a.id), ["a0", "a1"]);
  assert.deepEqual(fs.readdirSync(path.join(home, "races")), []);
});

test("a crash mid test stops the test and you can run it again", async () => {
  const pid = path.join(top, "pid");
  const work = path.join(top, "tested");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "check.js"), `const fs = require("fs"); if (fs.existsSync("left")) process.exit(1); fs.writeFileSync("left", ""); if (!fs.existsSync(${JSON.stringify(pid)})) { fs.writeFileSync(${JSON.stringify(pid)}, String(process.pid)); setInterval(() => {}, 1000); }\n`);
  for (const id of ["a0", "a1"]) await api("PATCH", `/api/agents/${id}`, { full: true });
  mock.queue.by.Ada = [say("ok")];
  mock.queue.by.Bo = [say("ok")];
  await api("POST", "/api/races", { job: "Go", ids: ["a0", "a1"], folder: work, test: "node check.js" });
  await until(() => fs.existsSync(pid) && fs.readFileSync(pid, "utf8"));
  await until(async () => (await race()).lanes.every((l) => l.state === "done"));
  const i = (await race()).lanes.findIndex((l) => l.test.state === "running");
  await crash();
  await open();
  assert.deepEqual((await race()).lanes.map((l) => l.test.state), ["stopped", "stopped"]);
  await until(() => {
    try {
      process.kill(Number(fs.readFileSync(pid, "utf8")), 0);
    } catch {
      return true;
    }
  });
  await api("POST", `/api/races/${(await race()).id}/${i}/test`);
  await until(async () => (await race()).lanes[i].test.state === "pass");
  await api("POST", `/api/races/${(await race()).id}/drop`);
});
