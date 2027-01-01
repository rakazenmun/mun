import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakeVoice, tone } from "./voice/fake.js";
import { cut } from "../src/voice/cut.js";
import { hints } from "../src/voice/hints.js";
import { partsFor } from "../src/voice/parts.js";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-voice-")));
const fake = await fakeVoice(home);
Object.assign(process.env, { MUN_HOME: home, MUN_VOICE_PARTS: fake.file, MUN_VOICE_REST: "400", MUN_VOICE_LOST: "900" });
const { start } = await import("../src/server.js");
const voice = await import("../src/voice/voice.js");
const server = await start({ port: 0, quiet: true });
const url = `http://127.0.0.1:${server.address().port}`;
const at = path.join(home, "voice");

test.after(() => {
  fake.close();
  server.closeAllConnections();
  server.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

async function call(method, where, data, token = server.token) {
  const raw = Buffer.isBuffer(data);
  const res = await fetch(url + where, { method, headers: { "x-mun-token": token, "content-type": raw ? "application/octet-stream" : "application/json" }, body: raw ? data : data && JSON.stringify(data) });
  return { code: res.status, ...(await res.json()) };
}
const until = async (check) => {
  for (const end = Date.now() + 20000; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) if (check()) return;
  assert.fail(`This never came true: ${check}`);
};

test("nothing is downloaded until you ask, and talking says it isn't set up", async () => {
  const { voice: v } = await call("GET", "/api/state");
  assert.equal(v.ready, false);
  assert.equal(v.size, fake.files.engine.length + fake.files.model.length);
  assert.match((await call("POST", "/api/voice", { rate: 16000 })).error, /isn't set up yet/);
  assert.deepEqual(fake.seen, []);
  assert.ok(!fs.existsSync(at));
});

test("a download that drops goes on where it was", async () => {
  fake.cut = 2;
  await call("POST", "/api/voice/get");
  await until(() => voice.info().ready);
  assert.deepEqual(fake.seen.map(([n]) => n), ["engine", "model", "model", "model"]);
  const quarter = fake.files.model.length >> 2;
  assert.deepEqual(fake.seen.slice(2).map(([, r]) => r), [`bytes=${quarter}-`, `bytes=${quarter * 2}-`]);
  assert.deepEqual(fs.readdirSync(at).sort(), ["engine-1", "model-1"]);
  assert.ok(!fs.existsSync(path.join(at, "model-1", "test_wavs")));
});

test("a file that isn't the right one is thrown away", async () => {
  await call("DELETE", "/api/voice");
  assert.ok(!fs.existsSync(at));
  const good = fake.files.model;
  fake.files.model = Buffer.from(good).fill(0, 100, 200);
  await call("POST", "/api/voice/get");
  await until(() => voice.info().status === "error");
  assert.match(voice.info().error, /didn't match its checksum/);
  assert.equal(voice.info().ready, false);
  fake.files.model = good;
  await call("POST", "/api/voice/get");
  await until(() => voice.info().ready);
  assert.equal(voice.info().error, "");
});

test("a download can be stopped, and nothing of it stays", async () => {
  await call("DELETE", "/api/voice");
  fake.slow = 1;
  await call("POST", "/api/voice/get");
  await until(() => voice.info().done > fake.files.engine.length);
  const { voice: v } = await call("DELETE", "/api/voice/get");
  assert.deepEqual([v.status, v.ready, v.error], ["off", false, ""]);
  assert.ok(!fs.existsSync(at));
  fake.slow = 0;
  fake.down = true;
  await call("POST", "/api/voice/get");
  await until(() => voice.info().status === "error");
  assert.match(voice.info().error, /answered with 404/);
  fake.down = false;
  await call("POST", "/api/voice/get");
  await until(() => voice.info().ready);
});

test("what you say comes back as words, and nothing is written to disk", async () => {
  const before = fs.readdirSync(home, { recursive: true }).length;
  const { id } = await call("POST", "/api/voice", { rate: 48000 });
  let text = "";
  for (let i = 0; i < 100 && !text; i++) {
    text = (await call("POST", `/api/voice/${id}/hear`, tone(0.2, 48000))).text;
    await new Promise((r) => setTimeout(r, 30));
  }
  assert.equal(text, "Fix the login page.");
  assert.equal((await call("POST", `/api/voice/${id}/end`)).text, "Fix the login page.");
  assert.match((await call("POST", `/api/voice/${id}/hear`, tone(0.2))).error, /recording is over/);
  assert.equal(fs.readdirSync(home, { recursive: true }).length, before);
});

test("silence is no words, and an odd number of bytes is fine", async () => {
  const { id } = await call("POST", "/api/voice", { rate: 16000 });
  await call("POST", `/api/voice/${id}/hear`, Buffer.alloc(32001));
  assert.equal((await call("POST", `/api/voice/${id}/end`)).text, "");
});

test("another device can't hear or end your recording", async () => {
  const { id } = await call("POST", "/api/voice", { rate: 16000 });
  const { code } = await call("POST", "/api/devices/code", { name: "phone" });
  const key = await (await fetch(`${url}/api/devices`, { method: "POST", body: JSON.stringify({ code }) })).json();
  assert.ok(key.token);
  for (const [m, end] of [["POST", "/hear"], ["POST", "/end"], ["DELETE", ""]]) assert.match((await call(m, `/api/voice/${id}${end}`, m === "POST" ? {} : undefined, key.token)).error, /recording is over/);
  assert.equal((await call("POST", `/api/voice/${id}/hear`, tone(0.2), "wrong")).code, 401);
  assert.equal((await call("DELETE", `/api/voice/${id}`)).code, 200);
  assert.match((await call("POST", `/api/voice/${id}/end`)).error, /recording is over/);
});

test("an engine that breaks says so once, and the next try works", async () => {
  const crash = path.join(at, "engine-1", "crash");
  fs.writeFileSync(crash, "");
  const a = await call("POST", "/api/voice", { rate: 16000 });
  await call("POST", `/api/voice/${a.id}/hear`, tone(1));
  assert.match((await call("POST", `/api/voice/${a.id}/end`)).error, /stopped by surprise/);
  fs.rmSync(crash);
  const b = await call("POST", "/api/voice", { rate: 16000 });
  await call("POST", `/api/voice/${b.id}/hear`, tone(1));
  assert.equal((await call("POST", `/api/voice/${b.id}/end`)).text, "Fix the login page.");
});

test("the last words come, however long a slow computer needs for them", async () => {
  const slow = path.join(at, "engine-1", "slow");
  const { id } = await call("POST", "/api/voice", { rate: 16000 });
  fs.writeFileSync(slow, "");
  await call("POST", `/api/voice/${id}/hear`, tone(1));
  const said = await call("POST", `/api/voice/${id}/end`);
  fs.rmSync(slow);
  assert.deepEqual([said.text, said.error], ["Fix the login page.", undefined]);
});

test("a rate no microphone has is refused", async () => {
  for (const rate of [0, 1e9, "x", null]) assert.match((await call("POST", "/api/voice", { rate })).error, /can't use this microphone/);
});

const talk = (...parts) => {
  const rate = 1000;
  const all = parts.flatMap(([sec, loud]) => Array.from({ length: sec * rate }, (_, i) => (loud + 0.001) * Math.sin(i * 1.7)));
  return [Float32Array.from(all), rate];
};

test("a long talk is cut in a pause", () => {
  assert.equal(cut(...talk([4, 0.3], [1, 0])), 0);
  assert.equal(cut(...talk([8, 0.3], [0.4, 0], [1, 0.3])), 0);
  const at = cut(...talk([8, 0.3], [1.2, 0], [2, 0.3]));
  assert.ok(at > 8000 && at < 9200, String(at));
});

test("one with no pause is cut where it's quietest", () => {
  const at = cut(...talk([20, 0.3], [0.4, 0.05], [4, 0.3]));
  assert.ok(at > 20000 && at < 20400, String(at));
  const flat = cut(...talk([30, 0.3]));
  assert.ok(flat > 14000 && flat < 24000, String(flat));
});

test("a computer that fell behind still gets short parts", () => {
  let [x, rate] = talk([90, 0.3], [1.2, 0], [60, 0.3]);
  for (let at; (at = cut(x, rate)); x = x.slice(at)) assert.ok(at <= 24000, String(at));
  assert.ok(x.length < 24000);
});

test("an agent's name can't break the list of words it listens for", () => {
  const list = hints(["Ada", "a/b :9", "x".repeat(50), ""]).split("/");
  assert.deepEqual(list.slice(0, 2), ["Ada", "a b 9"]);
  assert.ok(list.includes("npm") && list.every((w) => /^[\w .'-]+$/.test(w)));
});

test("every system mun is built for has an engine", () => {
  for (const [os, arch] of [["darwin", "arm64"], ["darwin", "x64"], ["win32", "x64"], ["linux", "x64"], ["linux", "arm64"]]) assert.match(partsFor(os, arch)[0].url, /^https:\/\/registry\.npmjs\.org\//);
  assert.equal(partsFor("freebsd", "x64"), null);
});
