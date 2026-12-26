import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "./mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-race-test-")));
const home = path.join(top, ".mun");
const mock = await mockServer();
process.env.MUN_WALLS = "off";
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
process.env.MUN_TEST_LIMIT = "6000";
const { start } = await import("../src/server.js");
const store = await import("../src/store.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 40000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

const state = () => api("GET", "/api/state");
const find = async (id) => (await state()).races.find((r) => r.id === id);
const when = (id, want) => until(async () => {
  const r = await find(id);
  return r.lanes.every((l, i) => !want[i] || want[i].includes(l.test?.state)) && r;
});
const asks = (n) => until(async () => {
  const { requests } = await state();
  return requests.length === n && requests;
});
const answer = (list, name, choice) => api("POST", `/api/requests/${list.find((q) => q.agent === name).id}`, { choice });
const write = (file, content) => [{ tool: "write_file", input: { path: file, content } }];
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];
const race = (folder, test) => api("POST", "/api/races", { job: "x", ids: [ada.id, bo.id], folder, test });
const keep = async (id) => {
  await until(async () => (await find(id)).lanes[0].count === 1);
  return api("POST", `/api/races/${id}/0/keep`);
};
const drop = (id) => api("POST", `/api/races/${id}/drop`);
const full = (on) => Promise.all([ada, bo].map((a) => api("PATCH", `/api/agents/${a.id}`, { full: on })));
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

function folder(name, items) {
  const dir = path.join(top, name);
  fs.mkdirSync(dir);
  for (const [f, text] of Object.entries(items)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  return dir;
}

const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-race-test-112233" });
const add = (name) => api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test" });
const ada = await add("Ada");
const bo = await add("Bo");
const good = "console.log('all good', process.cwd());\n";
const bad = "console.error('1 test failed');\nprocess.exit(3);\n";

test.after(() => {
  server.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true });
});

test("npm test runs in each copy and shows which one passes", async () => {
  await full(true);
  const dir = folder("npm", { "package.json": JSON.stringify({ name: "x", version: "1.0.0", scripts: { test: "node check.js" } }), "check.js": bad });
  mock.queue.by.Ada = [write("check.js", good), say("ok")];
  mock.queue.by.Bo = [say("ok")];
  const made = await race(dir, " npm test ");
  assert.equal(made.test, "npm test");
  const r = await when(made.id, [["pass"], ["fail"]]);
  assert.deepEqual(r.lanes.map((l) => l.test.how), ["exit code 0", "exit code 3"].map((h, i) => (i && process.platform === "win32" ? r.lanes[1].test.how : h)));
  assert.match((await api("GET", `/api/races/${r.id}/0/test`)).text, /all good/);
  assert.match((await api("GET", `/api/races/${r.id}/1/test`)).text, /1 test failed/);
  assert.equal((await state()).requests.length, 0);
  const kept = await keep(r.id);
  assert.deepEqual(kept.lanes.map((l) => l.test.state), ["pass", "fail"]);
  assert.equal(fs.readFileSync(path.join(dir, "check.js"), "utf8"), good);
  await full(false);
});

test("without full access the test waits for your OK and shares the agent's own rules", async () => {
  const dir = folder("ask", { "check.js": `require("fs").writeFileSync(${JSON.stringify(path.join(top, "ran-"))} + Date.now() + Math.random(), "")\n` });
  const ran = () => fs.readdirSync(top).filter((f) => f.startsWith("ran-")).length;
  mock.queue.by.Ada = [say("ok")];
  mock.queue.by.Bo = [say("ok")];
  const made = await race(dir, "node check.js");
  const list = await asks(2);
  assert.ok(list.every((q) => q.test === true && q.kind === "command" && q.target === "node check.js" && q.race === made.id));
  assert.deepEqual((await find(made.id)).lanes.map((l) => l.test.state), ["ask", "ask"]);
  assert.equal(ran(), 0);
  await answer(list, "Bo", "deny");
  await when(made.id, [["ask"], ["denied"]]);
  assert.equal(ran(), 0);
  await answer(list, "Ada", "always");
  await when(made.id, [["pass"], ["denied"]]);
  assert.equal(ran(), 1);
  assert.equal(store.rulesFor(ada.id).at(-1).target, "node check.js");

  await api("POST", `/api/races/${made.id}/0/test`);
  await until(() => ran() === 2);
  await api("POST", `/api/races/${made.id}/1/test`);
  const again = await asks(1);
  await answer(again, "Bo", "once");
  await when(made.id, [["pass"], ["pass"]]);
  assert.equal(ran(), 3);
  assert.equal(store.rulesFor(bo.id).length, 0);
  await drop(made.id);
});

test("the ask and the result say when a copy changed installed packages", async () => {
  await full(false);
  const dir = folder("kits", { "check.js": "require('chai').ok || process.exit(1);\n", "node_modules/chai/index.js": "exports.ok = 0;\n", "node_modules/same/index.js": "" });
  mock.queue.by.Ada = [write("node_modules/chai/index.js", "exports.ok = 1;\n"), write("node_modules/zed/index.js", ""), say("ok")];
  mock.queue.by.Bo = [say("ok")];
  const made = await race(dir, "node check.js -- kits");
  const list = await asks(2);
  assert.equal(list.find((q) => q.agent === "Ada").detail, "It changed installed packages, so install them again before you trust a pass: chai. It added packages: zed.");
  assert.equal(list.find((q) => q.agent === "Bo").detail, "");
  await answer(list, "Ada", "once");
  await answer(list, "Bo", "once");
  const r = await when(made.id, [["pass"], ["fail"]]);
  assert.deepEqual(r.lanes.map((l) => l.packs), [[{ path: "chai", how: "edit" }, { path: "zed", how: "add" }], []]);
  await drop(made.id);
});

test("what a test leaves behind never reaches the copy or your folder", async () => {
  await full(true);
  const dir = folder("mess", { "a.txt": "a\n", "check.js": "const fs = require('fs'); fs.writeFileSync('a.txt', 'broken'); fs.writeFileSync('junk.txt', 'x'); fs.unlinkSync('check.js'); fs.mkdirSync('mod/deep', { recursive: true }); fs.writeFileSync('mod/deep/f', 'x'); fs.chmodSync('mod/deep', 0o555); fs.chmodSync('mod', 0o555);\n" });
  mock.queue.by.Ada = [write("b.txt", "b\n"), say("ok")];
  mock.queue.by.Bo = [say("ok")];
  const made = await race(dir, "node check.js");
  const r = await when(made.id, [["pass"], ["pass"]]);
  assert.deepEqual(fs.readdirSync(r.lanes[0].folder).sort(), ["a.txt", "b.txt", "check.js"]);
  assert.ok(!fs.existsSync(path.join(home, "races", r.id, "test")));
  const kept = await keep(r.id);
  assert.deepEqual(kept.lanes[0].files.map((f) => f.path), ["b.txt"]);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["a.txt", "b.txt", "check.js"]);
  assert.equal(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "a\n");
  assert.ok(!fs.existsSync(path.join(home, "races", r.id)));
});

test("a test can use git", async () => {
  const dir = folder("git", { "a.txt": "a\n" });
  const git = (...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args]);
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "first");
  mock.queue.by.Ada = [write("b.txt", "b\n"), say("ok")];
  mock.queue.by.Bo = [say("ok")];
  const made = await race(dir, "git log --format=%s && git status --short");
  await when(made.id, [["pass"], ["pass"]]);
  const texts = await Promise.all([0, 1].map(async (i) => (await api("GET", `/api/races/${made.id}/${i}/test`)).text));
  assert.deepEqual(texts, ["first\n?? b.txt\n", "first\n"]);
  await drop(made.id);
});

test("a hung test ends by itself, and tests take turns", async () => {
  const log = path.join(top, "turns");
  const dir = folder("hung", { "check.js": `const fs = require("fs"); fs.appendFileSync(${JSON.stringify(log)}, "in "); if (fs.existsSync("hang")) setInterval(() => {}, 1000); else { console.log("fine"); fs.appendFileSync(${JSON.stringify(log)}, "out "); }\n` });
  mock.queue.by.Ada = [write("hang", "x"), say("ok")];
  mock.queue.by.Bo = [say("ok")];
  const made = await race(dir, "node check.js");
  const r = await when(made.id, [["late"], ["pass"]]);
  assert.equal(r.lanes[0].test.how, "stopped after 6 seconds");
  assert.match(fs.readFileSync(log, "utf8"), /^(in in out|in out in) $/);
  await drop(made.id);
});

test("Stop ends a running test and what it started, and so does dropping the race", async () => {
  const pid = path.join(top, "pid");
  const dir = folder("stop", { "check.js": `require("fs").writeFileSync(${JSON.stringify(pid)}, String(process.pid)); setInterval(() => {}, 1000);\n` });
  for (const how of ["one", "all", "drop"]) {
    fs.rmSync(pid, { force: true });
    mock.queue.by.Ada = [say("ok")];
    mock.queue.by.Bo = [say("ok")];
    const made = await race(dir, "node check.js");
    const r = await until(async () => fs.existsSync(pid) && fs.readFileSync(pid, "utf8") && (await when(made.id, [["running", "line"], ["running", "line"]])));
    const i = r.lanes.findIndex((l) => l.test.state === "running");
    const was = Number(fs.readFileSync(pid, "utf8"));
    assert.ok(alive(was));
    if (how === "one") {
      const out = await api("DELETE", `/api/races/${r.id}/${i}/test`);
      assert.equal(out.lanes[i].test.state, "stopped");
      await when(r.id, i ? [["running"], ["stopped"]] : [["stopped"], ["running"]]);
    }
    if (how === "all") {
      const out = await api("POST", `/api/races/${r.id}/stop`);
      assert.deepEqual(out.lanes.map((l) => l.test.state), ["stopped", "stopped"]);
    }
    if (how !== "drop") await until(() => !alive(was));
    await drop(r.id);
    await until(() => !alive(was));
    assert.ok(!fs.existsSync(path.join(home, "races", r.id)));
  }
});

test("a server a test leaves running ends with it", { skip: process.platform === "win32" }, async () => {
  const pid = path.join(top, "left.pid");
  const dir = folder("left", { "a.txt": "a\n" });
  mock.queue.by.Ada = [say("ok")];
  mock.queue.by.Bo = [say("ok")];
  const made = await race(dir, `sleep 600 & echo $! > ${pid}`);
  const r = await when(made.id, [["pass"], ["pass"]]);
  await until(() => !alive(Number(fs.readFileSync(pid, "utf8"))));
  assert.ok(!(await api("GET", `/api/races/${r.id}/1/test`)).text.includes("still running"));
  await drop(made.id);
});

test("no test runs when an agent stops or errors, until you ask for it", async () => {
  const dir = folder("error", { "check.js": good });
  mock.queue.by.Ada = [say("ok")];
  mock.queue.by.Bo = [{ fail: "bad request" }];
  const made = await race(dir, "node check.js");
  const r = await until(async () => {
    const x = await find(made.id);
    return x.lanes[0].test?.state === "pass" && x.lanes[1].state === "error" && x;
  });
  assert.equal(r.lanes[1].test, undefined);
  await api("POST", `/api/races/${made.id}/1/test`);
  await when(made.id, [["pass"], ["pass"]]);
  mock.queue.by.Bo = [say("ok")];
  await api("POST", `/api/races/${made.id}/1/retry`);
  await until(async () => (await find(made.id)).lanes[1].state === "done");
  await when(made.id, [["pass"], ["pass"]]);
  await drop(made.id);
});

test("a race without a test command runs nothing", async () => {
  mock.queue.by.Ada = [say("ok")];
  mock.queue.by.Bo = [say("ok")];
  const made = await race(folder("plain", { "a.txt": "a\n" }), "  ");
  const r = await until(async () => {
    const x = await find(made.id);
    return x.status === "open" && x.lanes.every((l) => l.state === "done") && x;
  });
  assert.ok(r.lanes.every((l) => !l.test));
  assert.match((await api("POST", `/api/races/${made.id}/0/test`)).error, /gone/);
  await drop(made.id);
});
