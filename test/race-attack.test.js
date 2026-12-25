import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { mockServer } from "./mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-race-attack-")));
const mock = await mockServer();
process.env.MUN_HOME = path.join(top, ".mun");
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const store = await import("../src/store.js");
const { compare } = await import("../src/copies.js");
const server = await start({ port: 0 });
const win = process.platform === "win32";

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check) {
  const end = Date.now() + 15000;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-race-1122334455" });
const add = (name) => api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test" });
const [ada, bo] = [await add("Ada"), await add("Bo")];
store.addRule(ada.id, { kind: "command", target: "echo ok" });
store.addRule(bo.id, { kind: "command", target: "echo ok" });
const find = async (id) => (await api("GET", "/api/state")).races.find((r) => r.id === id);
const say = [{ tool: "send_message", input: { to: "user", text: "ok" } }];
const read = (dir, f) => fs.readFileSync(path.join(dir, f), "utf8");
const put = (dir, f, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
  fs.writeFileSync(path.join(dir, f), text);
};

async function race(name, items, files, count, set, test) {
  const dir = path.join(top, name);
  for (const [f, text] of Object.entries(items)) put(dir, f, text);
  set?.(dir);
  mock.queue.by.Ada = [Object.entries(files).map(([f, content]) => ({ tool: "write_file", input: { path: f, content } })), say];
  mock.queue.by.Bo = [say];
  const { id } = await api("POST", "/api/races", { job: "x", ids: [ada.id, bo.id], folder: dir, test });
  const r = await until(async () => {
    const x = await find(id);
    return x.status === "open" && x.lanes.every((l) => l.state === "done" && l.count !== undefined) && x.lanes[0].count === count && x.lanes.every((l) => l.sum && (!test || ["pass", "fail"].includes(l.test?.state))) && x;
  });
  return { dir, r, mine: r.lanes[0].folder, keep: () => api("POST", `/api/races/${id}/0/keep`), drop: () => api("POST", `/api/races/${id}/drop`) };
}

test.after(() => {
  server.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true });
});

test("a link waiting in the folder can't send a kept file outside it", { skip: win }, async () => {
  const out = path.join(top, "outside.txt");
  fs.writeFileSync(out, "safe\n");
  const { dir, keep } = await race("half", { "a.txt": "a\n" }, { "a.txt": "ada\n" }, 1, (d) => fs.symlinkSync("../outside.txt", path.join(d, "a.txt.mun-new")));
  assert.equal((await keep()).status, "kept");
  assert.equal(fs.readFileSync(out, "utf8"), "safe\n");
  assert.equal(read(dir, "a.txt"), "ada\n");
  assert.ok(!fs.lstatSync(path.join(dir, "a.txt")).isSymbolicLink());
});

test("a .git folder under another spelling never lands", async () => {
  await api("PATCH", `/api/agents/${ada.id}`, { full: true });
  const names = [".GIT", ".Git", "GIT~1", ".g\u200cit", ".git\u200b"];
  const { dir, r, keep } = await race("dotgit", { "a.txt": "a\n" }, { "b.txt": "b\n", "sub/.gitignore": "x\n", ".github/w.yml": "x\n", ...Object.fromEntries(names.flatMap((n) => [[`${n}/hooks/pre-commit`, "x\n"], [`sub/${n}/config`, "x\n"]])) }, 3);
  assert.deepEqual(r.lanes[0].files.map((f) => f.path.replaceAll("\\", "/")).sort(), [".github/w.yml", "b.txt", "sub/.gitignore"]);
  assert.equal((await keep()).status, "kept");
  assert.deepEqual(fs.readdirSync(dir).sort(), [".github", "a.txt", "b.txt", "sub"]);
  assert.deepEqual(fs.readdirSync(path.join(dir, "sub")), [".gitignore"]);
  await api("PATCH", `/api/agents/${ada.id}`, { full: false });
});

test("a file that changes after you saw the list doesn't land unseen", async () => {
  const { dir, r, mine, keep } = await race("late", { "a.txt": "a\n", "package.json": "{}\n" }, { "a.txt": "ada\n" }, 1, null, "echo ok");
  assert.equal(r.lanes[0].test.state, "pass");
  const at = fs.statSync(path.join(mine, "a.txt"));
  put(mine, "a.txt", "bad\n");
  fs.utimesSync(path.join(mine, "a.txt"), at.atime, at.mtime);
  assert.match((await keep()).error, /changed after mun showed them/);
  assert.equal(read(dir, "a.txt"), "a\n");
  put(mine, "package.json", "bad\n");
  assert.match((await keep()).error, /changed after mun showed them/);
  assert.equal(read(dir, "package.json"), "{}\n");
  const now = await find(r.id);
  assert.equal(now.status, "open");
  assert.equal(now.lanes[0].test, undefined);
  assert.deepEqual(now.lanes[0].files.map((f) => f.path), ["a.txt", "package.json"]);
  assert.equal((await keep()).status, "kept");
  assert.equal(read(dir, "package.json"), "bad\n");
});

test("every changed file can be seen, however many there are", async () => {
  const many = Object.fromEntries(Array.from({ length: 320 }, (_, i) => [`a/${1000 + i}.txt`, "x\n"]));
  const { dir, r, keep } = await race("many", { "zz.js": "one\n" }, { ...many, "zz.js": "bad\n" }, 321);
  const get = (url) => api("GET", `/api/races/${r.id}/${url}`);
  const all = (await get("files/0")).files;
  assert.equal(all.length, 321);
  assert.equal(all[320].path, "zz.js");
  assert.deepEqual((await get("diff/0/320")).lines.map((l) => l.t + l.text), ["-one", "+bad"]);
  assert.equal((await keep()).status, "kept");
  assert.equal(read(dir, "zz.js"), "bad\n");
  assert.deepEqual((await get("files/0")).files[320], { path: "zz.js", how: "edit" });
  assert.deepEqual((await get("diff/0/320")).lines.map((l) => l.t + l.text), ["-one", "+bad"]);
});

test("mun never runs a git.exe that sits in a copy", { skip: !win }, async () => {
  const { r, mine, drop } = await race("fakegit", { "a.txt": "a\n", ".gitignore": "*.log\n" }, { "b.txt": "b\n", "c.log": "c\n" }, 1, (d) => {
    for (const args of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "first"]]) execFileSync("git", ["-C", d, "-c", "user.name=t", "-c", "user.email=t@t", ...args]);
  });
  assert.equal(r.lanes[0].ignored, 1);
  fs.copyFileSync(process.execPath, path.join(mine, "git.exe"));
  delete process.env.NoDefaultCurrentDirectoryInExePath;
  const old = await new Promise((done) => execFile("git", ["--version"], { cwd: mine }, (err, out) => done(out)));
  assert.equal(old.trim(), process.version, "windows looks in the folder first");
  const got = await compare(path.join(process.env.MUN_HOME, "races", r.id, "start", "fakegit"), mine, path.join(process.env.MUN_HOME, "races", r.id, "repo", ".git"));
  assert.deepEqual(got.left.map((x) => x.path), ["c.log"]);
  await drop();
});
