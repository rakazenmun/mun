import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-early-")));
const home = path.join(top, ".mun");
const mock = await mockServer();
Object.assign(process.env, { MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: mock.url, MUN_TEST_EARLY: "4000", MUN_TEST_HOLD: "1000" });
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check) {
  const end = Date.now() + 30000;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-early-112233" });
const state = () => api("GET", "/api/state");
const over = (id) => until(async () => (await state()).goals.find((g) => g.agentId === id && ["pass", "stop"].includes(g.state)));
const events = async (id) => (await api("GET", `/api/agents/${id}`)).events;
const sent = (name) => mock.seen.filter((s) => s.body?.stream && JSON.stringify(s.body.system).includes(`You are ${name},`)).map((s) => JSON.stringify(s.body.messages));
const write = (file, content) => [{ tool: "write_file", input: { path: file, content } }];
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];
const look = [{ tool: "run_command", input: { command: `node -e "setTimeout(() => {}, 2500)"`, reason: "wait" } }];

async function agent(name, items, more = {}) {
  const folder = path.join(top, name);
  fs.mkdirSync(folder);
  for (const [f, text] of Object.entries(items)) fs.writeFileSync(path.join(folder, f), text);
  return api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", folder, full: true, ...more });
}

const check = "const got = require('fs').existsSync('a.txt') && require('fs').readFileSync('a.txt', 'utf8');\nif (got === '42') process.exit(0);\nconsole.error(new Error('wanted 42').stack);\nprocess.exit(1);\n";
const go = (a, command = "node check.js") => api("POST", `/api/agents/${a.id}/goal`, { text: "Fix it", command });

test.after(() => {
  server.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true });
});

test("the agent sees how the test fails while it starts", async () => {
  const a = await agent("Ada", { "check.js": check });
  mock.queue.by.Ada = [look, write("a.txt", "41"), say("ok"), write("a.txt", "42"), say("ok")];
  await go(a);
  assert.equal((await over(a.id)).try, 2);
  const calls = sent("Ada");
  assert.match(calls[0], /`node check\.js` failed with exit code 1 on the folder as it was before you started\. [\s\S]*> Error: wanted 42/);
  assert.match(calls[0], /The lines it points at:[^>]*> check\.js[^>]*> 1: const got/);
  assert.match(calls[3], /That was try 1 of 5\. It's the same failure as before/);
  assert.deepEqual((await events(a.id)).filter((e) => e.name === "test").map((e) => [e.mid ? "change" : e.early ? "start" : e.try, e.status]), [["start", "failed"], ["change", "failed"], [1, "failed"], ["change", "done"], [2, "done"]]);
  assert.match(calls[2], /with this change and it still fails the same way/);
  assert.match(calls[4], /with this change and it passes\. If nothing else is left/);
  assert.ok(!("first" in (await over(a.id))));
  assert.deepEqual(fs.readdirSync(path.join(home, "tests")), []);
});

test("a change that fails another way shows how, without the test it saw before", async () => {
  const a = await agent("Tim", { "a.js": "exports.n = () => 1;\n", "a.test.js": 'const test = (name, run) => run();\nconst assert = require("node:assert");\nconst { n } = require("./a.js");\n\ntest("n", () => {\n  assert.equal(n(), 3);\n});\n' });
  mock.queue.by.Tim = [write("a.js", "exports.n = () => 2;\n"), write("a.js", "exports.n = () => 3;\n"), say("ok")];
  await go(a, "node a.test.js");
  await over(a.id);
  const calls = sent("Tim");
  assert.match(calls[0], /5: test\(.*Where the test's calls are made:.*a\.js:1: exports\.n = \(\) => 1;.*mun runs it again by itself/);
  assert.equal(calls[1].split("5: test(").length, 2);
  assert.match(calls[1], /with this change and it failed with exit code 1.*2 == 3/);
  assert.match(calls[2], /and it passes/);
});

test("a change that breaks another test is told which ones it fixed and which it broke", async () => {
  const items = { "a.js": "exports.n = 1;\nexports.m = 1;\n", "check.js": 'const a = require("./a.js");\nlet bad = 0;\nconst say = (n, name, ok) => (console.log(`${ok ? "" : "not "}ok ${n} - ${name}`), (bad += !ok));\nsay(1, "one", a.n === 2);\nsay(2, "two", a.m === 1);\nsay(3, "three", a.n === 2 && a.m === 3);\nprocess.exit(bad ? 1 : 0);\n' };
  const a = await agent("Vic", items);
  mock.queue.by.Vic = [write("a.js", "exports.n = 2;\nexports.m = 2;\n"), say("ok")];
  await api("POST", `/api/agents/${a.id}/goal`, { text: "Fix it", command: "node check.js", tries: 1 });
  await over(a.id);
  assert.match(sent("Vic")[1], /failed with exit code 1\. Fixed: \\"one\\"\. Still failing: \\"three\\"\. Your change broke: \\"two\\"\./);
});

test("a test that passed from the start says nothing after a change", async () => {
  const a = await agent("Uma", { "check.js": "" });
  mock.queue.by.Uma = [write("a.txt", "1"), say("ok")];
  await go(a);
  await over(a.id);
  assert.doesNotMatch(sent("Uma")[1], /with this change/);
});

test("a slow test doesn't hold the agent up", async () => {
  const a = await agent("Sol", { "check.js": `setTimeout(() => process.exit(1), 1500);` });
  mock.queue.by.Sol = [look, say("ok"), say("ok"), say("ok")];
  await go(a);
  await over(a.id);
  assert.doesNotMatch(sent("Sol")[0], /failed with/);
  assert.match(sent("Sol")[1], /failed with exit code 1 on the folder/);
});

test("a test that already passes says so", async () => {
  const a = await agent("Bo", { "check.js": check, "a.txt": "42" });
  mock.queue.by.Bo = [look, say("ok")];
  await go(a);
  await over(a.id);
  assert.match(sent("Bo")[0], /`node check\.js` passes on the folder as it was before you started/);
});

test("the lines it points at never show a key you saved in mun", async () => {
  const a = await agent("Kay", { "check.js": check.replace("console", `const key = "sk-ant-test-early-112233";\nconsole`) });
  mock.queue.by.Kay = [look, say("ok"), say("ok"), say("ok")];
  await api("POST", `/api/agents/${a.id}/goal`, { text: "Fix it", command: "node check.js", tries: 1 });
  await over(a.id);
  const all = sent("Kay").join("");
  assert.match(all, /const key = .{0,8}\[key hidden\]/);
  assert.doesNotMatch(all, /test-early-112233/);
});

test("it never runs a command you didn't allow", async () => {
  const a = await agent("Dee", { "check.js": `require('fs').writeFileSync(${JSON.stringify(path.join(top, "ran"))}, 'x');\n${check}` }, { full: false });
  mock.queue.by.Dee = [[{ tool: "list_files", input: {} }], say("ok")];
  await go(a);
  const ask = await until(async () => (await state()).requests[0]);
  assert.equal(fs.existsSync(path.join(top, "ran")), false);
  await api("POST", `/api/requests/${ask.id}`, { choice: "deny" });
  await over(a.id);
});
