import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "./mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-commits-")));
const mock = await mockServer();
process.env.MUN_HOME = path.join(top, ".mun");
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
const server = await start({ port: 0 });

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json", connection: "close" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

const sh = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "core.autocrlf=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-123456" });
const asked = [];
let answer = "";
let n = 0;
mock.queue.check = (body) => (asked.push(body), answer);

async function setup(files = { "a.txt": "one\ntwo\nthree\n", "b.txt": "b\n" }) {
  const repo = path.join(top, `repo${++n}`);
  fs.mkdirSync(repo);
  sh(repo, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"], ["core.autocrlf", "false"]]) sh(repo, "config", k, v);
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(repo, f), text);
  sh(repo, "add", "-A");
  sh(repo, "commit", "-qm", "First");
  const name = `Ada ${n}`;
  const a = await api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", repo, full: true });
  const r = agents.get(a.id);
  asked.length = 0;
  const post = (url) => (b = {}) => api("POST", `/api/agents/${a.id}${url}`, b);
  return {
    repo, name, id: a.id, folder: a.folder, branch: a.git.branch,
    put: (f, text) => fs.writeFileSync(path.join(a.folder, f), text),
    // git keeps whole seconds, so two messages in one second would count as one
    ask: async (text, ...steps) => {
      await new Promise((d) => setTimeout(d, 1000 - (Date.now() % 1000) + 5));
      mock.queue.by[name] = [...steps.map((s) => [s].flat()), [{ text: "ok" }]];
      await api("POST", "/api/chat", { to: name, text });
      for (let i = 0; i < 600 && (mock.queue.by[name].length || r.running || r.status !== "idle"); i++) await new Promise((d) => setTimeout(d, 25));
    },
    back: async () => {
      const { n } = r.events.findLast((e) => e.type === "msg" && e.dir === "in" && e.from === "user");
      const { files } = await post("/back/look")({ n });
      return post("/back")({ n, take: files.map((f) => f.key), leave: [] });
    },
    look: post("/git/look"), words: post("/git/words"), merge: post("/git/merge"), unmerge: post("/git/unmerge"),
    log: () => sh(repo, "log", "--format=%an | %cn | %s", "main").split("\n"),
  };
}

const write = (path, content) => ({ tool: "write_file", input: { path, content } });
const edit = (file, old, now) => ({ tool: "edit_file", input: { path: file, old, new: now } });
const titles = (p) => p.jobs?.map((g) => g.title);

test.after(() => {
  server.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 });
});

test("each thing you asked can be a commit of its own, and yours stays yours", async () => {
  const s = await setup();
  await s.ask("Make the first line of a.txt loud", edit("a.txt", "one", "ONE"), edit("a.txt", "ONE", "ONE!"));
  s.put("b.txt", "typed by me\n");
  await s.ask("Add a file with colors", write("colors.txt", "red\n"));
  const p = await s.look();
  assert.deepEqual(titles(p), ["Make the first line of a.txt loud", "Change b.txt", "Add a file with colors"]);
  assert.deepEqual(p.jobs.map((g) => g.hand), [false, true, false]);
  assert.equal(p.text, "- Make the first line of a.txt loud\n- Change b.txt\n- Add a file with colors");
  await s.merge({ how: "jobs", titles: ["Shout", "Mine", "Colors"], sha: p.sha });
  assert.deepEqual(s.log(), ["Me | Me | Colors", "Me | Me | Mine", "Me | Me | Shout", "Me | Me | First"]);
  assert.equal(sh(s.repo, "show", "--format=", "--name-only", "main~1"), "b.txt");
  assert.match(sh(s.repo, "show", "--format=", "main~2"), /\+ONE!/);
});

test("work you went back on leaves no commit", async () => {
  const s = await setup();
  await s.ask("Make the first line of a.txt loud", edit("a.txt", "one", "ONE"));
  await s.ask("Add a file with colors", write("colors.txt", "red\n"));
  assert.equal((await s.back()).done, true);
  await s.ask("Add a file with shapes", write("shapes.txt", "square\n"));
  const p = await s.look();
  assert.deepEqual([titles(p), p.files.map((f) => f.path)], [["Make the first line of a.txt loud", "Add a file with shapes"], ["a.txt", "shapes.txt"]]);
  await s.merge({ how: "jobs", titles: titles(p), sha: p.sha });
  assert.doesNotMatch(sh(s.repo, "log", "--format=%B", "main"), /back|colors/i);
});

test("a model writes the words once for one change, and only when you look", async () => {
  const s = await setup();
  await s.ask("the first line should be loud", edit("a.txt", "one", "ONE"));
  assert.equal(asked.length, 0);
  answer = JSON.stringify({ title: "Make the first line loud", text: "It was easy to miss." });
  const p = await s.look();
  assert.deepEqual([p.title, p.wait], ["Change a.txt", true]);
  const [w, again] = await Promise.all([s.words({}), s.words({})]);
  assert.deepEqual([w.title, w.text, w.by, again.title], ["Make the first line loud", "It was easy to miss.", "claude-test", w.title]);
  const next = await s.look();
  assert.deepEqual([next.title, next.wait, asked.length], ["Make the first line loud", false, 1]);
  await s.ask("and the second", edit("a.txt", "two", "TWO"));
  assert.equal((await s.look()).wait, true);
});

test("an answer that's no use is paid for once, and the plain title stays", async () => {
  const s = await setup();
  await s.ask("the first line should be loud", edit("a.txt", "one", "ONE"));
  answer = "Sorry, I can't.";
  await s.look();
  const w = await s.words({});
  assert.deepEqual([w.title, w.by], ["Change a.txt", undefined]);
  assert.deepEqual([(await s.look()).wait, asked.length], [false, 1]);
});

test("a file that can hold a password never goes to a model, also with a tick", async () => {
  const s = await setup();
  await s.ask("Set up the app", write("app.txt", "hello\n"), write("site.pem", "hushhush\n"), write("web.txt", `key = ${"sk-"}${"b".repeat(30)}\n`));
  await s.look();
  await s.words({});
  assert.equal(asked.length, 1);
  const text = JSON.stringify(asked[0]);
  assert.match(text, /hello/);
  assert.doesNotMatch(text, /hushhush|bbbbbb/);
});

test("with the switch off no model is asked", async () => {
  const s = await setup();
  await s.ask("the first line should be loud", edit("a.txt", "one", "ONE"));
  await api("PATCH", "/api/settings", { words: false });
  const p = await s.look();
  const w = await s.words({});
  await api("PATCH", "/api/settings", { words: true });
  assert.deepEqual([p.wait, w.wait, asked.length], [false, false, 0]);
});

test("a commit you made there yourself keeps its own title and name", async () => {
  const s = await setup();
  s.put("mine.txt", "mine\n");
  sh(s.folder, "add", "-A");
  sh(s.folder, "-c", "user.name=Kim", "-c", "user.email=kim@x", "commit", "-qm", "Keep my notes", "-m", "They were lost before.");
  await s.ask("Add a file with colors", write("colors.txt", "red\n"));
  const p = await s.look();
  assert.deepEqual(titles(p), ["Keep my notes", "Add a file with colors"]);
  await s.merge({ how: "jobs", titles: titles(p), sha: p.sha });
  assert.deepEqual(s.log().slice(0, 2), ["Me | Me | Add a file with colors", "Kim | Me | Keep my notes"]);
  assert.equal(sh(s.repo, "log", "-1", "--format=%b", "main~1"), "They were lost before.");
});

test("a merge nobody looks at first leaves the leftovers out and has words too", async () => {
  const s = await setup();
  await s.ask("Make the first line of a.txt loud", edit("a.txt", "one", "ONE"), { tool: "run_command", input: { command: "node -e \"require('fs').writeFileSync('run.log', 'x')\"", reason: "x" } });
  answer = JSON.stringify({ title: "Shout the first line", text: "" });
  await agents.mergeAsIs(s.id);
  assert.deepEqual(s.log(), ["Me | Me | Shout the first line", "Me | Me | First"]);
  assert.deepEqual([fs.existsSync(path.join(s.repo, "run.log")), fs.existsSync(path.join(s.folder, "run.log"))], [false, true]);
});

test("a branch with a merge in it can go as it is or as one", async () => {
  const s = await setup();
  await s.ask("Make the first line of a.txt loud", edit("a.txt", "one", "ONE"));
  const me = ["-c", "user.name=Me", "-c", "user.email=me@x"];
  fs.writeFileSync(path.join(s.repo, "c.txt"), "c\n");
  sh(s.repo, "add", "-A");
  sh(s.repo, "commit", "-qm", "More");
  sh(s.folder, ...me, "merge", "-q", "--no-ff", "-m", "bring main in", "main");
  const p = await s.look();
  assert.deepEqual([p.raw, p.jobs, p.files.map((f) => f.path)], [true, null, ["a.txt"]]);
  await s.merge({ how: "one", title: "Shout", sha: p.sha });
  assert.deepEqual(s.log().slice(0, 2), ["Me | Me | Shout", "Me | Me | More"]);
});

test("the ticks you changed are remembered until the file changes", async () => {
  const s = await setup();
  await s.ask("Try it", { tool: "run_command", input: { command: "node -e \"const f=require('fs');f.writeFileSync('run.log','x');f.writeFileSync('b.txt','B')\"", reason: "x" } });
  const p = await s.look();
  assert.deepEqual(p.files.map((f) => [f.path, f.on]), [["b.txt", true], ["run.log", false]]);
  await s.merge({ how: "one", title: "The log", skip: ["b.txt"], sha: p.sha });
  const next = await s.look();
  assert.deepEqual(next.files.map((f) => [f.path, f.on, f.why]), [["b.txt", false, "you left it out before"]]);
  await s.ask("Try it again", write("b.txt", "Bee\n"));
  assert.deepEqual((await s.look()).files.map((f) => [f.path, f.on]), [["b.txt", true]]);
});
