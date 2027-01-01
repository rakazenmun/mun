import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer, real } from "./mock.js";

const GB = 2 ** 30;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-advice-"));
process.env.MUN_HOME = home;
process.env.MUN_COMPUTER = JSON.stringify({ memory: 16 * GB, chip: "Apple M3", shared: true, card: null, disk: 100e9 });
const mock = await mockServer();
process.env.MUN_OLLAMA_HOST = mock.url;
const { suggest, trouble } = await import("../src/advice.js");
const { tried } = await import("../src/tried.js");
Object.assign(tried, real);
const good = await import("../src/good.js");
const picks = await import("../src/picks.js");
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

test.after(() => {
  server.close();
  mock.server.close();
});

const every = ["coding", "tools", "chat", "router"];
const m = (tag, size, secs, good, more = {}) => ({ tag, name: tag, size: size * 1e9, mem: (size + 1) * 1e9, secs: { coding: secs, tools: secs, chat: secs, router: secs }, good, rate: 0.98, ...more });
const all = [m("tiny", 1, 10, ["chat"]), m("small", 3, 40, every), m("mid", 5, 90, every, { rate: 1 }), m("eyes", 6, 120, every, { sees: true }), m("huge", 19, 100, every, { rate: 1, sees: true }), m("bad", 2, 5, [])];
const at = (memory, disk = 100) => ({ memory: memory * GB, spare: { 8: 5, 16: 10, 32: 22 }[memory] * GB, disk: disk * 1e9 });

test("it suggests what fits, best first, then a lighter one, then one that reads pictures", () => {
  assert.deepEqual(suggest(all, at(8), 5e9), ["small", "tiny"]);
  assert.deepEqual(suggest(all, at(16), 10e9), ["mid", "small", "eyes"]);
  assert.deepEqual(suggest(all, at(32), 22e9), ["mid", "small", "huge"]);
  assert.ok(!suggest(all, at(32), 22e9).includes("bad"));
  assert.deepEqual(suggest([all[5]], at(16), 10e9), [], "a model that failed everything is never suggested");
  const coder = m("coder", 1, 100, ["coding"]);
  assert.deepEqual(suggest([all[1], coder], at(8), 5e9), ["small"], "slower at the one kind it does is no lighter pick");
});

test("it says what's in the way: memory, your cap, or disk", () => {
  const huge = all[4];
  assert.match(trouble(huge, at(16), 10e9), /^Needs about 20\.0 GB of memory\. This computer has about 10\.7 GB for a model/);
  assert.match(trouble(huge, at(32), 10e9), /more than your 10 GB memory cap\.$/);
  assert.equal(trouble(huge, at(32), 22e9), "");
  assert.match(trouble(huge, at(32, 12), 22e9), /^Needs about [\d.]+ GB of free disk for the download, and 12\.0 GB is free\.$/);
  assert.equal(trouble(huge, at(32, 12), 22e9, true), "", "it's downloaded already");
});

test("the page gets scores with a date and a version, and no tries for a model nobody tested", async () => {
  mock.queue.tags = ["qwen3.5:4b", "my-own:7b"];
  const v = await api("GET", "/api/keys/local/advice");
  const by = (tag) => v.models.find((x) => x.tag === tag);
  assert.equal(v.computer.chip, "Apple M3");
  assert.ok(v.suggest.length && v.suggest.length <= 3);
  assert.match(by("qwen3.5:4b").at, /^\d{4}-\d\d-\d\d$/);
  assert.match(by("qwen3.5:4b").mun, /^\d+\.\d+\.\d+$/);
  assert.equal(by("qwen3.5:4b").got, true);
  assert.equal(by("my-own:7b").tried, false);
  assert.equal(by("my-own:7b").score, undefined);
  assert.equal(by("granite4:3b").off, true);
  assert.ok(!v.suggest.includes("granite4:3b"));
});

test("a changed tag isn't given the score of the model it took the place of", async () => {
  const { settings } = await api("GET", "/api/state");
  await api("PATCH", "/api/settings", { models: settings.models.map((x) => (x.tag === "qwen3.5:4b" ? { ...x, tag: "qwen3.5:27b" } : x)) });
  const v = await api("GET", "/api/keys/local/advice");
  assert.equal(v.models.find((x) => x.tag === "qwen3.5:27b").tried, false);
  await api("PATCH", "/api/settings", { models: settings.models });
});

test("the memory cap starts at what this computer can spare", async () => {
  assert.equal((await api("GET", "/api/state")).settings.cap, 11);
});

test("every tested model has what the page shows", () => {
  for (const [tag, s] of Object.entries(tried)) {
    assert.ok(s.size > 1e8 && s.mem > s.size * 0.6 && s.good.every((k) => s.secs[k] > 0), tag);
    assert.ok(Object.keys(s.score).length, tag);
    for (const k of s.good) assert.ok(s.score[k][0] / s.score[k][1] >= 0.9, `${tag} ${k}`);
  }
});

test("the models mun lists and ships in its teams are good at the job they get", () => {
  for (const m of picks.list()) assert.ok(!good.score(m.tag) || good.score(m.tag).good.length, m.tag);
  assert.ok(Object.keys(good.kinds).every((k) => good.can(picks.small(), k)));
  const dir = new URL("../teams/", import.meta.url);
  for (const file of fs.readdirSync(dir)) {
    const { agents } = JSON.parse(fs.readFileSync(new URL(file, dir), "utf8"));
    for (const a of agents.filter((a) => a.provider === "ollama")) assert.ok(good.can(a.model, /\bcode\b/i.test(a.role) && a.name === "Coder" ? "coding" : "tools"), `${file} ${a.name}`);
  }
});

test("nothing about the computer is sent anywhere", () => {
  assert.ok(!mock.seen.some((x) => JSON.stringify(x).includes("Apple M3")));
});
