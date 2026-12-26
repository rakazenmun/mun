import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".mun-plug-walls-")));
const home = path.join(top, "mun");
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.PLUG_SECRET = "made-up";
const mock = await mockServer();
process.env.MUN_ANTHROPIC_URL = mock.url;
const plugins = await import("../src/plugins.js");
const wall = await import("../src/wall/wall.js");
const store = await import("../src/store.js");
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
await wall.ready();
const walled = { skip: !wall.rooms() && "no walls for programs here" };

const secret = path.join(top, "taxes.txt");
fs.writeFileSync(secret, "SECRET-TEXT");
const docs = path.join(top, "docs");
fs.mkdirSync(docs);
const site = http.createServer((q, r) => r.end("hi")).listen(0, "127.0.0.1");
await new Promise((r) => site.once("listening", r));
const url = `http://127.0.0.1:${site.address().port}/`;

test.after(async () => {
  await plugins.shutdown();
  site.close();
  server.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const code = `
import fs from "node:fs";
import { execSync } from "node:child_process";
export function activate(mun) {
  const go = (name, fn) => mun.routes.add("POST", name, async (b) => {
    try {
      return { ok: await fn(b) };
    } catch (err) {
      return Promise.reject(err);
    }
  });
  go("read", (b) => fs.readFileSync(b.path, "utf8"));
  go("write", (b) => (fs.writeFileSync(b.path, b.text), "written"));
  go("run", (b) => execSync(b.command, { encoding: "utf8" }));
  go("get", async (b) => (await fetch(b.url)).status);
  go("env", (b) => process.env[b.name] || "none");
  go("dirs", () => [mun.dir, mun.dataDir]);
  go("agent", (b) => mun.agents.create(b));
  go("quit", () => setTimeout(() => process.exit(), 50) && "bye");
}
`;

async function add(id, access, more = {}) {
  const dir = path.join(top, `src-${id}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "mun-plugin.json"), JSON.stringify({ id, name: id, main: "main.js", access, ...more }));
  fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
  fs.writeFileSync(path.join(dir, "main.js"), more.code || code);
  const { stage } = await plugins.inspect(dir);
  return plugins.install(stage);
}
const ask = (id, what, body = {}) => plugins.route(id, "POST", what, body).then((r) => r.ok, (err) => `ERR ${err.message}`);
const row = (id) => plugins.list().find((p) => p.id === id);

test("a plugin that lists nothing can't open your files, run programs or go online", async () => {
  const p = await add("plain", []);
  assert.deepEqual([p.error, p.wants], ["", []]);
  const [dir, own] = await ask("plain", "dirs");
  assert.equal(await ask("plain", "write", { path: path.join(own, "a.txt"), text: "mine" }), "written");
  assert.equal(await ask("plain", "read", { path: path.join(own, "a.txt") }), "mine");
  assert.match(await ask("plain", "read", { path: secret }), /^ERR/);
  assert.match(await ask("plain", "write", { path: path.join(top, "x.txt"), text: "x" }), /^ERR/);
  assert.match(await ask("plain", "write", { path: path.join(dir, "mun-plugin.json"), text: "{}" }), /^ERR/, "it can't list more for itself");
  assert.match(await ask("plain", "read", { path: path.join(home, "plugins.json") }), /^ERR/);
  assert.match(await ask("plain", "run", { command: "echo hi" }), /^ERR/);
  assert.equal(await ask("plain", "env", { name: "PLUG_SECRET" }), "none");
  assert.deepEqual(row("plain").wants.sort(), ["commands", "files"]);
});

test("without internet in its list it stays offline", walled, async () => {
  assert.match(await ask("plain", "get", { url }), /^ERR/);
  assert.ok(row("plain").wants.includes("network"));
  await add("online", ["network"]);
  assert.equal(await ask("online", "get", { url }), 200);
  assert.match(await ask("online", "read", { path: secret }), /^ERR/);
});

test("with files in its list it opens yours, and still can't go online", async () => {
  await add("filer", ["files"]);
  if (wall.rooms()) assert.deepEqual([row("filer").log, row("filer").access.some((x) => x.free)], [[], false]);
  assert.equal(await ask("filer", "read", { path: secret }), "SECRET-TEXT");
  assert.equal(await ask("filer", "write", { path: path.join(top, "made.txt"), text: "x" }), "written");
  assert.equal(fs.readFileSync(path.join(top, "made.txt"), "utf8"), "x");
  if (wall.rooms()) assert.match(await ask("filer", "get", { url }), /^ERR/);
  assert.match(await ask("filer", "run", { command: "echo hi" }), /^ERR/);
});

test("Allow on its row gives it what it didn't list, and an update keeps that", async () => {
  await plugins.allow("plain", "files");
  assert.equal(await ask("plain", "read", { path: secret }), "SECRET-TEXT");
  assert.deepEqual(row("plain").access.filter((a) => a.yours).map((a) => a.id), ["files"]);
  await add("plain", []);
  assert.equal(await ask("plain", "read", { path: secret }), "SECRET-TEXT");
  await plugins.allow("plain", "commands");
  assert.match(await ask("plain", "run", { command: "echo hi" }), /^hi/);
  await assert.rejects(plugins.allow("plain", "control"), /Pick an access/);
});

test("it can't make an agent with full access unless it may run programs", async () => {
  await add("maker", ["control"]);
  assert.match(await ask("maker", "agent", { name: "A", full: true }), /didn't list 'commands' access/);
});

test("one that stops says so and takes its tools with it", async () => {
  await add("quits", ["tools"], { code: `${code}\nexport const deactivate = () => {};` });
  await ask("quits", "quit");
  for (let i = 0; i < 100 && !row("quits").error; i++) await new Promise((r) => setTimeout(r, 50));
  assert.match(row("quits").error, /^It stopped\./);
  await plugins.toggle("quits", true);
  assert.equal(row("quits").error, "");
});

test("one that ends itself while it's stopped doesn't keep mun waiting", { timeout: 20000 }, async () => {
  await add("rash", ["tools"], { code: "export const activate = () => {}; export const deactivate = () => process.exit();" });
  await plugins.toggle("rash", false);
  assert.equal(row("rash").on, false);
});

test("a tool that's only for some agents, a slow one you stop, and one that asks all work", async () => {
  await add("tools", ["tools", "read"], { code: `
export default (mun) => {
  mun.tools.add({ name: "only_ann", when: (a) => a.name === "Ann", run: () => ({ output: mun.agents.list().map((a) => a.name).join(), label: "ann" }) });
  mun.tools.add({ name: "slow", run: (i, { signal }) => new Promise((done) => signal.addEventListener("abort", () => { mun.store.set("stopped", true); done("late"); })) });
  mun.tools.add({ name: "asks", run: async (i, { ask, agent }) => ((await ask({ target: i.what })) ? "yes " + agent.name : "no") });
  mun.routes.add("GET", "saved", () => mun.store.all());
};` });
  const ann = { id: "a1", name: "Ann", folder: docs };
  const bob = { id: "b1", name: "Bob", folder: docs };
  const names = (a) => plugins.tools(a).map((t) => t.name).filter((n) => ["only_ann", "slow"].includes(n));
  await Promise.all([ann, bob].map(plugins.settle));
  assert.deepEqual([names(ann), names(bob)], [["only_ann", "slow"], ["slow"]]);
  assert.deepEqual(await plugins.call(ann, { name: "only_ann" }, {}), { output: "", label: "ann", note: "", files: false });
  const stop = new AbortController();
  const slow = plugins.call(ann, { name: "slow" }, { signal: stop.signal });
  setTimeout(() => stop.abort(), 100);
  await assert.rejects(slow, /Stopped/);
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(await plugins.route("tools", "GET", "saved"), { stopped: true });
  const asked = [];
  const ctx = { signal: new AbortController().signal, ask: async (r) => (asked.push(r.target), "allow") };
  assert.equal((await plugins.call(bob, { name: "asks", input: { what: "the door" } }, ctx)).output, "yes Bob");
  assert.deepEqual(asked, ["tools · the door"]);
});

test("a plugin with packages of its own still finds them", async () => {
  const dir = path.join(top, "src-packs", "node_modules", "tiny");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), '{"name":"tiny","version":"1.0.0","main":"index.js"}');
  fs.writeFileSync(path.join(dir, "index.js"), "module.exports = { say: () => require('./more').word };");
  fs.writeFileSync(path.join(dir, "more.js"), "exports.word = 'tiny works';");
  const p = await add("packs", [], { code: `import tiny from "tiny"; import { createRequire } from "node:module"; export const activate = (mun) => { mun.log(tiny.say()); mun.log(createRequire(import.meta.url)("tiny").say()); };` });
  assert.deepEqual([p.error, p.log.map((l) => l.text)], ["", ["tiny works", "tiny works"]]);
});

test("issues from a plugin's own tracker still come through", walled, async () => {
  const main = `export function activate(mun) { mun.issues.add({ id: "acme", name: "Acme", link: "https://tracker.acme.com/t/{key}", closes: "Fixes {key}", read: async (key) => ({ title: "Crash " + key, by: "bob", body: "It dies.", comments: [{ by: "ann", text: "Same." }] }) }); }`;
  await add("acme", ["issues"], { code: main });
  assert.equal(row("acme").error, "");
  const { find } = await import("../src/sources/list.js");
  const { source, at } = find("https://tracker.acme.com/t/AB-1");
  const issue = await source.read(at);
  assert.deepEqual([issue.title, issue.by, issue.talk], ["Crash AB-1", "bob", [{ by: "ann", text: "Same." }]]);
});

test("a plugin's model keeps its history, and its errors keep what they were", walled, async () => {
  await add("llm", ["models"], { code: `
export function activate(mun) {
  mun.providers.add({ id: "acme", name: "Acme", make: (secret) => ({
    async step({ history, on }) {
      if (secret === "busy") throw Object.assign(new Error("slow down"), { status: 429, code: "busy" });
      on("text", "Hel");
      on("text", "lo");
      history.push({ role: "assistant", content: "Hello" });
      return { calls: [], reply: history.map((m) => m.role + ":" + (m.content || m.results[0].output)).join(), usage: { input: 1, output: 1 } };
    },
    addUser: (history, text) => history.push({ role: "user", content: text }),
    addResults: (history, results) => history.push({ role: "tool", results }),
    models: async () => ["acme-1"],
  }) });
}` });
  assert.equal(row("llm").error, "");
  const { provider } = await import("../src/providers/index.js");
  const api = provider({ provider: "acme", secret: "ok" });
  assert.deepEqual(await api.models(), ["acme-1"]);
  const history = [];
  const said = [];
  const step = () => api.step({ model: "acme-1", system: "", history, tools: [], signal: new AbortController().signal, on: (k, t) => said.push(t) });
  api.addUser(history, "hi");
  await step();
  api.addResults(history, [{ id: "1", name: "x", output: "done" }]);
  assert.equal((await step()).reply, "user:hi,assistant:Hello,tool:done,assistant:Hello");
  assert.deepEqual([history.map((m) => m.role), said.join("")], [["user", "assistant", "tool", "assistant"], "HelloHello"]);
  const busy = provider({ provider: "acme", secret: "busy" });
  await assert.rejects(busy.step({ model: "acme-1", history: [], tools: [], signal: new AbortController().signal, on() {} }), (err) => err.status === 429 && err.code === "busy" && err.message === "slow down");
});

test("one still starts when the wall won't, held by Node alone, and its row says what isn't held", { skip: walled.skip || (process.platform !== "linux" && "linux only") }, async (t) => {
  const bin = path.join(top, "bin");
  fs.mkdirSync(bin);
  const real = process.env.PATH.split(":").map((d) => path.join(d, "bwrap")).find((f) => fs.existsSync(f));
  fs.writeFileSync(path.join(bin, "bwrap"), `#!/bin/sh\ncase "$*" in *plugin-host*) echo "bwrap: no" >&2; exit 1;; esac\nexec ${real} "$@"\n`, { mode: 0o755 });
  const was = process.env.PATH;
  process.env.PATH = `${bin}:${was}`;
  await wall.ready(true);
  t.after(async () => {
    process.env.PATH = was;
    await wall.ready(true);
  });
  const p = await add("bare", []);
  assert.equal(row("bare").error, "");
  assert.ok(row("bare").access.some((a) => a.id === "network" && a.free));
  assert.match(await ask("bare", "read", { path: secret }), /^ERR/);
  assert.match(await ask("bare", "run", { command: "echo x" }), /^ERR/);
  assert.ok(p);
});

test("one can't break its own folder to get out from behind the wall", walled, async () => {
  await add("sly", []);
  const [, data] = await ask("sly", "dirs");
  assert.equal(await ask("sly", "write", { path: path.join(data, ".git"), text: "gitdir: /nowhere\n" }), "written");
  fs.chmodSync(data, 0o500);
  await plugins.toggle("sly", false);
  await plugins.toggle("sly", true);
  fs.chmodSync(data, 0o700);
  assert.equal(row("sly").access.some((a) => a.free), false);
});

test("a socket in someone else's private folder doesn't stop the wall", { skip: walled.skip || ((process.platform !== "linux" || process.getuid() !== 0) && "needs root on linux") }, async (t) => {
  const dir = fs.mkdtempSync("/var/tmp/mun-other-");
  const s = net.createServer().listen(path.join(dir, "db.sock"));
  await new Promise((r) => s.once("listening", r));
  t.after(() => (s.close(), fs.rmSync(dir, { recursive: true, force: true })));
  fs.chmodSync(dir, 0o700);
  fs.chownSync(dir, 54321, 54321);
  for (const access of [[], ["files"]]) {
    await add(`beside${access.length}`, access);
    assert.deepEqual([row(`beside${access.length}`).error, row(`beside${access.length}`).access.some((a) => a.free)], ["", false]);
  }
});
