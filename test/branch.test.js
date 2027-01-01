import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "./mock.js";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-branch-")));
const mock = await mockServer();
process.env.MUN_HOME = path.join(home, ".mun");
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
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
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "core.autocrlf=false", ...args], { encoding: "utf8" }).trim();
const write = (file, content) => [{ tool: "write_file", input: { path: file, content } }];
const swap = (file, old, now) => [{ tool: "edit_file", input: { path: file, old, new: now } }];
const nums = (n, more = {}) => Array.from({ length: n }, (_, i) => more[i + 1] ?? `line ${i + 1}`).join("\n") + "\n";
let n = 0;

function repo(files, dir = path.join(home, `r${n}`, "shop")) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"], ["core.autocrlf", "false"]]) git(dir, "config", k, v);
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "feat: start");
  return dir;
}

async function make(files, more) {
  const name = `Bot${++n}`;
  const dir = repo(files);
  const a = await api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", full: true, repo: dir, ...(more && { more: [more] }) });
  const r = agents.get(a.id);
  const at = (p) => path.join(r.data.folder, p);
  const url = `/api/agents/${a.id}`;
  const look = (kind = "branch") => api("GET", `${url}/${kind}`);
  const spot = async (file, kind) => {
    const p = await look(kind);
    return [p, p.files.findIndex((f) => f.path === file)];
  };
  return {
    id: a.id, r, at, dir, look, url,
    read: (p) => fs.readFileSync(at(p), "utf8"),
    put: (p, text) => (fs.mkdirSync(path.dirname(at(p)), { recursive: true }), fs.writeFileSync(at(p), text)),
    ask: async (text, ...script) => {
      mock.queue.by[name] = [...script, [{ text: `Done with ${text}.` }]];
      await api("POST", "/api/chat", { to: name, text });
      await until(() => r.events.some((e) => e.type === "msg" && e.text === `Done with ${text}.`));
      await until(() => r.status === "idle" && !r.running && !r.inbox.length);
    },
    lines: async (file, kind) => {
      const [p, i] = await spot(file, kind);
      return api("GET", `${url}/branch/${p.id}/${i}/3`);
    },
    undo: async (file, part, kind) => {
      const [p, i] = await spot(file, kind);
      return api("POST", `${url}/branch/${p.id}/${i}/undo`, { part });
    },
    seen: async (file, data, kind) => {
      const [p, i] = await spot(file, kind);
      return api("POST", `${url}/branch/${p.id}/${i}/viewed`, data);
    },
  };
}

const brief = (p) => p.files.map((f) => `${f.how} ${f.path} +${f.plus} -${f.minus}`);
const text = (rows, t) => rows.lines.filter((l) => l.t === t).map((l) => l.text);
const viewed = (p) => p.files.filter((f) => f.viewed).map((f) => f.path);

test.after(() => {
  server.close();
  mock.server.close();
  for (const r of agents.all?.() || []) r.stop?.();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

test("the branch lists every change and the last job only its own", async () => {
  const a = await make({ "a.txt": nums(30), "b.txt": "b\n" });
  await a.ask("one", swap("a.txt", "line 2\n", "two\n"), write("c.txt", "c\n"));
  await a.ask("two", swap("a.txt", "line 28\n", "late\n"));
  assert.deepEqual(brief(await a.look()), ["edit a.txt +2 -2", "add c.txt +1 -0"]);
  const last = await a.look("last");
  assert.deepEqual([last.job, brief(last)], ["two", ["edit a.txt +1 -1"]]);
  assert.deepEqual(text(await a.lines("a.txt", "last"), "+"), ["late"]);
  assert.deepEqual(text(await a.lines("a.txt"), "+"), ["two", "late"]);
});

test("an agent with no work yet has no last job", async () => {
  const a = await make({ "a.txt": "a\n" });
  const p = await a.look("last");
  assert.deepEqual([p.job, p.files, p.mine], ["", [], []]);
});

test("undo one part keeps the rest, and Put Back brings it back", async () => {
  const a = await make({ "a.txt": nums(30) });
  await a.ask("one", swap("a.txt", "line 2\n", "two\n"), swap("a.txt", "line 28\n", "late\n"));
  const was = a.read("a.txt");
  const { parts } = await a.lines("a.txt");
  assert.equal(parts.length, 2);
  const out = await a.undo("a.txt", parts[0].key);
  assert.ok(out.change, out.error);
  assert.equal(a.read("a.txt"), nums(30, { 28: "late" }));
  const p = await a.look();
  assert.deepEqual([brief(p), p.mine, p.undid.map((u) => [u.path, u.whole])], [["edit a.txt +1 -1"], [], [["a.txt", false]]]);
  await api("POST", `${a.url}/undo`, { change: p.undid[0].id });
  assert.equal(a.read("a.txt"), was);
  const again = await a.look();
  assert.deepEqual([brief(again), again.undid], [["edit a.txt +2 -2"], []]);
});

test("undo a whole file: edited, made, deleted and one with zeros in it", async () => {
  const a = await make({ "a.txt": "a\n", "gone.txt": "still\n", "pic.bin": Buffer.from([1, 0, 2]) });
  await a.ask("one", swap("a.txt", "a\n", "b\n"), write("new.txt", "n\n"), [{ tool: "delete_file", input: { path: "gone.txt" } }], [{ tool: "run_command", input: { command: `node -e "require('fs').writeFileSync('pic.bin', Buffer.from([1, 0, 3]))"`, reason: "x" } }]);
  assert.deepEqual((await a.look()).files.map((f) => f.path), ["a.txt", "gone.txt", "new.txt", "pic.bin"]);
  for (const f of ["a.txt", "gone.txt", "new.txt", "pic.bin"]) assert.ok((await a.undo(f)).change, f);
  assert.deepEqual([a.read("a.txt"), a.read("gone.txt"), fs.existsSync(a.at("new.txt")), [...fs.readFileSync(a.at("pic.bin"))]], ["a\n", "still\n", false, [1, 0, 2]]);
  assert.deepEqual((await a.look()).files, []);
});

test("undo from the last job goes back to before that job", async () => {
  const a = await make({ "a.txt": nums(30) });
  await a.ask("one", swap("a.txt", "line 2\n", "two\n"));
  await a.ask("two", swap("a.txt", "two\n", "three\n"), swap("a.txt", "line 28\n", "late\n"));
  const { parts } = await a.lines("a.txt", "last");
  assert.ok((await a.undo("a.txt", parts[1].key, "last")).change);
  assert.equal(a.read("a.txt"), nums(30, { 2: "three" }));
  await a.ask("three", swap("a.txt", "three\n", "four\n"), write("b.txt", "b\n"));
  assert.ok((await a.undo("a.txt", undefined, "last")).change);
  assert.equal(a.read("a.txt"), nums(30, { 2: "three" }));
  assert.equal(a.read("b.txt"), "b\n");
});

test("your unsaved edits stand apart, and undo never takes them", async () => {
  const a = await make({ "a.txt": nums(30), "b.txt": "b\n", ".gitignore": "skip\n" });
  await a.ask("one", swap("a.txt", "line 2\n", "two\n"));
  a.put("a.txt", nums(30, { 2: "two", 28: "mine" }));
  a.put("n.txt", "n\n");
  a.put("skip", "s\n");
  fs.rmSync(a.at("b.txt"));
  const p = await a.look();
  assert.deepEqual([brief(p), p.mine.map((f) => `${f.how} ${f.path}`)], [["edit a.txt +1 -1"], ["edit a.txt", "gone b.txt", "add n.txt"]]);
  const own = await api("GET", `${a.url}/branch/${p.id}/${p.files.length}/3`);
  assert.deepEqual([text(own, "-"), text(own, "+"), own.parts], [["line 28"], ["mine"], undefined]);
  assert.match((await api("POST", `${a.url}/branch/${p.id}/${p.files.length}/undo`, {})).error, /your own edit/);
  assert.match((await a.undo("a.txt")).error, /edits that aren't in this list/);
  const { parts } = await a.lines("a.txt");
  assert.ok((await a.undo("a.txt", parts[0].key)).change);
  assert.equal(a.read("a.txt"), nums(30, { 28: "mine" }));
  const after = await a.look();
  assert.deepEqual([after.mine, after.files.find((f) => f.path === "a.txt").you], [[], "part"]);
  assert.deepEqual((await a.lines("a.txt")).lines.filter((l) => l.you).map((l) => l.text), ["mine"]);
  assert.equal(git(a.at("."), "log", "-1", "--format=%s %ae", "--skip=1"), "edit a.txt, b.txt, n.txt by hand me@x");
});

test("edits you committed carry your mark, line by line", async () => {
  const a = await make({ "a.txt": nums(30), "b.txt": "b\n" });
  await a.ask("one", swap("a.txt", "line 2\n", "two\n"), write("b.txt", "bb\n"));
  a.put("a.txt", nums(30, { 2: "two", 28: "mine" }));
  a.put("c.txt", "c\n");
  git(a.at("."), "add", "-A");
  git(a.at("."), "-c", "user.name=mun", "-c", "user.email=agent@mun.local", "commit", "-qm", "edit a.txt by hand", "--author=Me <me@x>");
  const p = await a.look();
  assert.deepEqual([p.files.map((f) => f.you), p.mine], [["part", undefined, true], []]);
  const { lines } = await a.lines("a.txt");
  assert.deepEqual(lines.filter((l) => l.you).map((l) => l.text), ["mine"]);
  assert.ok(!(await a.lines("b.txt")).lines.some((l) => l.you));
  a.put("d.txt", "d\n");
  git(a.at("."), "add", "-A");
  git(a.at("."), "-c", "user.name=Bo", "-c", "user.email=bo@x", "commit", "-qm", "feat: d");
  a.put("e.txt", "e\n");
  git(a.at("."), "add", "-A");
  git(a.at("."), "commit", "-qm", "feat: e");
  assert.deepEqual((await a.look()).files.map((f) => [f.path, f.you]), [["a.txt", "part"], ["b.txt", undefined], ["c.txt", true], ["d.txt", undefined], ["e.txt", true]]);
});

test("viewed stays until the file changes, and all parts accepted is viewed", async () => {
  const a = await make({ "a.txt": nums(30), "b.txt": "b\n" });
  await a.ask("one", swap("a.txt", "line 2\n", "two\n"), swap("a.txt", "line 28\n", "late\n"), write("b.txt", "bb\n"));
  await a.seen("b.txt", { on: true });
  assert.deepEqual(viewed(await a.look()), ["b.txt"]);
  const { parts } = await a.lines("a.txt");
  assert.deepEqual(await a.seen("a.txt", { part: parts[0].key, on: true }), { viewed: false });
  assert.deepEqual(await a.seen("a.txt", { part: parts[1].key, on: true }), { viewed: true });
  assert.deepEqual(viewed(await a.look()), ["a.txt", "b.txt"]);
  assert.deepEqual((await a.look("last")).files.some((f) => f.viewed), false);
  await a.ask("two", swap("a.txt", "line 15\n", "mid\n"), write("b.txt", "bbb\n"));
  assert.deepEqual(viewed(await a.look()), []);
  assert.deepEqual((await a.lines("a.txt")).parts.map((x) => !!x.ok), [true, false, true]);
  await a.seen("a.txt", { part: parts[0].key, on: false });
  assert.deepEqual((await a.lines("a.txt")).parts.map((x) => !!x.ok), [false, false, true]);
});

test("a file with windows line ends keeps them after an undo", async () => {
  const crlf = (t) => t.replaceAll("\n", "\r\n");
  const a = await make({ "a.txt": crlf(nums(30)) });
  await a.ask("one", swap("a.txt", "line 2\r\n", "two\r\n"), swap("a.txt", "line 28\r\n", "late\r\n"));
  const { parts } = await a.lines("a.txt");
  assert.ok((await a.undo("a.txt", parts[0].key)).change);
  assert.equal(a.read("a.txt"), crlf(nums(30, { 28: "late" })));
  assert.ok((await a.undo("a.txt")).change);
  assert.equal(a.read("a.txt"), crlf(nums(30)));
});

test("odd file names come through, and an old list says so", async () => {
  const names = ["a b.txt", "-x.txt", "ünï.txt", "[id].ts", "quo'te.txt"];
  const a = await make({ "a.txt": "a\n" });
  await a.ask("one", ...names.map((f) => write(f, "x\n")));
  assert.deepEqual((await a.look()).files.map((f) => f.path).sort(), [...names].sort());
  for (const f of names) {
    assert.deepEqual(text(await a.lines(f), "+"), ["x"], f);
    assert.ok((await a.undo(f)).change, f);
  }
  assert.deepEqual((await a.look()).files, []);
  assert.match((await api("GET", `${a.url}/branch/nope/0/3`)).error, /list is old/);
});

test("a second repo has its own branch, last job, undo and viewed marks", async () => {
  // a copy of a repo right after its commit failed once on a mac
  const api2 = repo({ "a.txt": "api\n" }, path.join(home, "api"));
  const a = await make({ "a.txt": "a\n" }, api2);
  const { folder } = a.r.data.more[0];
  await a.ask("both", swap("a.txt", "a\n", "b\n"), swap(path.join(folder, "a.txt"), "api\n", "server\n"));
  const at = (kind) => api("GET", `${a.url}/${kind}/api`);
  const p = await at("branch");
  assert.deepEqual([brief(await a.look()), brief(p), brief(await at("last"))], [["edit a.txt +1 -1"], ["edit a.txt +1 -1"], ["edit a.txt +1 -1"]]);
  await api("POST", `${a.url}/branch/${p.id}/0/viewed`, { on: true });
  assert.deepEqual([viewed(await at("branch")), viewed(await a.look())], [["a.txt"], []]);
  const { parts } = await api("GET", `${a.url}/branch/${p.id}/0/3`);
  const out = await api("POST", `${a.url}/branch/${p.id}/0/undo`, { part: parts[0].key });
  assert.ok(out.change, out.error);
  assert.deepEqual([a.read("a.txt"), fs.readFileSync(path.join(folder, "a.txt"), "utf8")], ["b\n", "api\n"]);
  assert.deepEqual([(await at("branch")).undid.length, (await a.look()).undid.length], [1, 0]);
});

test("undo waits for the agent to stop", async () => {
  const a = await make({ "a.txt": "a\n" });
  await a.ask("one", swap("a.txt", "a\n", "b\n"));
  const p = await a.look();
  a.r.status = "working";
  const out = await api("POST", `${a.url}/branch/${p.id}/0/undo`, {});
  a.r.status = "idle";
  assert.ok(out.error);
  assert.equal(a.read("a.txt"), "b\n");
});

test("a comment says when you undid the change it asked for", async () => {
  const a = await make({ "a.txt": nums(30) });
  await a.ask("one", swap("a.txt", "line 2\n", "two\n"));
  const comments = await import("../src/comments.js");
  const { lines } = await a.lines("a.txt");
  const at = lines.findIndex((l) => l.text === "two");
  comments.add(a.id, { path: a.at("a.txt"), key: "branch/a.txt", at, rows: lines.map((l, i) => ({ ...l, on: i === at })), text: "Say TWO." });
  mock.queue.by[a.r.data.name] = [swap("a.txt", "two\n", "TWO\n"), [{ text: "Fixed: it's TWO now." }]];
  comments.send(a.id);
  await until(() => comments.view(a.id)[0]?.ok && a.r.status === "idle" && !a.r.running);
  assert.equal(comments.view(a.id)[0].undid, undefined);
  assert.ok((await a.undo("a.txt", undefined, "last")).change);
  assert.equal(comments.view(a.id)[0].undid, true);
});
