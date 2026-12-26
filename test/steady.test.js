import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-steady-"));
Object.assign(process.env, { MUN_RETRY_SECONDS: "0.05,0.05", MUN_OFFLINE_SECONDS: "0.05", MUN_OFFLINE_HOURS: "12", MUN_LOOK_MS: "50" });
const mock = await mockServer();
Object.assign(process.env, { MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: mock.url });

const now = Date.now;
let off = 0;
Date.now = () => now() + off;

const store = await import("../src/store.js");
const agents = await import("../src/agent.js");
const schedule = await import("../src/schedule.js");
const trigger = await import("../src/trigger.js");
const { bus, send } = await import("../src/bus.js");
const providers = await import("../src/providers/index.js");
const { explain } = await import("../src/errors.js");
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://127.0.0.1:${server.address().port}`;

const api = async (method, url, data) => (await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data && JSON.stringify(data) })).json();

async function until(check, ms = 10000) {
  const end = now() + ms;
  while (now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("timed out");
}

test.after(() => {
  server.closeAllConnections();
  server.close();
  mock.server.closeAllConnections();
  mock.server.close();
});

const key = await api("POST", "/api/keys", { provider: "anthropic", secret: "sk-ant-steady-123456" });
const make = async (name) => agents.get((await api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", full: true })).id);
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];
const tell = (r, text) => api("POST", "/api/chat", { to: r.data.name, text });
const heard = (r, text) => r.events.some((e) => e.type === "msg" && e.dir === "out" && e.text === text);
const notes = (r) => r.events.filter((e) => e.type === "note").map((e) => e.text);

// clock
const at = (d, h, m, s = 0) => new Date(2026, 11, d, h, m, s).getTime();
const plan = (more) => ({ id: store.newId(), agentId: "none", text: "check", ...more });

test("a schedule set while the clock was wrong goes back to its real time", () => {
  store.saveSchedules([plan({ repeat: "day", time: "09:00", last: at(14, 9, 0) + 4 * 365 * 864e5, next: at(15, 9, 0) + 4 * 365 * 864e5 }), plan({ repeat: "once", at: at(20, 9, 0), next: at(20, 9, 0) })]);
  const ran = [];
  schedule.tick((s) => ran.push(s.repeat), at(14, 8, 0));
  assert.deepEqual(store.listSchedules().map((s) => s.next), [at(14, 9, 0), at(20, 9, 0)]);
  schedule.tick((s) => ran.push(s.repeat), at(14, 9, 0, 5));
  assert.deepEqual(ran, ["day"]);
});

test("a clock that steps back a few seconds doesn't run a schedule twice", () => {
  store.saveSchedules([plan({ repeat: "hour", time: "00:15", next: at(14, 9, 15) })]);
  let ran = 0;
  for (const t of [at(14, 9, 15, 2), at(14, 9, 14, 58), at(14, 9, 15, 3), at(14, 10, 14, 59)]) schedule.tick(() => ran++, t);
  assert.equal(ran, 1);
  schedule.tick(() => ran++, at(14, 10, 15, 1));
  assert.equal(ran, 2);
});

test("hours of sleep over many runs and midnight run each schedule once", () => {
  store.saveSchedules([plan({ repeat: "hour", time: "00:15", next: at(14, 22, 15) }), plan({ repeat: "day", time: "00:00", next: at(15, 0, 0) })]);
  const ran = [];
  schedule.tick((s) => ran.push(s.repeat), at(15, 7, 40));
  assert.deepEqual(ran, ["hour", "day"]);
  assert.deepEqual(store.listSchedules().map((s) => s.next), [at(15, 8, 15), at(16, 0, 0)]);
});

test("a schedule that can't start doesn't take the others down", () => {
  store.saveSchedules([plan({ repeat: "day", time: "09:00", next: at(14, 9, 0), text: "a" }), plan({ repeat: "day", time: "09:00", next: at(14, 9, 0), text: "b" })]);
  const ran = [];
  assert.throws(() => schedule.tick((s) => {
    if (s.text === "a") throw new Error("no room");
    ran.push(s.text);
  }, at(14, 9, 0)), /no room/);
  assert.deepEqual(ran, ["b"]);
  store.saveSchedules([]);
});

test("a limit that ran out while the computer slept ends right after it wakes", async () => {
  const r = await make("Ada");
  mock.queue.by.Ada = [{ limit: 7200 }, say("Awake.")];
  await tell(r, "go");
  await until(() => r.status === "limit");
  off += 3 * 36e5;
  await until(() => heard(r, "Awake.") && !r.running, 3000);
  assert.equal(notes(r).at(-1), "The limit has reset, so it's trying again.");
});

// connection
test("an agent waits out hours with no internet and then goes on", async () => {
  const r = await make("Bo");
  const was = process.env.MUN_ANTHROPIC_URL;
  process.env.MUN_ANTHROPIC_URL = "http://127.0.0.1:9";
  mock.queue.by.Bo = [say("Back online.")];
  await tell(r, "go");
  await until(() => notes(r).length === 3, 60000);
  off += 9 * 36e5;
  await new Promise((go) => setTimeout(go, 400));
  assert.equal(r.status, "working");
  assert.deepEqual(notes(r), ["Couldn't reach Anthropic. Trying again in 0.05 seconds, 1 of 2.", "Couldn't reach Anthropic. Trying again in 0.05 seconds, 2 of 2.", "Couldn't reach Anthropic. mun tries again every minute until it's back."]);
  off += 4 * 36e5;
  await until(() => r.status === "error", 60000);
  process.env.MUN_ANTHROPIC_URL = was;
  await api("POST", `/api/agents/${r.data.id}/retry`);
  await until(() => heard(r, "Back online.") && !r.running);
});

test("an answer that died while the computer slept is asked for again right after it wakes", async () => {
  const r = await make("Sol");
  const was = process.env.MUN_ANTHROPIC_URL;
  let got = 0;
  const line = net.createServer((socket) => {
    socket.on("error", () => {});
    if (got++) return socket.pipe(net.connect(new URL(was).port, "127.0.0.1").on("error", () => {})).pipe(socket);
    socket.write("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n");
  });
  await new Promise((go) => line.listen(0, "127.0.0.1", go));
  process.env.MUN_ANTHROPIC_URL = `http://127.0.0.1:${line.address().port}`;
  mock.queue.by.Sol = [say("Morning.")];
  await tell(r, "go");
  await until(() => got === 1);
  await new Promise((go) => setTimeout(go, 200));
  assert.equal(r.status, "working");
  off += 3 * 36e5;
  await until(() => heard(r, "Morning.") && !r.running, 3000);
  process.env.MUN_ANTHROPIC_URL = was;
  assert.deepEqual(notes(r), ["Couldn't reach Anthropic. Trying again in 0.05 seconds, 1 of 2."]);
  line.close();
});

for (const provider of ["anthropic", "openai", "gemini"]) test(`${provider}: a connection cut by the network reads as no internet and is tried again`, async () => {
  const web = net.createServer((socket) => socket.resetAndDestroy());
  await new Promise((go) => web.listen(0, "127.0.0.1", go));
  const err = await providers.provider({ provider, secret: "sk-ant-x", url: `http://127.0.0.1:${web.address().port}` }).step({ model: "m", system: "s", history: [{ role: "user", content: "hi", parts: [{ text: "hi" }] }], tools: [], on: () => {} }).catch((e) => e);
  web.close();
  const { line, lost, away } = explain(err, { provider }, "m");
  assert.match(line, /^Couldn't reach (Anthropic|OpenAI|Gemini)\.$/);
  assert.ok(lost && away);
});

test("a Wi-Fi that's on but goes nowhere is tried again too", () => {
  for (const code of ["ENETUNREACH", "EHOSTUNREACH", "ENETDOWN", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT"]) {
    const err = Object.assign(new Error("Request to api.anthropic.com timed out"), { name: "APIConnectionTimeoutError", cause: Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("x"), { code }) }) });
    assert.equal(explain(err, { provider: "anthropic" }, "m").away, true, code);
  }
});

test("a company that's overloaded for a moment doesn't end the job", async () => {
  const r = await make("Cy");
  let n = 0;
  mock.queue.fail.anthropic = () => ++n <= 2 && { status: n === 1 ? 529 : 500 };
  mock.queue.by.Cy = [say("Made it.")];
  await tell(r, "go");
  await until(() => heard(r, "Made it.") && !r.running);
  mock.queue.fail.anthropic = null;
  assert.deepEqual(notes(r), ["Anthropic is overloaded right now. Trying again in 0.05 seconds, 1 of 2.", "Anthropic had a server error. Trying again in 0.05 seconds, 2 of 2."]);
});

test("a slow GitHub answer that comes late doesn't send old commits again", async () => {
  const one = { sha: "a".repeat(40), commit: { message: "one", author: { name: "x" } } };
  const two = { sha: "b".repeat(40), commit: { message: "two", author: { name: "x" } } };
  let list = [one];
  let slow = false;
  let free;
  const gh = http.createServer((req, res) => {
    const out = JSON.stringify(list);
    const go = () => res.writeHead(200, { "content-type": "application/json" }).end(out);
    slow ? (free = go) : go();
  });
  await new Promise((go) => gh.listen(0, "127.0.0.1", go));
  process.env.MUN_GITHUB_API = `http://127.0.0.1:${gh.address().port}`;
  store.saveTriggers([{ id: "t1", agentId: "none", repo: "me/app", on: ["push"], how: "poll", text: "look" }]);
  const fired = [];
  const look = () => trigger.tick((t, text) => fired.push(text));
  await look();
  slow = true;
  const late = look();
  await until(() => free);
  slow = false;
  list = [two, one];
  const next = look();
  await new Promise((go) => setTimeout(go, 50));
  free();
  await Promise.all([late, next]);
  await look();
  await look();
  assert.equal(fired.length, 1);
  assert.match(fired[0], /1 new commit on/);
  store.saveTriggers([]);
  gh.close();
});

test("a page that stopped reading is let go instead of piling up in memory", async () => {
  const before = bus.listenerCount("out");
  const req = http.get(`${base}/api/events`, { headers: { "x-mun-token": server.token } }, (res) => res.pause());
  req.on("error", () => {});
  await until(() => bus.listenerCount("out") === before + 1);
  for (let i = 0; i < 40; i++) send({ op: "toast", text: "x".repeat(1e6) });
  await until(() => bus.listenerCount("out") === before);
});

// disk
test("the log files are cut while mun runs, not only when it opens", async () => {
  const r = await make("Di");
  for (const name of ["events.jsonl", "log.jsonl"]) {
    const file = path.join(r.dir, name);
    fs.writeFileSync(file, Array.from({ length: 21000 }, (_, i) => JSON.stringify({ n: i, at: i, type: "note", text: "x".repeat(1000) })).join("\n") + "\n");
    assert.ok(fs.statSync(file).size > 20e6);
  }
  for (let i = 0; i < 500; i++) {
    agents.addEvent(r, { type: "note", text: `new ${i}` });
    agents.log(r, { kind: "note", text: `new ${i}` });
  }
  for (const name of ["events.jsonl", "log.jsonl"]) {
    const text = fs.readFileSync(path.join(r.dir, name), "utf8");
    assert.ok(text.length < 5e6);
    assert.match(text, /new 499/);
  }
});

test("writing to a folder's path says what to change", async () => {
  const r = await make("Ed");
  mock.queue.by.Ed = [[{ tool: "write_file", input: { path: r.data.folder, content: "hi" } }], say("Done.")];
  await tell(r, "go");
  await until(() => heard(r, "Done.") && !r.running);
  assert.match(r.events.find((e) => e.type === "tool").output, /folder. Add the file's name/);
});

test("a mistake nobody caught is logged and npm run web stays open", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mun-stray-"));
  const stray = "data:text/javascript,setTimeout(() => Promise.reject(new TypeError('stray')), 1500)";
  const child = spawn(process.execPath, ["--import", stray, path.join(import.meta.dirname, "..", "bin", "mun.js")], { env: { ...process.env, MUN_HOME: dir, PORT: "0", MUN_NO_OPEN: "1" }, stdio: ["ignore", "pipe", "ignore"] });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  const url = (await until(() => /http:\S+/.exec(out), 20000))[0];
  await until(() => /error Unhandled: TypeError/.test(fs.readFileSync(path.join(dir, "log.txt"), "utf8")), 20000);
  assert.equal((await fetch(url)).status, 200);
  child.kill();
});

test("commands that ended leave the list mun ends things from", { skip: process.platform === "win32" }, async () => {
  const { run, endLeft } = await import("../src/tools.js");
  const signal = new AbortController().signal;
  const list = () => store.load("commands.json", []);
  await run("(sleep 2 &) ; echo hi", home, signal, false, "a1");
  assert.equal(list().length, 1);
  const group = -list()[0].pid;
  await until(() => {
    try {
      return process.kill(group, 0) && false;
    } catch {
      return true;
    }
  });
  await run("(sleep 60 &) ; echo hi", home, signal, false, "a2");
  assert.deepEqual(list().map((j) => j.id), ["a2"]);
  endLeft();
  assert.deepEqual(list(), []);
});
