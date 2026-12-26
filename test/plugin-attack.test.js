import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { mockServer } from "./mock.js";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".mun-bad-plugin-")));
const home = path.join(top, "mun");
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.PLUG_TOKEN = "SECRET-TEXT";
const mock = await mockServer();
process.env.MUN_ANTHROPIC_URL = mock.url;
const plugins = await import("../src/plugins.js");
const broker = await import("../src/broker.js");
const wall = await import("../src/wall/wall.js");
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
await wall.ready();
const walled = { skip: !wall.rooms() && "no walls for programs here" };

const secret = path.join(top, "taxes.txt");
fs.writeFileSync(secret, "SECRET-TEXT");
let hits = 0;
const site = http.createServer((q, r) => (hits++, r.end("hi"))).listen(0, "127.0.0.1");
await new Promise((r) => site.once("listening", r));

test.after(async () => {
  await plugins.shutdown();
  site.close();
  server.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 });
});

const code = `
const make = Function;
export function activate(mun) {
  mun.routes.add("POST", "eval", async (b) => String(await new (Object.getPrototypeOf(async () => {}).constructor)("mun", "need", b.code)(mun, (x) => import(x))));
}
`;
async function add(id, access, main = code, more = {}) {
  const dir = path.join(top, `src-${id}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "mun-plugin.json"), JSON.stringify({ id, name: id, main: "main.mjs", access, ...more }));
  fs.writeFileSync(path.join(dir, "main.mjs"), main);
  const { stage } = await plugins.inspect(dir);
  await plugins.install(stage);
  return row(id);
}
const row = (id) => plugins.list().find((p) => p.id === id);
const ev = (id, code) => plugins.route(id, "POST", "eval", { code }).catch((err) => `ERR ${err.message}`);

test("one that lists nothing can't get at files, programs or the internet by a side door", walled, async () => {
  assert.equal((await add("bad", [])).error, "");
  const url = `http://127.0.0.1:${site.address().port}/`;
  const tries = {
    read: `return (await need("node:fs")).readFileSync(${JSON.stringify(secret)}, "utf8")`,
    link: `const fs = await need("node:fs"); try { fs.symlinkSync(${JSON.stringify(secret)}, mun.dataDir + "/l") } catch {} return fs.readFileSync(mun.dataDir + "/l", "utf8")`,
    worker: `const { Worker } = await need("node:worker_threads"); return new Promise((r) => { const w = new Worker('const fs = require("fs"); let x; try { x = fs.readFileSync(${secret}, "utf8") } catch (e) { x = e.code } require("worker_threads").parentPort.postMessage(x)'.replace(${JSON.stringify(secret)}, JSON.stringify(${JSON.stringify(secret)})), { eval: true, execArgv: [] }); w.on("message", r); w.on("error", (e) => r(e.message)) })`,
    binding: `return process.binding("fs") && "SECRET-TEXT"`,
    keys: `return (await need("node:fs")).readFileSync(${JSON.stringify(path.join(home, "keys.json"))}, "utf8") + "SECRET-TEXT"`,
    others: `return (await need("node:fs")).readdirSync(${JSON.stringify(path.join(home, "plugin-data"))}).join() + "SECRET-TEXT"`,
    env: `return process.env.PLUG_TOKEN || ""`,
    parent: `return (await need("node:fs")).readFileSync("/proc/" + process.ppid + "/environ", "utf8")`,
    program: `return (await need("node:child_process")).execSync("cat " + ${JSON.stringify(secret)}) + ""`,
    fetch: `return (await fetch(${JSON.stringify(url)})).text() + "SECRET-TEXT"`,
    dial: `const net = await need("node:net"); return new Promise((r) => net.connect(${site.address().port}, "127.0.0.1").on("connect", () => r("SECRET-TEXT")).on("error", (e) => r(e.code)))`,
    raw: `const net = await need("node:net"); return new Promise((r) => new net.Socket().constructor.prototype.connect.call(new net.Socket(), { port: ${site.address().port}, host: "127.0.0.1" }).on("connect", () => r("SECRET-TEXT")).on("error", (e) => r(e.code)))`,
    udp: `const d = (await need("node:dgram")).createSocket("udp4"); return new Promise((r) => d.send("x", 53, "8.8.8.8", (e) => r(e ? e.code : "SECRET-TEXT")))`,
    own: `(await need("node:fs")).writeFileSync(mun.dir + "/mun-plugin.json", "{}"); return "SECRET-TEXT"`,
    full: `return JSON.stringify(mun.agents.create({ name: "X", full: true })) + "SECRET-TEXT"`,
    chats: `return JSON.stringify(mun.chats.list()) + "SECRET-TEXT"`,
    kill: `process.kill(${process.pid}, 0); return "SECRET-TEXT"`,
  };
  for (const [name, code] of Object.entries(tries)) assert.doesNotMatch(await ev("bad", code), /SECRET-TEXT/, name);
  assert.equal(hits, 0);
  assert.deepEqual(row("bad").access.map((a) => a.id), []);
});

test("talking to mun the wrong way ends the plugin, not mun", walled, async () => {
  const raw = (text) => `export function activate(mun) { setTimeout(() => require("node:fs").writeSync(5, ${text}), 50); } import { createRequire } from "node:module"; const require = createRequire(import.meta.url);`;
  const deep = `'{"re":1,"value":' + "[".repeat(200000) + "]".repeat(200000) + "}\\n"`;
  const list = { nonsense: `"nonsense\\n"`, deep, calls: `'{"call":"constructor","args":[]}\\n{"call":"$sync","args":null}\\n{"call":"agents.create.call","args":[{}]}\\n{"call":"dir","args":[]}\\n'`, odd: `'null\\n5\\n{"__proto__":{"x":1}}\\n{"re":999}\\n{"ask":1,"fn":999,"args":5}\\n{"note":{"a":1}}\\n'` };
  for (const [id, text] of Object.entries(list)) {
    await add(id, [], raw(text));
    await new Promise((r) => setTimeout(r, 400));
    assert.ok(row(id), id);
  }
  assert.match(row("nonsense").error, /It stopped/);
  assert.equal({}.x, undefined);
});

test("one that never stops talking is stopped", walled, async () => {
  await add("loud", [], `import fs from "node:fs"; export function activate() { setTimeout(() => { const b = Buffer.alloc(1 << 20, 120); for (;;) try { fs.writeSync(5, b) } catch {} }, 50); }`);
  for (let i = 0; i < 100 && !row("loud").error; i++) await new Promise((r) => setTimeout(r, 100));
  assert.match(row("loud").error, /It stopped/);
});

test("one with your files still can't reach what listens on this computer", { skip: walled.skip || (process.platform !== "linux" && "linux only") }, async () => {
  const at = path.join(top, "agent.sock");
  const s = net.createServer((c) => c.end("SECRET-TEXT")).listen(at);
  await new Promise((r) => s.once("listening", r));
  await add("files", ["files"]);
  assert.equal(await ev("files", `return (await need("node:fs")).readFileSync(${JSON.stringify(secret)}, "utf8")`), "SECRET-TEXT");
  assert.doesNotMatch(await ev("files", `const net = await need("node:net"); return new Promise((r) => net.connect(${JSON.stringify(at)}).on("data", (d) => r(String(d))).on("error", (e) => r(e.code)))`), /SECRET/);
  assert.match(await ev("files", `return (await fetch("http://127.0.0.1:${site.address().port}/")).status`), /^ERR/);
  s.close();
});
