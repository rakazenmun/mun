import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "./mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-land-")));
const mock = await mockServer();
process.env.MUN_HOME = path.join(top, ".mun");
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const { titleFor } = await import("../src/words.js");
const server = await start({ port: 0 });

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json", connection: "close" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

const sh = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=Me", "-c", "user.email=me@x", "-c", "core.autocrlf=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const read = (dir, f) => fs.readFileSync(path.join(dir, f), "utf8");
const here = (dir, f) => fs.existsSync(path.join(dir, f));
const put = (dir, files) => Object.entries(files).forEach(([f, text]) => fs.writeFileSync(path.join(dir, f), text));
const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-123456" });
let n = 0;

async function setup(steps, first = { "a.txt": "one\ntwo\nthree\n", "b.txt": "b\n" }) {
  const repo = path.join(top, `repo${++n}`);
  fs.mkdirSync(repo);
  sh(repo, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"], ["core.autocrlf", "false"]]) sh(repo, "config", k, v);
  put(repo, first);
  sh(repo, "add", "-A");
  sh(repo, "commit", "-qm", "first");
  const a = await api("POST", "/api/agents", { keyId: key.id, name: `Ada ${n}`, model: "claude-test", repo });
  for (const files of steps) {
    put(a.folder, files);
    sh(a.folder, "add", "-A");
    sh(a.folder, "-c", "user.name=Ada (mun)", "-c", "user.email=agent@mun.local", "commit", "-qm", "edit a file");
  }
  const at = `/api/agents/${a.id}/git`;
  return { repo, folder: a.folder, id: a.id, branch: a.git.branch, look: () => api("POST", `${at}/look`, {}), merge: (b) => api("POST", `${at}/merge`, b), info: () => api("GET", at), back: () => api("POST", `${at}/unmerge`, {}) };
}

const log = (repo, on = "main") => sh(repo, "log", "--format=%an <%ae> %s", on).split("\n");

test.after(() => {
  server.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 });
});

test("many small commits go in as one of yours, and the agent goes on from there", async () => {
  const s = await setup([{ "a.txt": "ONE\ntwo\nthree\n" }, { "a.txt": "ONE\nTWO\nthree\n" }, { "new.txt": "new\n" }]);
  put(s.repo, { "c.txt": "mine\n" });
  sh(s.repo, "add", "-A");
  sh(s.repo, "commit", "-qm", "my work");
  put(s.repo, { "b.txt": "b, not saved yet\n" });
  put(s.folder, { "late.txt": "typed by hand\n" });
  const p = await s.look();
  assert.deepEqual([p.count, p.files.map((f) => `${f.how} ${f.path} ${f.plus} ${f.minus}`)], [4, ["edit a.txt 2 2", "add late.txt 1 0", "add new.txt 1 0"]]);
  const out = await s.merge({ how: "one", title: "Shout the first two lines", text: "Because it's loud.", sha: p.sha });
  assert.equal(out.ahead, 0);
  assert.deepEqual(log(s.repo), ["Me <me@x> Shout the first two lines", "Me <me@x> my work", "Me <me@x> first"]);
  assert.equal(sh(s.repo, "log", "-1", "--format=%b"), "Because it's loud.");
  assert.deepEqual(["a.txt", "b.txt", "late.txt"].map((f) => read(s.repo, f)), ["ONE\nTWO\nthree\n", "b, not saved yet\n", "typed by hand\n"]);
  assert.equal(read(s.folder, "c.txt"), "mine\n");
  assert.equal(sh(s.folder, "status", "--porcelain"), "");
  assert.equal((await s.info()).ahead, 0);
});

test("a file you leave out stays with the agent", async () => {
  const s = await setup([{ "a.txt": "ONE\ntwo\nthree\n", "b.txt": "B\n" }, { "shop.db": "scratch" }]);
  const { sha } = await s.look();
  await s.merge({ how: "one", title: "Just the first", skip: ["shop.db", "b.txt"], sha });
  assert.deepEqual([read(s.repo, "a.txt"), read(s.repo, "b.txt"), here(s.repo, "shop.db")], ["ONE\ntwo\nthree\n", "b\n", false]);
  assert.deepEqual([read(s.folder, "b.txt"), read(s.folder, "shop.db")], ["B\n", "scratch"]);
  const g = await s.info();
  assert.deepEqual([g.ahead, g.commits[0].text], [1, "keep shop.db, b.txt"]);
  const again = await s.look();
  assert.deepEqual(again.files.map((f) => f.path), ["b.txt", "shop.db"]);
  assert.match((await s.merge({ how: "one", title: "Nothing", skip: ["b.txt", "shop.db"], sha: again.sha })).error, /Tick at least one file/);
});

test("a branch whose change is in main already says so before you type a title", async () => {
  const s = await setup([{ "a.txt": "ONE\ntwo\nthree\n" }]);
  fs.writeFileSync(path.join(s.repo, "a.txt"), "ONE\ntwo\nthree\n");
  sh(s.repo, "commit", "-qam", "same thing");
  assert.match((await s.look()).error, /nothing left to merge/);
});

test("a database or a key that a command left is marked, a picture isn't", async () => {
  const s = await setup([{ "a.txt": "ONE\ntwo\nthree\n", "shop.db": "SQLite\0\x01", "logo.png": "\x89PNG\0" }]);
  assert.deepEqual((await s.look()).files.map((f) => [f.path, f.on, f.why]), [["a.txt", true, ""], ["logo.png", true, ""], ["shop.db", false, "it's a database"]]);
});

test("a merge can be undone until main moves on or is pushed", async () => {
  for (const how of ["one", "all"]) {
    const s = await setup([{ "a.txt": "ONE\ntwo\nthree\n" }, { "new.txt": "new\n" }]);
    const was = [sh(s.repo, "rev-parse", "main"), sh(s.repo, "rev-parse", s.branch)];
    await s.merge({ how, title: "One" });
    put(s.repo, { "b.txt": "not saved yet\n" });
    assert.equal((await s.info()).last.back, true);
    assert.equal((await s.back()).ahead, 2);
    assert.deepEqual([sh(s.repo, "rev-parse", "main"), sh(s.repo, "rev-parse", s.branch)], was);
    assert.deepEqual([here(s.repo, "new.txt"), read(s.repo, "b.txt"), read(s.folder, "new.txt")], [false, "not saved yet\n", "new\n"]);
    await s.merge({ how, title: "Again" });
    const far = path.join(top, `far${n}`);
    sh(top, "init", "-q", "--bare", far);
    sh(s.repo, "remote", "add", "origin", far);
    sh(s.repo, "push", "-q", "-u", "origin", "main");
    assert.equal((await s.info()).last.back, false);
    assert.match((await s.back()).error, /can't undo it/);
  }
});

test("an undo keeps what the agent did after the merge", async () => {
  const s = await setup([{ "a.txt": "ONE\ntwo\nthree\n" }]);
  await s.merge({ how: "one", title: "One" });
  put(s.folder, { "next.txt": "next\n" });
  sh(s.folder, "add", "-A");
  sh(s.folder, "commit", "-qm", "next");
  const g = await s.back();
  assert.equal(g.ahead, 2);
  assert.deepEqual([read(s.repo, "a.txt"), read(s.folder, "a.txt"), read(s.folder, "next.txt")], ["one\ntwo\nthree\n", "ONE\ntwo\nthree\n", "next\n"]);
});

test("nothing moves when it can't go in", async () => {
  const s = await setup([{ "a.txt": "ada\ntwo\nthree\n", "new.txt": "new\n" }]);
  const p = await s.look();
  assert.match((await s.merge({ how: "one", title: " ", sha: p.sha })).error, /Give the commit a title/);
  assert.match((await s.merge({ how: "one", title: "x", sha: "0".repeat(40) })).error, /changed since you looked/);
  const was = sh(s.repo, "rev-parse", "main");
  put(s.repo, { "new.txt": "my own, not in git\n" });
  assert.match((await s.merge({ how: "one", title: "x", sha: p.sha })).error, /new\.txt in your repo isn't saved in git/);
  assert.equal(read(s.repo, "new.txt"), "my own, not in git\n");
  fs.rmSync(path.join(s.repo, "new.txt"));
  sh(s.repo, "config", "--unset", "user.name");
  sh(s.repo, "config", "user.useConfigOnly", "true");
  if (!execFileSync("git", ["config", "--global", "--default", "", "user.name"], { encoding: "utf8" }).trim()) assert.match((await s.merge({ how: "one", title: "x", sha: p.sha })).error, /doesn't know your name/);
  sh(s.repo, "config", "user.name", "Me");
  assert.equal(sh(s.repo, "rev-parse", "main"), was);
  put(s.repo, { "a.txt": "me\ntwo\nthree\n" });
  sh(s.repo, "commit", "-qam", "same line");
  assert.match((await s.merge({ how: "one", title: "x", sha: p.sha })).error, /conflicts with main/);
  assert.equal(sh(s.repo, "log", "-1", "--format=%s"), "same line");
  assert.equal(sh(s.repo, "status", "--porcelain"), "");
});

test("a branch mun made goes with its agent once it's merged, and never before", async () => {
  const [done, open] = [await setup([{ "a.txt": "ONE\ntwo\nthree\n" }]), await setup([{ "a.txt": "ONE\ntwo\nthree\n" }])];
  await done.merge({ how: "one", title: "One" });
  for (const s of [done, open]) await api("DELETE", `/api/agents/${s.id}`);
  const left = async (s, want) => {
    for (let i = 0; i < 200 && here(top, path.relative(top, s.folder)); i++) await new Promise((r) => setTimeout(r, 25));
    for (let i = 0; i < 40 && !!sh(s.repo, "branch", "--list", "mun/*") !== want; i++) await new Promise((r) => setTimeout(r, 25));
    assert.equal(!!sh(s.repo, "branch", "--list", "mun/*"), want);
  };
  await left(done, false);
  await left(open, true);
});

test("the title comes from what you asked, in the style of your repo", () => {
  const files = ["src/a.js"];
  const t = (ask, more = {}) => titleFor({ ask, files, ...more });
  assert.equal(t("Can you fix the redirect with a query string? The test is in test/a.js."), "Fix the redirect with a query string");
  assert.equal(t("hey, could you please add a --json flag to the CLI.\nIt should print one line."), "Add a --json flag to the CLI");
  assert.equal(t("Bump v1.2.3 of e.g. the parser"), "Bump v1.2.3 of e.g. the parser");
  assert.equal(t("@index.html add an Undo button next to @src/a.js"), "Add an Undo button next to src/a.js");
  assert.equal(t("bump @trpc/server"), "Bump @trpc/server");
  assert.ok(t("make " + "very ".repeat(40) + "long").length <= 72);
  const subjects = ["fix(cli): one", "feat: two", "docs: three", "Merge things"];
  assert.equal(t("Fix the redirect", { subjects }), "fix: the redirect");
  assert.equal(t("Fix login", { subjects }), "fix: fix login");
  assert.equal(t("Add JSON output", { subjects }), "feat: add JSON output");
  assert.equal(t("Explain the flags", { subjects, files: ["README.md"] }), "docs: explain the flags");
  assert.equal(t("fix: keep the port", { subjects }), "fix: keep the port");
  assert.equal(t(""), "Change a.js");
  assert.equal(t("Put the year first in the dates"), "Put the year first in the dates");
});
