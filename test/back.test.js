import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, fork } from "node:child_process";
import { mockServer } from "./mock.js";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-back-")));
const mock = await mockServer();
process.env.MUN_HOME = path.join(home, ".mun");
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
const undo = await import("../src/undo.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
}

const key = await api("POST", "/api/keys", { provider: "anthropic", label: "k", secret: "sk-ant-test-123456" });
const js = (code) => `node -e "const fs=require('fs');${code}"`;
const run = (command) => [{ tool: "run_command", input: { command, reason: "x" } }];
const write = (file, content) => [{ tool: "write_file", input: { path: file, content } }];
const say = (text) => [{ text }];
let n = 0;

async function make(name, more = {}) {
  const folder = more.folder || path.join(home, `f${++n}`);
  fs.mkdirSync(folder, { recursive: true });
  const a = await api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", full: true, folder, ...more });
  const at = (p) => path.join(folder, p);
  const r = agents.get(a.id);
  const calm = () => until(() => r.status === "idle" && !r.running && !r.inbox.length);
  return {
    id: a.id, r, folder, at, calm,
    read: (p) => fs.readFileSync(at(p), "utf8"),
    put: (p, text) => (fs.mkdirSync(path.dirname(at(p)), { recursive: true }), fs.writeFileSync(at(p), text)),
    ls: () => fs.readdirSync(folder, { recursive: true }).filter((f) => !f.startsWith(".git")).sort(),
    ask: async (text, ...script) => {
      mock.queue.by[name] = [...script, say(`Done with ${text}.`)];
      await api("POST", "/api/chat", { project: more.project, to: name, text });
      await until(() => r.events.some((e) => e.type === "msg" && e.text === `Done with ${text}.`));
      await calm();
      return r.events.findLast((e) => e.type === "msg" && e.dir === "in" && e.text === text).n;
    },
    look: (q) => api("POST", `/api/agents/${a.id}/back/look`, q),
    lines: (q) => api("POST", `/api/agents/${a.id}/back/lines`, q),
    go: async (q) => {
      const p = await api("POST", `/api/agents/${a.id}/back/look`, q);
      if (p.error) return p;
      const on = (x) => (q.also || []).includes(x.show) || (x.on && !(q.but || []).includes(x.show));
      return api("POST", `/api/agents/${a.id}/back`, { ...q, take: p.files.filter(on).map((x) => x.key), leave: p.files.filter((x) => !on(x)).map((x) => x.key) });
    },
    texts: () => r.events.filter((e) => e.type === "msg").map((e) => e.text),
    note: () => r.events.findLast((e) => e.back),
  };
}

test.after(() => {
  server.close();
  mock.server.close();
});

test("one press takes the chat and what commands and edits changed back, and it can be undone and done again", async () => {
  const a = await make("Ada");
  a.put("keep.txt", "keep");
  a.put("src/old.js", "old");
  await a.ask("first", write("a.txt", "one"));
  const two = await a.ask("second", write("a.txt", "two"), run(js("fs.writeFileSync('made.txt','made');fs.rmSync('src',{recursive:true});fs.appendFileSync('a.txt','!')")));
  const chat = JSON.stringify(a.r.history);
  assert.deepEqual(a.ls(), ["a.txt", "keep.txt", "made.txt"]);
  const p = await a.look({ n: two });
  assert.deepEqual(p.files.map((f) => [f.show, f.how, f.on]).sort(), [["a.txt", "edit", true], ["made.txt", "gone", true], [path.join("src", "old.js"), "add", true]]);
  const out = await a.go({ n: two });
  assert.deepEqual([out.done, out.files, out.kept, out.text], [true, 3, 0, "second"]);
  assert.deepEqual(a.ls(), ["a.txt", "keep.txt", "src", path.join("src", "old.js")]);
  assert.equal(a.read("a.txt"), "one");
  assert.deepEqual(a.texts(), ["first", "Done with first."]);
  assert.doesNotMatch(JSON.stringify(a.r.history), /second/);
  const back = a.note().back;
  assert.equal((await a.go({ undo: back })).done, true);
  assert.deepEqual(a.ls(), ["a.txt", "keep.txt", "made.txt"]);
  assert.equal(a.read("a.txt"), "two!");
  assert.equal(JSON.stringify(a.r.history), chat);
  assert.deepEqual(a.texts(), ["first", "Done with first.", "second", "Done with second."]);
  assert.match((await a.go({ undo: back })).error, /already undone/);
  assert.equal((await a.go({ undo: a.note().back })).done, true);
  assert.equal(a.read("a.txt"), "one");
  assert.deepEqual(a.texts(), ["first", "Done with first."]);
  await a.ask("third", write("b.txt", "three"));
  assert.match(JSON.stringify(mock.seen.at(-1).body.messages), /first[\s\S]*third/);
  assert.doesNotMatch(JSON.stringify(mock.seen.at(-1).body.messages), /second/);
});

test("going back twice, past an earlier going back, still lands right", async () => {
  const a = await make("Twice");
  const one = await a.ask("one", write("a.txt", "1"));
  const two = await a.ask("two", write("a.txt", "2"));
  await a.go({ n: two });
  assert.equal(a.read("a.txt"), "1");
  await a.ask("other", write("a.txt", "3"), write("c.txt", "c"));
  await a.go({ n: one });
  assert.deepEqual(a.ls(), []);
  await a.go({ undo: a.note().back });
  assert.equal(a.read("a.txt"), "3");
  assert.deepEqual(a.texts(), ["one", "Done with one.", "other", "Done with other."]);
});

test("what you changed after the agent stays unless you tick it, and it's shown first", async () => {
  const a = await make("Mine");
  a.put("mine.txt", "0");
  await a.ask("start");
  const n = await a.ask("work", write("mix.txt", "agent"), write("own.txt", "agent"), write("dead.txt", "agent"), run(js("fs.writeFileSync('mine.txt','agent')")));
  a.put("mix.txt", "agent and me");
  a.put("new.txt", "all me");
  fs.rmSync(a.at("dead.txt"));
  const p = await a.look({ n });
  assert.deepEqual(p.files.map((f) => [f.show, f.on]), [["mix.txt", false], ["own.txt", true], ["mine.txt", true]]);
  assert.match(p.files[0].why, /It changed after Mine's last change, by you or another program\./);
  assert.equal(p.files[2].by, js("fs.writeFileSync('mine.txt','agent')"));
  const { lines } = await a.lines({ n, key: p.files[0].key });
  assert.deepEqual(lines.filter((l) => l.t !== "gap").map((l) => l.t + l.text), ["-agent and me"]);
  const first = await a.go({ n });
  assert.deepEqual([first.files, first.kept], [2, 1]);
  assert.deepEqual(a.ls(), ["mine.txt", "mix.txt", "new.txt"]);
  assert.equal(a.read("mix.txt"), "agent and me");
  assert.match(a.note().text, /1 file stayed as it was/);
  await a.go({ undo: a.note().back });
  await a.go({ n, also: ["mix.txt"] });
  assert.deepEqual(a.ls(), ["mine.txt", "new.txt"]);
  await a.go({ undo: a.note().back });
  assert.equal(a.read("mix.txt"), "agent and me");
});

test("a change of yours in between the agent's own is found", async () => {
  const a = await make("Between");
  await a.ask("start", write("a.txt", "1\n"));
  const n = await a.ask("more", write("a.txt", "1\n2\n"));
  a.put("a.txt", "1\n2\nmine\n");
  await a.ask("again", run(js("fs.appendFileSync('a.txt','3')")));
  const [f] = (await a.look({ n })).files;
  assert.equal(f.on, false);
  assert.match(f.why, /in between/);
});

test("what a left-running program changes between commands stays unless you tick it", async () => {
  const a = await make("Server");
  const file = path.join(home, "left.mjs");
  fs.writeFileSync(file, `import fs from "node:fs";process.on("message",(m)=>{for(const [f,t] of m)t===null?fs.rmSync(f):fs.writeFileSync(f,t);process.send("ok")})`);
  const left = fork(file);
  const does = (files) => new Promise((done) => {
    left.once("message", done);
    left.send(Object.entries(files).map(([f, t]) => [a.at(f), t]));
  });
  try {
    for (const f of ["log.txt", "old.txt", "never.txt"]) a.put(f, "0");
    await a.ask("start");
    const n = await a.ask("build", write("built.js", "agent"), write("mid.js", "agent"), write("gone.js", "agent"), write("plain.js", "agent"), run(js("fs.mkdirSync('out');fs.writeFileSync('out/a.js','agent');fs.rmSync('old.txt')")));
    await does({ "built.js": "server", "mid.js": "server", "gone.js": null, "old.txt": "server", "never.txt": "server", "log.txt": "server", "out/b.js": "server" });
    await a.ask("more", run(js("for(const f of ['mid.js','log.txt'])fs.appendFileSync(f,' agent')")));
    const p = await a.look({ n });
    assert.deepEqual(p.files.filter((f) => !f.on).map((f) => f.show).sort(), ["built.js", "mid.js", "old.txt"]);
    assert.deepEqual(p.files.filter((f) => f.on).map((f) => f.show).sort(), ["log.txt", path.join("out", "a.js"), "plain.js"].sort());
    for (const f of p.files.filter((f) => !f.on)) assert.match(f.why, /by you or another program/);
    assert.deepEqual(p.dirs, [{ show: "out", has: "b.js" }]);
    const was = Object.fromEntries(["built.js", "mid.js", "old.txt", "never.txt"].map((f) => [f, a.read(f)]));
    await a.go({ n });
    for (const [f, text] of Object.entries(was)) assert.equal(a.read(f), text, f);
    assert.equal(a.read("log.txt"), "server");
    assert.deepEqual(a.ls(), ["built.js", "log.txt", "mid.js", "never.txt", "old.txt", "out", path.join("out", "b.js")]);
    await a.go({ undo: a.note().back });
    assert.equal(a.read("log.txt"), "server agent");
    await a.go({ n, also: ["built.js", "mid.js", "old.txt"] });
    assert.deepEqual(a.ls(), ["log.txt", "never.txt", "old.txt", "out", path.join("out", "b.js")]);
    assert.equal(a.read("old.txt"), "0");
    assert.equal(a.read("never.txt"), "server");
  } finally {
    left.kill();
  }
});

test("a copy that's damaged is named before you press, and its file stays", async () => {
  const a = await make("Damaged");
  for (const f of ["a.txt", "b.txt"]) a.put(f, `old ${f}`);
  await a.ask("start");
  const n = await a.ask("work", run(js("for(const f of ['a.txt','b.txt'])fs.writeFileSync(f,'new')")));
  const f = undo.list(a.id).at(-1).files.find((f) => f.show === "a.txt");
  fs.writeFileSync(path.join(process.env.MUN_HOME, "agents", a.id, "undo", "blobs", f.before), "");
  undo.held(a.id, f.before, f.path);
  const p = await a.look({ n });
  assert.deepEqual(p.stuck, [{ show: "a.txt", why: "mun's copy of how it was is damaged." }]);
  assert.deepEqual(p.files.map((x) => x.show), ["b.txt"]);
  const out = await a.go({ n });
  assert.deepEqual([out.files, out.kept], [1, 1]);
  assert.deepEqual([a.read("a.txt"), a.read("b.txt")], ["new", "old b.txt"]);
});

test("a file you change while the sheet is open isn't touched before you see it again", async () => {
  const a = await make("Late");
  await a.ask("start");
  const n = await a.ask("work", write("a.txt", "agent"));
  const p = await a.look({ n });
  a.put("a.txt", "mine now");
  const out = await api("POST", `/api/agents/${a.id}/back`, { n, take: p.files.map((f) => f.key), leave: [] });
  assert.equal(out.done, undefined);
  assert.equal(out.again.moved, true);
  assert.equal(out.again.files[0].on, false);
  assert.equal(a.read("a.txt"), "mine now");
  assert.equal(a.texts().length, 4);
});

test("after a kept file the agent is told to read it again", async () => {
  const a = await make("Told");
  await a.ask("start", write("a.txt", "1"));
  const n = await a.ask("work", write("a.txt", "2"));
  a.put("a.txt", "mine");
  await a.go({ n });
  await a.ask("next");
  assert.match(JSON.stringify(mock.seen.at(-1).body.messages), /These files are newer than what you saw here, so read them again before you use them: a\.txt/);
});

test("a message from before a summary still works, and undoing it brings the summary back", async () => {
  const a = await make("Long");
  await a.ask("one", write("a.txt", "1"));
  const two = await a.ask("two", write("a.txt", "2"));
  await a.ask("three", write("a.txt", "3"));
  const api2 = { ask: async () => ({ text: "They counted.", usage: { input: 1, output: 1 } }), addUser: (h, text) => h.push({ role: "user", content: [{ type: "text", text }] }) };
  assert.equal(await agents.compact(a.r, api2, { id: "k", provider: "anthropic" }, 200, 100), true);
  assert.match(JSON.stringify(a.r.history[0]), /They counted/);
  await a.ask("four", write("a.txt", "4"));
  await a.go({ n: two });
  assert.equal(a.read("a.txt"), "1");
  assert.doesNotMatch(JSON.stringify(a.r.history), /They counted|two/);
  assert.match(JSON.stringify(a.r.history), /user to you: one/);
  await a.ask("five");
  await a.go({ undo: a.r.events.find((e) => e.back).back });
  assert.match(JSON.stringify(a.r.history[0]), /They counted/);
  assert.equal(a.read("a.txt"), "4");
});

test("a working agent stops first", async () => {
  const a = await make("Busy");
  await a.ask("start");
  mock.queue.by.Busy = [write("a.txt", "1"), run(js("fs.writeFileSync('b.txt','b');setTimeout(()=>{},20000)")), say("never")];
  await api("POST", "/api/chat", { to: "Busy", text: "go on" });
  await until(() => fs.existsSync(a.at("b.txt")));
  const n = a.r.events.findLast((e) => e.type === "msg").n;
  assert.equal((await a.look({ n })).running, true);
  assert.equal((await a.go({ n })).done, true);
  assert.deepEqual(a.ls(), []);
  assert.equal(a.r.status, "idle");
  assert.deepEqual(a.texts(), ["start", "Done with start."]);
});

test("a reply takes you back to right before the next message, and the newest one has nothing after it", async () => {
  const a = await make("Reply");
  await a.ask("one", write("a.txt", "1"));
  await a.ask("two", write("a.txt", "2"));
  const out = (text) => a.r.events.find((e) => e.text === text).n;
  assert.match((await a.look({ n: out("Done with two.") })).error, /Nothing came after/);
  const did = await a.go({ n: out("Done with one.") });
  assert.equal(did.text, "");
  assert.equal(a.read("a.txt"), "1");
  assert.deepEqual(a.texts(), ["one", "Done with one."]);
});

test("in a git repo and on an agent's own branch no commit is lost", async () => {
  const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" }).trim();
  const repo = path.join(home, "repo");
  fs.mkdirSync(repo);
  git(home, "init", "-q", "-b", "main", repo);
  fs.writeFileSync(path.join(repo, "a.txt"), "0");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "first");
  const plain = await make("Plain", { folder: repo });
  await plain.ask("start");
  const n = await plain.ask("work", write("a.txt", "1"), run("git add -A && git -c user.name=x -c user.email=x@x commit -qm work"));
  const head = git(repo, "rev-parse", "HEAD");
  const p = await plain.look({ n });
  assert.match(JSON.stringify(p.stays), /Commits and branches/);
  await plain.go({ n });
  assert.equal(git(repo, "rev-parse", "HEAD"), head);
  assert.equal(plain.read("a.txt"), "0");
  assert.match(git(repo, "status", "--porcelain"), /M a\.txt/);
  git(repo, "checkout", "-q", "--", ".");

  const own = await make("Own", { folder: path.join(home, "own") });
  await api("PATCH", `/api/agents/${own.id}`, { repo });
  const g = agents.get(own.id).data.git;
  const at = (f) => path.join(agents.get(own.id).data.folder, f);
  await own.ask("start");
  const m = await own.ask("work", write("a.txt", "branch"), write("b.txt", "b"));
  const before = git(repo, "log", "--format=%H", g.branch).split("\n");
  await own.go({ n: m });
  const after = git(repo, "log", "--format=%H", g.branch).split("\n");
  assert.deepEqual(after.slice(-before.length), before);
  assert.equal(git(repo, "log", "-1", "--format=%s", g.branch), "go back");
  assert.equal(fs.existsSync(at("b.txt")), false);
  assert.equal(git(repo, "show", `${g.branch}:a.txt`), "1");
});

test("every folder of an agent goes back", async () => {
  const a = await make("Many");
  const other = path.join(home, "second-place");
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, "x.txt"), "x");
  await api("POST", `/api/agents/${a.id}/folders`, { folder: other });
  await a.ask("start");
  const n = await a.ask("work", run(js(`fs.writeFileSync('a.txt','a');fs.writeFileSync('${other.replaceAll("\\", "/")}/x.txt','changed')`)));
  assert.equal((await a.look({ n })).files.length, 2);
  await a.go({ n });
  assert.equal(fs.readFileSync(path.join(other, "x.txt"), "utf8"), "x");
  assert.deepEqual(a.ls(), []);
});

test("in a team only this agent goes back, and a file a teammate changed too is named", async () => {
  const { id: project } = await api("POST", "/api/projects", { name: "Team" });
  const folder = path.join(home, "shared");
  const a = await make("Nora", { folder, project });
  const b = await make("Theo", { folder, project });
  await a.ask("start");
  const n = await a.ask("work", write("both.txt", "nora"), write("nora.txt", "nora"));
  await b.ask("mine", run(js("fs.writeFileSync('both.txt','theo');fs.writeFileSync('theo.txt','theo')")));
  const p = await a.look({ n });
  assert.equal(p.team, true);
  assert.deepEqual(p.files.map((f) => [f.show, f.on, f.why]), [["both.txt", false, "Theo changed it too."], ["nora.txt", true, ""]]);
  await a.go({ n });
  assert.deepEqual(a.ls(), ["both.txt", "theo.txt"]);
  assert.equal(b.texts().length, 2);
});

test("what can't go back is named before you press", async () => {
  const a = await make("Named");
  a.put("node_modules/x/index.js", "x");
  fs.writeFileSync(a.at("big.bin"), Buffer.alloc(undo.BIG + 1));
  await a.ask("start");
  const n = await a.ask("work", run("git push origin main || true"), run(js("fs.appendFileSync('big.bin','more')")), run(js("fs.mkdirSync('app/node_modules/y',{recursive:true});fs.writeFileSync('app/a.js','a')")));
  const p = await a.look({ n });
  assert.deepEqual(p.stuck.map((s) => s.show), ["big.bin"]);
  assert.deepEqual(p.holes.map((h) => h.show).sort(), ["big.bin", path.join("app", "node_modules"), "node_modules"].sort());
  assert.deepEqual(p.dirs, [{ show: "app", has: "node_modules" }]);
  assert.match(JSON.stringify(p.stays), /What these did online","list":\["git push origin main \|\| true"\]/);
  const out = await a.go({ n });
  assert.equal(out.kept, 1);
  assert.equal(fs.existsSync(a.at("app/a.js")), false);
  assert.equal(fs.existsSync(a.at("node_modules/x/index.js")), true);
});

test("clearing the chat clears what was kept of it", async () => {
  const a = await make("Clear");
  await a.ask("one");
  const n = await a.ask("two", write("a.txt", "2"));
  await a.go({ n });
  const { back } = a.note();
  await api("POST", `/api/agents/${a.id}/clear`);
  assert.equal(fs.existsSync(path.join(a.r.dir, "old")), false);
  assert.match((await a.look({ undo: back })).error, /doesn't have that chat anymore/);
});
