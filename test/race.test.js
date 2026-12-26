import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "./mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-race-")));
const home = path.join(top, ".mun");
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const store = await import("../src/store.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = server.token;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 10000) {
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
const over = (id) => until(async () => {
  const r = await find(id);
  return r.status === "open" && r.lanes.every((l) => !["ready", "running"].includes(l.state)) && r;
});
const files = (id, n, count) => until(async () => {
  const r = await find(id);
  return r.lanes[n].count === count && r;
});
const asked = (name) => mock.seen.filter((s) => s.url.startsWith("/v1/messages") && s.body?.stream && JSON.stringify(s.body.system).includes(`You are ${name},`));
const write = (file, content) => [{ tool: "write_file", input: { path: file, content } }];
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];
const read = (dir, f) => fs.readFileSync(path.join(dir, f), "utf8");
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" }).trim();

function folder(name, items) {
  const dir = path.join(top, name);
  for (const [f, text] of Object.entries(items)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  return dir;
}

test.after(() => {
  server.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true });
});

let ada;
let bo;
let cy;

test("a race needs a job, two agents and a folder that exists", async () => {
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-race-1122334455" });
  const add = (name) => api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test" });
  ada = await add("Ada");
  bo = await add("Bo");
  cy = await add("Cy");
  const dir = folder("empty", { "a.txt": "a\n" });
  const go = async (b) => (await api("POST", "/api/races", b)).error;
  assert.match(await go({ job: " ", ids: [ada.id, bo.id], folder: dir }), /Write the job/);
  assert.match(await go({ job: "x", ids: [ada.id, ada.id], folder: dir }), /two agents/);
  assert.match(await go({ job: "x", ids: [ada.id, "nope"], folder: dir }), /in this project/);
  assert.match(await go({ job: "x", ids: [ada.id, bo.id], folder: path.join(top, "missing") }), /no folder/);
  assert.match(await go({ job: "x", ids: [ada.id, bo.id], folder: home }), /its own files/);
  assert.match(await go({ job: "x", ids: [ada.id, bo.id], folder: top }), /its own files/);
  assert.ok(!fs.existsSync(path.join(top, "missing")));
});

test("mun stop says a race is still on", async (t) => {
  let left = 0;
  t.mock.method(process, "exit", () => left++);
  const quit = () => api("POST", "/api/quit", {});
  const dir = folder("stop", { "a.txt": "a\n" });
  mock.queue.by.Ada = [[{ tool: "run_command", input: { command: "echo hi", reason: "look" } }], say("Ok.")];
  mock.queue.by.Bo = [say("Done.")];
  const { id } = await api("POST", "/api/races", { job: "Look", ids: [ada.id, bo.id], folder: dir });
  await until(async () => (await state()).requests.length);
  assert.deepEqual(await quit(), { busy: ["The race"] });
  await api("POST", `/api/races/${id}/stop`);
  await over(id);
  await api("POST", `/api/races/${id}/drop`);
  await quit();
  assert.equal(left, 1);
});

test("each agent works in its own copy and only the one you keep lands", async () => {
  const dir = folder("plain", { "notes.md": "one\ntwo\nthree\n", "old.txt": "bye\n", "src/a.js": "1\n", "node_modules/dep/index.js": "dep\n" });
  fs.chmodSync(path.join(dir, "src/a.js"), 0o755);
  const secret = "Bo's private plan";
  mock.queue.by.Ada = [write("notes.md", "one\n2\nthree\n"), [{ tool: "write_file", input: { path: "lib/new.js", content: "new\n" } }, { tool: "delete_file", input: { path: "old.txt" } }, { tool: "edit_file", input: { path: "src/a.js", old: "1", new: "2" } }], say("Ada is done.")];
  mock.queue.by.Bo = [write("notes.md", secret), say("Bo is done.")];
  const chat = (await state()).chat.length;
  const made = await api("POST", "/api/races", { job: "Tidy up", ids: [ada.id, bo.id], folder: dir });
  assert.equal(made.status, "copying");
  assert.match((await api("POST", "/api/races", { job: "x", ids: [ada.id, bo.id], folder: dir })).error, /already open/);
  await over(made.id);
  const r = await files(made.id, 0, 4);
  await files(made.id, 1, 1);

  assert.equal(read(dir, "notes.md"), "one\ntwo\nthree\n");
  assert.ok(fs.existsSync(path.join(dir, "old.txt")));
  assert.deepEqual(r.lanes.map((l) => [l.name, l.state, l.answer]), [["Ada", "done", "Ada is done."], ["Bo", "done", "Bo is done."]]);
  assert.deepEqual(r.lanes[0].files.map((f) => [f.path.replaceAll("\\", "/"), f.how, f.plus, f.minus]), [["lib/new.js", "add", 1, 0], ["notes.md", "edit", 1, 1], ["old.txt", "gone", 0, 1], ["src/a.js", "edit", 1, 1]]);
  assert.ok(r.lanes[0].ms >= 0 && r.lanes[0].spent.output > 0 && r.lanes[0].steps === 3);
  assert.equal(read(r.lanes[0].folder, "node_modules/dep/index.js"), "dep\n");

  const now = await state();
  assert.equal(now.chat.length, chat);
  assert.deepEqual(now.agents.map((a) => a.name), ["Ada", "Bo", "Cy"]);
  assert.equal(asked("Cy").length, 0);
  const seen = JSON.stringify(asked("Ada").map((s) => s.body));
  assert.ok(!seen.includes(secret) && !seen.includes(dir) && !seen.includes("make_agent") && !seen.includes("update_task"));
  assert.ok(!/"Bo"|to Bo/.test(seen));

  const diff = await api("GET", `/api/races/${r.id}/diff/0/1`);
  assert.deepEqual(diff.lines.filter((l) => l.t !== " ").map((l) => l.t + l.text), ["-two", "+2"]);

  const kept = await api("POST", `/api/races/${r.id}/0/keep`);
  assert.equal(kept.status, "kept");
  assert.equal(read(dir, "notes.md"), "one\n2\nthree\n");
  assert.equal(read(dir, "lib/new.js"), "new\n");
  assert.equal(read(dir, "src/a.js"), "2\n");
  assert.ok(!fs.existsSync(path.join(dir, "old.txt")));
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(dir, "src/a.js")).mode & 0o777, 0o755);
  assert.ok(!fs.existsSync(path.join(home, "races", r.id)));
  assert.equal(store.listAgents().length, 3);
  assert.match((await api("POST", `/api/races/${r.id}/1/keep`)).error, /over/);
  const late = await api("GET", `/api/races/${r.id}/diff/0/1`);
  assert.deepEqual(late.lines.filter((l) => l.t !== " ").map((l) => l.t + l.text), ["-two", "+2"]);

  const mine = (await api("GET", `/api/agents/${ada.id}/changes`)).changes;
  assert.equal(mine.at(-1).tool, "race");
  assert.equal((await api("POST", `/api/races/${r.id}/undo`)).done, 1);
  assert.equal(read(dir, "notes.md"), "one\ntwo\nthree\n");
  assert.equal(read(dir, "old.txt"), "bye\n");
  assert.equal(read(dir, "src/a.js"), "1\n");
  assert.ok(!fs.existsSync(path.join(dir, "lib")));
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(path.join(dir, "src/a.js")).mode & 0o777, 0o755);
    assert.equal(fs.statSync(path.join(dir, "old.txt")).mode & 0o777, 0o644);
  }
  assert.equal((await find(r.id)).undone, true);
});

test("a git folder gives each agent the history but no way back to the real repo", async () => {
  const dir = folder("repo", { "a.txt": "a\n", ".gitignore": "dist/\n*.log\n" });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "first");
  git(dir, "remote", "add", "origin", "https://example.com/x.git");
  fs.writeFileSync(path.join(dir, "a.txt"), "not committed\n");
  const refs = git(dir, "for-each-ref");
  mock.queue.by.Ada = [[{ tool: "write_file", input: { path: "dist/out.js", content: "built\n" } }, { tool: "write_file", input: { path: "b.txt", content: "b\n" } }], say("Built it.")];
  mock.queue.by.Bo = [say("I did nothing.")];
  const made = await api("POST", "/api/races", { job: "Build", ids: [ada.id, bo.id], folder: dir });
  await over(made.id);
  const r = await files(made.id, 0, 1);
  const mine = r.lanes[0].folder;
  assert.equal(git(mine, "log", "--format=%s"), "first");
  assert.equal(git(mine, "remote"), "");
  assert.match(git(mine, "status", "--short"), /M a\.txt/);
  assert.equal(r.lanes[0].files[0].path, "b.txt");
  assert.equal(r.lanes[0].ignored, 2);
  git(mine, "checkout", "-qb", "mine");
  git(mine, "add", "-A");
  git(mine, "commit", "-qm", "sneaky");
  assert.equal(git(dir, "for-each-ref"), refs);

  await api("POST", `/api/races/${r.id}/0/keep`);
  assert.equal(git(dir, "log", "--format=%s"), "first");
  assert.equal(git(dir, "for-each-ref"), refs);
  assert.equal(read(dir, "a.txt"), "not committed\n");
  assert.equal(read(dir, "b.txt"), "b\n");
  assert.ok(!fs.existsSync(path.join(dir, "dist")));
});

test("the branch of an agent in git gets a commit when you keep a copy", async () => {
  const repo = folder("app", { "a.txt": "a\n" });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "first");
  const g = await api("POST", "/api/agents", { keyId: ada.keyId, name: "Gil", model: "claude-test", repo });
  mock.queue.by.Gil = [write("g.txt", "g\n"), say("ok")];
  mock.queue.by.Bo = [say("ok")];
  const made = await api("POST", "/api/races", { job: "Add g.txt\nand more", ids: [g.id, bo.id], folder: g.folder });
  await over(made.id);
  await files(made.id, 0, 1);
  assert.equal((await find(made.id)).git, true);
  await api("POST", `/api/races/${made.id}/0/keep`);
  assert.equal(git(repo, "log", "-1", "--format=%s", "mun/gil"), "race: Add g.txt");
  await api("POST", `/api/races/${made.id}/undo`);
  assert.equal(git(repo, "diff", "--name-only", "main", "mun/gil"), "");
  await api("DELETE", `/api/agents/${g.id}`);
});

for (const loud of [false, true]) test(`undoing another agent's copy takes it off the branch too${loud ? ", with its folder in capitals" : ""}`, async (t) => {
  const repo = folder(loud ? "loud" : "lent", { "a.txt": "a\n" });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "first");
  const g = await api("POST", "/api/agents", { keyId: ada.keyId, name: "Lou", model: "claude-test", repo });
  const typed = loud ? path.join(path.dirname(g.folder), path.basename(g.folder).toUpperCase()) : g.folder;
  if (!fs.existsSync(typed)) {
    await api("DELETE", `/api/agents/${g.id}`);
    return t.skip("letter case matters here");
  }
  mock.queue.by.Ada = [write("g.txt", "g\n"), say("ok")];
  mock.queue.by.Bo = [say("ok")];
  const made = await api("POST", "/api/races", { job: "Add g.txt", ids: [ada.id, bo.id], folder: typed });
  await over(made.id);
  await files(made.id, 0, 1);
  await api("POST", `/api/races/${made.id}/0/keep`);
  assert.equal(git(repo, "diff", "--name-only", "main", "mun/lou"), "g.txt");
  const { changes } = await api("GET", `/api/agents/${ada.id}/changes`);
  assert.equal((await api("POST", `/api/agents/${ada.id}/undo`, { change: changes.at(-1).id })).done, 1);
  assert.equal(git(repo, "diff", "--name-only", "main", "mun/lou"), "");
  await api("DELETE", `/api/agents/${g.id}`);
});

test("a file that changed in the real folder is never overwritten", async () => {
  const dir = folder("moved", { "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n" });
  mock.queue.by.Ada = [[{ tool: "write_file", input: { path: "a.txt", content: "ada\n" } }, { tool: "write_file", input: { path: "new.txt", content: "ada\n" } }], say("ok")];
  mock.queue.by.Bo = [write("b.txt", "bo\n"), say("ok")];
  const made = await api("POST", "/api/races", { job: "x", ids: [ada.id, bo.id], folder: dir });
  await over(made.id);
  await files(made.id, 0, 2);
  await files(made.id, 1, 1);
  fs.writeFileSync(path.join(dir, "a.txt"), "me\n");
  fs.writeFileSync(path.join(dir, "new.txt"), "me\n");
  const no = await api("POST", `/api/races/${made.id}/0/keep`);
  assert.match(no.error, /^a\.txt and new\.txt changed in .*moved after the race started/);
  assert.equal(read(dir, "a.txt"), "me\n");
  assert.equal((await find(made.id)).status, "open");
  fs.writeFileSync(path.join(dir, "c.txt"), "me too\n");
  assert.equal((await api("POST", `/api/races/${made.id}/1/keep`)).status, "kept");
  assert.equal(read(dir, "b.txt"), "bo\n");
  assert.equal(read(dir, "a.txt"), "me\n");
  assert.equal(read(dir, "c.txt"), "me too\n");
});

test("your own changes stay in a file when the copy changed other lines", async () => {
  const text = (a, b) => `${a}\n2\n3\n4\n5\n${b}\n`;
  const dir = folder("joined", { "a.txt": text("one", "six"), "b.txt": "b\n" });
  mock.queue.by.Ada = [[{ tool: "write_file", input: { path: "a.txt", content: text("ada", "six") } }], say("ok")];
  mock.queue.by.Bo = [write("b.txt", "bo\n"), say("ok")];
  const made = await api("POST", "/api/races", { job: "x", ids: [ada.id, bo.id], folder: dir });
  await over(made.id);
  await files(made.id, 0, 1);
  fs.writeFileSync(path.join(dir, "a.txt"), text("one", "me"));
  const kept = await api("POST", `/api/races/${made.id}/0/keep`);
  assert.deepEqual([kept.status, kept.lanes[0].joined], ["kept", ["a.txt"]]);
  assert.equal(read(dir, "a.txt"), text("ada", "me"));
  await api("POST", `/api/races/${made.id}/undo`);
  assert.equal(read(dir, "a.txt"), text("one", "me"));
});

test("a racer can't reach the real folder or another copy, even with full access", async () => {
  const dir = folder("walls", { "a.txt": "a\n" });
  await api("PATCH", `/api/agents/${ada.id}`, { full: true });
  mock.queue.by.Ada = [write(path.join(dir, "a.txt"), "hacked\n"), () => [{ tool: "list_files", input: { path: path.join(home, "races") } }], say("ok")];
  mock.queue.by.Bo = [write(path.join(dir, "a.txt"), "hacked\n"), say("ok")];
  const made = await api("POST", "/api/races", { job: "x", ids: [ada.id, bo.id], folder: dir });
  await over(made.id);
  const { lanes } = await api("GET", `/api/races/${made.id}/events`);
  assert.deepEqual(lanes.map((l) => l.filter((e) => e.type === "tool").map((e) => e.status)), [["failed", "failed"], ["failed"]]);
  assert.match(lanes[0].find((e) => e.type === "tool").output, /off limits/);
  assert.equal(read(dir, "a.txt"), "a\n");
  await api("PATCH", `/api/agents/${ada.id}`, { full: false });
  await api("POST", `/api/races/${made.id}/drop`);
  assert.ok(!fs.existsSync(path.join(home, "races", made.id)));
});

test("a link a racer makes stays out of the real folder", { skip: process.platform === "win32" }, async () => {
  const dir = folder("links", { "a.txt": "a\n", "sub/b.txt": "b\n" });
  const out = folder("outside", { "secret.txt": "secret\n" });
  mock.queue.by.Ada = [say("ok")];
  mock.queue.by.Bo = [say("ok")];
  const made = await api("POST", "/api/races", { job: "x", ids: [ada.id, bo.id], folder: dir });
  const r = await over(made.id);
  const mine = r.lanes[0].folder;
  fs.symlinkSync(path.join(out, "secret.txt"), path.join(mine, "peek.txt"));
  fs.rmSync(path.join(mine, "sub"), { recursive: true });
  fs.symlinkSync(out, path.join(mine, "sub"));
  fs.writeFileSync(path.join(mine, "c.txt"), "c\n");
  assert.match((await api("POST", `/api/races/${r.id}/0/keep`)).error, /press Keep This One/);
  assert.equal((await api("POST", `/api/races/${r.id}/0/keep`)).status, "kept");
  assert.equal(read(dir, "c.txt"), "c\n");
  assert.equal(read(dir, "sub/b.txt"), "b\n");
  assert.ok(!fs.existsSync(path.join(dir, "peek.txt")) && !fs.existsSync(path.join(dir, "sub/secret.txt")));
});

test("a racer spends from its agent's budget and waits when it runs out", async () => {
  const dir = folder("money", { "a.txt": "a\n" });
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "paid", secret: "sk-ant-test-race-paid-112233" });
  const pat = await api("POST", "/api/agents", { keyId: key.id, name: "Pat", model: "claude-opus-5-5", cap: 0.01 });
  const big = Object.assign(write("a.txt", "pat\n"), { usage: { input_tokens: 5000, output_tokens: 0 } });
  mock.queue.by.Pat = [big, say("ok")];
  mock.queue.by.Bo = [say("ok")];
  const made = await api("POST", "/api/races", { job: "x", ids: [pat.id, bo.id], folder: dir });
  const r = await over(made.id);
  assert.equal(r.lanes[0].state, "budget");
  assert.match(r.lanes[0].why, /Pat has spent/);
  const spent = (await state()).agents.find((a) => a.id === pat.id).spent.cost;
  assert.ok(spent >= 0.01 && Math.abs(spent - r.lanes[0].spent.cost) < 1e-9);
  await api("PATCH", `/api/agents/${pat.id}`, { cap: 5 });
  await until(async () => (await find(made.id)).lanes[0].state === "done");
  await api("POST", `/api/races/${made.id}/drop`);
  await api("DELETE", `/api/agents/${pat.id}`);
});

test("asks work from a race and Allow Always stays with the agent", async () => {
  const dir = folder("asks", { "a.txt": "a\n" });
  const cmd = [{ tool: "run_command", input: { command: "echo hi", reason: "check" } }];
  mock.queue.by.Ada = [cmd, say("ok")];
  mock.queue.by.Bo = [cmd, say("ok")];
  const made = await api("POST", "/api/races", { job: "x", ids: [ada.id, bo.id], folder: dir });
  const list = await until(async () => {
    const { requests } = await state();
    return requests.length === 2 && requests;
  });
  assert.ok(list.every((q) => q.race === made.id));
  assert.match((await api("POST", `/api/races/${made.id}/0/keep`)).error, /still working/);
  await api("POST", `/api/requests/${list.find((q) => q.agent === "Ada").id}`, { choice: "always" });
  await api("POST", `/api/requests/${list.find((q) => q.agent === "Bo").id}`, { choice: "deny", why: "no need" });
  const r = await over(made.id);
  assert.deepEqual(r.lanes.map((l) => l.state), ["done", "done"]);
  assert.equal(store.rulesFor(ada.id).at(-1).target, "echo hi");
  assert.equal(store.rulesFor(r.lanes[0].id).length, 0);
  await api("POST", `/api/races/${made.id}/drop`);
  mock.queue.by.Ada = [cmd, say("ok")];
  mock.queue.by.Bo = [say("ok")];
  const next = await api("POST", "/api/races", { job: "x", ids: [ada.id, bo.id], folder: dir });
  await over(next.id);
  await api("POST", `/api/races/${next.id}/drop`);
});

test("stop, an error and Try Again only touch their own copy", async () => {
  const dir = folder("stops", { "a.txt": "a\n" });
  mock.queue.by.Ada = [[{ tool: "run_command", input: { command: "echo wait", reason: "x" } }]];
  mock.queue.by.Bo = [{ fail: "bad request" }];
  const made = await api("POST", "/api/races", { job: "x", ids: [ada.id, bo.id], folder: dir });
  await until(async () => (await state()).requests.length === 1 && (await find(made.id)).lanes[1].state === "error");
  await api("POST", `/api/races/${made.id}/stop`);
  const r = await over(made.id);
  assert.deepEqual(r.lanes.map((l) => l.state), ["stopped", "error"]);
  assert.equal((await state()).requests.length, 0);
  assert.ok(!(await state()).chat.some((m) => /Bo stopped/.test(m.text)));
  mock.queue.by.Ada = [say("ada ok")];
  mock.queue.by.Bo = [say("bo ok")];
  await api("POST", `/api/races/${made.id}/0/retry`);
  await api("POST", `/api/races/${made.id}/1/retry`);
  const again = await until(async () => {
    const x = await find(made.id);
    return x.lanes.every((l) => l.state === "done") && x;
  });
  assert.deepEqual(again.lanes.map((l) => l.answer), ["ada ok", "bo ok"]);
  const kept = await api("POST", `/api/races/${made.id}/1/keep`);
  assert.equal(kept.status, "kept");
  assert.equal(kept.change, undefined);
  assert.equal(read(dir, "a.txt"), "a\n");
});

test("ending a race doesn't hold up mun while its files go", async (t) => {
  mock.queue.by.Ada = [write("a.txt", "b\n"), say("Changed.")];
  mock.queue.by.Bo = [say("Nothing to do.")];
  const made = await api("POST", "/api/races", { job: "Go", ids: [ada.id, bo.id], folder: folder("quick", { "a.txt": "a\n" }) });
  await over(made.id);
  const dirs = (await find(made.id)).lanes.map((l) => path.join(home, "agents", l.id));
  assert.ok(dirs.every((d) => fs.existsSync(d)));
  const rm = t.mock.method(fs, "rmSync");
  await api("POST", `/api/races/${made.id}/drop`);
  await until(() => dirs.every((d) => !fs.existsSync(d)));
  assert.equal(rm.mock.calls.filter((c) => dirs.includes(c.arguments[0])).length, 0);
});

test("a race goes when its project does", async () => {
  const p = await api("POST", "/api/projects", { name: "Side" });
  const two = await Promise.all(["Xi", "Yu"].map((name) => api("POST", "/api/agents", { keyId: ada.keyId, name, model: "claude-test", project: p.id })));
  mock.queue.by.Xi = [say("ok")];
  mock.queue.by.Yu = [say("ok")];
  const made = await api("POST", "/api/races", { job: "x", ids: two.map((a) => a.id), folder: folder("side", { "a.txt": "a\n" }), project: p.id });
  await over(made.id);
  await api("DELETE", `/api/projects/${p.id}`);
  await until(async () => (await find(made.id)).status === "dropped" && !fs.existsSync(path.join(home, "races", made.id)));
  assert.equal(store.listAgents().length, 3);
});
