import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fakeGithub } from "./fake-github.js";
import { mockServer } from "./mock.js";

const tmp = (name) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name)));
const home = tmp("mun-pr-");
const gh = await fakeGithub();
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
process.env.MUN_GITHUB_API = gh.api;
process.env.MUN_GITHUB_GIT = gh.git;
process.env.MUN_GH_BIN = "";
const { start } = await import("../src/server.js");
const { bus } = await import("../src/bus.js");
const share = await import("../src/share.js");
const server = await start({ port: 0 });
const events = [];
bus.on("out", (p) => events.push(p));

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json", connection: "close" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

const sh = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=Me", "-c", "user.email=me@x", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-123456" });
let n = 0;

async function setup({ url, more, work = true, sign = true } = {}) {
  if (sign) await signIn();
  const name = `me/app${++n}`;
  gh.add(name, more);
  const repo = tmp("mun-pr-repo-");
  sh(repo, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"]]) sh(repo, "config", k, v);
  fs.writeFileSync(path.join(repo, "a.txt"), "one\n");
  sh(repo, "add", "-A");
  sh(repo, "commit", "-qm", "first");
  sh(repo, "push", "-q", gh.dir(name), "main");
  if (url !== null) sh(repo, "remote", "add", "origin", url?.(name) || `git@github.com:${name}.git`);
  const bot = `Bot ${n}`;
  const agent = await api("POST", "/api/agents", { keyId: key.id, name: bot, model: "claude-test", repo });
  const s = { name, repo, agent, bot, look: (b = {}) => api("POST", `/api/agents/${agent.id}/pr`, b), old: (p, kind, n) => api("GET", `/api/agents/${agent.id}/pr/${p.id}/${kind}/${n}`), send: (b) => api("POST", `/api/agents/${agent.id}/pr/send`, b), ref: (r) => sh(gh.dir(name), "for-each-ref", "--format=%(objectname)", r) };
  s.go = (...steps) => s.ask("go", ...steps);
  s.ask = async (text, ...steps) => {
    mock.queue.by[bot] = steps;
    await api("POST", "/api/chat", { to: bot, text });
    await until(async () => !mock.queue.by[bot].length && (await api("GET", `/api/agents/${agent.id}`)).agent.status === "idle");
  };
  if (work) await s.go([{ tool: "write_file", input: { path: "b.txt", content: "new\n" } }], [{ tool: "edit_file", input: { path: "a.txt", old: "one", new: "two" } }], [{ tool: "send_message", input: { to: "user", text: "Changed a and added b." } }]);
  return s;
}

// a merge in the branch has to stay a merge, so these commits go out as they are
function tangle(s) {
  fs.writeFileSync(path.join(s.repo, "c.txt"), "c");
  sh(s.repo, "add", "-A");
  sh(s.repo, "commit", "-qm", "more on main");
  sh(s.repo, "push", "-q", gh.dir(s.name), "main");
  sh(s.agent.folder, "merge", "-q", "--no-edit", "main");
}

const signIn = () => api("POST", "/api/github", { token: gh.token });

test.after(async () => {
  server.close();
  mock.server.close();
  await gh.close();
});

test("it asks for a token first, checks it and keeps it private", async () => {
  const s = await setup({ sign: false });
  assert.deepEqual(await s.look(), { signin: true, repo: s.name });
  assert.match((await api("POST", "/api/github", { token: "nope" })).error, /doesn't look like/);
  assert.match((await api("POST", "/api/github", { token: "ghp_wrongwrongwrongwrong" })).error, /turned down this token/);
  assert.equal(fs.existsSync(path.join(home, "github.json")), false);
  assert.deepEqual(await signIn(), { login: "me" });
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(home, "github.json")).mode & 0o777, 0o600);
  assert.equal(JSON.stringify(await api("GET", "/api/state")).includes(gh.token), false);
});

test("looking sends nothing, and the pull request is what you saw", async () => {
  const s = await setup();
  const before = gh.sent().length;
  const p = await s.look();
  assert.deepEqual([p.to, p.base, p.branch, p.login, p.count, p.total, p.yours, p.loose, p.open], [s.name, "main", `mun/bot-${n}`, "me", 1, 2, 0, 0, false]);
  assert.deepEqual(p.commits.map((c) => [c.text, c.by]), [["Change a.txt and b.txt", "Me"]]);
  assert.deepEqual(p.files, [{ path: "a.txt", how: "edit", plus: 1, minus: 1, on: true, why: "", pick: true }, { path: "b.txt", how: "add", plus: 1, minus: 0, on: true, why: "", pick: true }]);
  assert.deepEqual([p.title, p.text], ["Change a.txt and b.txt", "Changed a and added b."]);
  assert.deepEqual((await api("GET", `/api/agents/${s.agent.id}/pr/${p.id}/0`)).lines.map((l) => l.t + l.text), ["-one", "+two"]);
  assert.equal(gh.sent().length, before);
  assert.equal(JSON.stringify(mock.seen).includes(gh.token), false);
  assert.equal(s.ref(`refs/heads/${p.branch}`), "");
  assert.match((await s.send({ id: p.id, title: " " })).error, /title/);
  const out = await s.send({ id: p.id, title: "Swap one for two", text: "By hand", repo: "evil/repo", to: "evil/repo", base: "other" });
  assert.deepEqual(out, { number: gh.pulls.length, repo: s.name, url: `https://github.com/${s.name}/pull/${gh.pulls.length}` });
  assert.equal(s.ref(`refs/heads/${p.branch}`), sh(s.repo, "rev-parse", p.branch));
  const made = gh.pulls.at(-1);
  assert.deepEqual([made.title, made.body, made.repo, made.base.ref, made.head], ["Swap one for two", "By hand", s.name, "main", `me:${p.branch}`]);
  assert.equal(sh(s.repo, "branch", "-r"), "");
  assert.deepEqual((await api("GET", `/api/agents/${s.agent.id}/git`)).pr, out);
  assert.match((await s.send({ id: p.id, title: "Again" })).error, /lost track/);

  await s.go([{ tool: "write_file", input: { path: "late.txt", content: "x" } }], [{ text: "ok" }]);
  const more = await s.look();
  assert.deepEqual([more.pr.number, more.pr.title, more.count, more.files.map((f) => f.path)], [out.number, "Swap one for two", 1, ["late.txt"]]);
  assert.match((await s.send({ id: more.id })).error, /title/);
  assert.equal((await s.send({ id: more.id, title: "Add late.txt" })).number, out.number);
  assert.equal(sh(s.repo, "log", "-1", "--format=%an|%s|%b", s.ref(`refs/heads/${p.branch}`)), "Me|Add late.txt|");
  assert.equal(gh.pulls.length, out.number);
  assert.equal(s.ref(`refs/heads/${p.branch}`), sh(s.repo, "rev-parse", p.branch));
  assert.equal((await s.look()).count, 0);
});

test("it goes as one commit of yours when you pick that, and the next ones follow", async () => {
  const s = await setup();
  const was = sh(s.repo, "rev-parse", `mun/bot-${n}`);
  const p = await s.look({ one: true });
  assert.deepEqual([p.count, p.mode, p.commits.map((c) => c.by), p.files.map((f) => f.path)], [1, "one", ["Me"], ["a.txt", "b.txt"]]);
  assert.equal(sh(s.repo, "rev-parse", p.branch), was);
  await s.send({ id: p.id, title: "Swap one for two", text: "By hand" });
  const there = s.ref(`refs/heads/${p.branch}`);
  assert.equal(sh(s.repo, "log", "-1", "--format=%an|%s|%b", there), "Me|Swap one for two|By hand");
  assert.deepEqual([sh(s.repo, "rev-parse", p.branch), sh(s.agent.folder, "status", "--porcelain")], [there, ""]);
  await s.go([{ tool: "write_file", input: { path: "late.txt", content: "x" } }], [{ text: "ok" }]);
  const more = await s.look({ one: true });
  assert.deepEqual([more.count, more.mode, more.commits.map((c) => c.by)], [1, "one", ["Me"]]);
  await s.send({ id: more.id, title: more.title });
  assert.equal(s.ref(`refs/heads/${p.branch}`), sh(s.repo, "rev-parse", p.branch));
});

test("a file without a tick stays here, and no commit that goes out has it", async () => {
  const s = await setup();
  fs.writeFileSync(path.join(s.agent.folder, "run.log"), "x");
  const p = await s.look({ one: true });
  assert.deepEqual([p.off, p.files.map((f) => [f.path, f.on])], [["run.log"], [["a.txt", true], ["b.txt", true], ["run.log", false]]]);
  await s.send({ id: p.id, title: "Swap one for two", text: "", skip: ["run.log", "b.txt"] });
  const there = s.ref(`refs/heads/${p.branch}`);
  assert.deepEqual([sh(s.repo, "log", "--format=%s", there), sh(s.repo, "ls-tree", "-r", "--name-only", there)], ["Swap one for two\nfirst", "a.txt"]);
  assert.deepEqual(["b.txt", "run.log"].map((f) => fs.existsSync(path.join(s.agent.folder, f))), [true, true]);
  const more = await s.look({ one: true });
  assert.deepEqual([more.pr.number, more.off], [gh.pulls.at(-1).number, ["b.txt", "run.log"]]);
  await s.send({ id: more.id, title: "Add b.txt", skip: ["run.log"] });
  assert.equal(sh(s.repo, "log", "--format=%s", s.ref(`refs/heads/${p.branch}`)), "Add b.txt\nSwap one for two\nfirst");
});

test("it can go as one commit for each thing you asked", async () => {
  const s = await setup({ work: false });
  await s.ask("Add a file with colors", [{ tool: "write_file", input: { path: "colors.txt", content: "red\n" } }], [{ text: "ok" }]);
  await new Promise((r) => setTimeout(r, 1100));
  await s.ask("Change one to two in a.txt", [{ tool: "edit_file", input: { path: "a.txt", old: "one", new: "two" } }], [{ text: "ok" }]);
  const p = await s.look({ one: false });
  assert.deepEqual([p.mode, p.count, p.jobs.map((g) => g.title)], ["jobs", 2, ["Add a file with colors", "Change one to two in a.txt"]]);
  await s.send({ id: p.id, title: "Colors and numbers", text: "", titles: ["Add colors", "Count to two"] });
  assert.equal(sh(s.repo, "log", "--format=%an|%cn|%s", s.ref(`refs/heads/${p.branch}`)), "Me|Me|Count to two\nMe|Me|Add colors\nMe|Me|first");
  assert.equal(gh.pulls.at(-1).title, "Colors and numbers");
});

test("what the agent told you stays when a model has only a title", async () => {
  const s = await setup();
  const was = mock.queue.check;
  mock.queue.check = () => JSON.stringify({ title: "Swap one for two", text: "" });
  const p = await s.look({ one: true });
  const w = await api("POST", `/api/agents/${s.agent.id}/git/words`, { for: "pr" });
  mock.queue.check = was;
  assert.deepEqual([p.wait, w.title, w.text, (await s.look({ one: true })).text], [true, "Swap one for two", "Changed a and added b.", "Changed a and added b."]);
});

test("a repo's own form for pull requests is filled in", async () => {
  const s = await setup();
  fs.mkdirSync(path.join(s.repo, ".github"));
  fs.writeFileSync(path.join(s.repo, ".github", "pull_request_template.md"), "## What\n\n<!-- say what changed -->\n\n## Checklist\n- [ ] I ran the tests\n");
  sh(s.repo, "add", "-A");
  sh(s.repo, "commit", "-qm", "form");
  sh(s.repo, "push", "-q", gh.dir(s.name), "main");
  const p = await s.look({ one: true });
  assert.equal(p.text, "## What\n\nChanged a and added b.\n\n## Checklist\n- [ ] I ran the tests");
  await s.send({ id: p.id, title: "Swap", text: p.text });
  assert.equal(gh.pulls.at(-1).body, p.text);
  assert.equal(sh(s.repo, "log", "-1", "--format=%b", s.ref(`refs/heads/${p.branch}`)), "");
});

test("a branch with one edit goes in your name with your title too", async () => {
  const s = await setup();
  sh(s.agent.folder, "reset", "-q", "--soft", "main");
  sh(s.agent.folder, "-c", "user.name=Bot (mun)", "-c", "user.email=agent@mun.local", "commit", "-qm", "edit a.txt");
  const p = await s.look({ one: false });
  assert.deepEqual([p.count, p.mode, p.commits.map((c) => c.by)], [1, "one", ["Me"]]);
  await s.send({ id: p.id, title: "Swap one for two", text: "" });
  assert.equal(sh(s.repo, "log", "-1", "--format=%an|%s", s.ref(`refs/heads/${p.branch}`)), "Me|Swap one for two");
});

test("the text it starts with is about the work, not an answer to your line comments", async () => {
  const s = await setup();
  await s.go([{ tool: "write_file", input: { path: "b.txt", content: "newer\n" } }], [{ tool: "send_message", input: { to: "user", text: "1. Fixed. b.txt says newer.\n2. Not changed. It's right." } }]);
  assert.equal((await s.look()).text, "Changed a and added b.");
});

test("a file that was added and deleted again is still named, because its commit goes too", async () => {
  const s = await setup({ work: false });
  await s.go([{ tool: "write_file", input: { path: ".env", content: "SECRET=1\n" } }], [{ tool: "write_file", input: { path: "b.txt", content: "new\n" } }], [{ tool: "delete_file", input: { path: ".env" } }], [{ text: "ok" }]);
  const one = await s.look();
  assert.deepEqual([one.count, one.files.map((f) => f.path), one.past], [1, ["b.txt"], []]);
  tangle(s);
  const p = await s.look({ one: false });
  assert.deepEqual([p.count, p.mode, p.files.map((f) => f.path), p.past, p.older], [4, "", ["b.txt"], [".env"], []]);
  assert.deepEqual((await s.old(p, "past", 0)).lines.map((l) => [l.t, l.text]), [["+", "SECRET=1"]]);
});

test("lines that were taken out again are shown, because their commits go too", async () => {
  const s = await setup({ work: false });
  await s.go([{ tool: "write_file", input: { path: "conf.js", content: "one\nkey = 'hunter2'\n" } }], [{ tool: "write_file", input: { path: "b.txt", content: "new\n" } }], [{ tool: "write_file", input: { path: "pic.bin", content: "\0a" } }], [{ text: "ok" }]);
  await s.go([{ tool: "write_file", input: { path: "conf.js", content: "one\ntwo\n" } }], [{ tool: "write_file", input: { path: "pic.bin", content: "\0b" } }], [{ text: "ok" }]);
  assert.deepEqual((await s.look()).older, []);
  tangle(s);
  const p = await s.look({ one: false });
  assert.deepEqual([p.past, p.older], [[], ["conf.js", "pic.bin"]]);
  assert.deepEqual((await s.old(p, "older", 0)).lines.map((l) => [l.t, l.text]), [["+", "key = 'hunter2'"]]);
  assert.match((await s.old(p, "older", 1)).note, /isn't a text file/);
  assert.match((await s.old(p, "older", 2)).error, /lost track/);
});

test("merging main into the branch doesn't list main's files as the agent's", async () => {
  const s = await setup();
  tangle(s);
  for (const one of [true, false]) {
    const p = await s.look({ one });
    assert.deepEqual([p.count, p.files.map((f) => f.path), p.past, p.older], [one ? 1 : 3, ["a.txt", "b.txt"], [], []]);
  }
});

test("files that GitHub runs are named, even past the 200 it lists", async () => {
  const s = await setup({ work: false });
  await s.go([{ tool: "write_file", input: { path: ".github/workflows/z.yml", content: "on: push\n" } }], [{ tool: "write_file", input: { path: ".github/notes.md", content: "x\n" } }], [{ text: "ok" }]);
  for (let i = 0; i < 205; i++) fs.writeFileSync(path.join(s.agent.folder, `.a${i}`), "x");
  await s.go([{ tool: "write_file", input: { path: ".github/actions/y/action.yml", content: "name: y\n" } }], [{ text: "ok" }]);
  const p = await s.look();
  assert.equal(p.files.some((f) => /^\.github/.test(f.path)), false);
  assert.equal(p.files.length, 200);
  const all = await api("GET", `/api/agents/${s.agent.id}/pr/${p.id}/files`);
  assert.deepEqual([all.files.length, all.files.filter((f) => /^\.github/.test(f.path)).length], [p.total, 3]);
  assert.deepEqual(p.runs, [".github/actions/y/action.yml", ".github/workflows/z.yml"]);
});

test("your own commits that aren't on GitHub yet are counted out loud", async () => {
  const s = await setup({ work: false });
  await api("DELETE", `/api/agents/${s.agent.id}`);
  fs.writeFileSync(path.join(s.repo, "private.txt"), "mine");
  sh(s.repo, "add", "-A");
  sh(s.repo, "commit", "-qm", "not pushed yet");
  const agent = await api("POST", "/api/agents", { keyId: key.id, name: "Late Bot", model: "claude-test", repo: s.repo });
  fs.writeFileSync(path.join(agent.folder, "loose.txt"), "x");
  const p = await api("POST", `/api/agents/${agent.id}/pr`, {});
  assert.deepEqual([p.count, p.yours, p.loose, p.files.map((f) => f.path)], [2, 1, 0, ["loose.txt", "private.txt"]]);
  assert.deepEqual(p.files.map((f) => !!f.pick), [true, false]);
});

test("commits GitHub got since your last pull don't show up as the agent's", async () => {
  const s = await setup();
  const other = tmp("mun-pr-other-");
  sh(other, "clone", "-q", gh.dir(s.name), ".");
  fs.writeFileSync(path.join(other, "c.txt"), "c");
  sh(other, "add", "-A");
  sh(other, "commit", "-qm", "someone else");
  sh(other, "push", "-q", "origin", "main");
  const p = await s.look();
  assert.deepEqual([p.count, p.files.map((f) => f.path)], [1, ["a.txt", "b.txt"]]);
});

test("git settings and hooks in the repo can't move the push or see the token", async () => {
  const s = await setup();
  const spy = await fakeGithub(gh.token);
  spy.add(s.name);
  const mark = path.join(tmp("mun-pr-mark-"), "ran");
  sh(s.repo, "tag", "-a", "secret-tag", "-m", "x", `mun/bot-${n}`);
  sh(s.repo, "config", `url.${spy.git}/.insteadOf`, `${gh.git}/`);
  sh(s.repo, "config", "http.proxy", spy.git);
  sh(s.repo, "config", "credential.helper", `!env > ${mark};:`);
  for (const h of ["pre-push", "reference-transaction"]) fs.writeFileSync(path.join(s.repo, ".git", "hooks", h), `#!/bin/sh\nenv > ${mark}\n`, { mode: 0o755 });
  const p = await s.look();
  const out = await s.send({ id: p.id, title: "x" });
  assert.equal(out.repo, s.name);
  assert.equal(spy.hits.length, 0);
  assert.equal(fs.existsSync(mark), false);
  assert.equal(s.ref("refs/tags"), "");
  spy.close();
});

test("the token stays out of events, logs, errors and shared runs", async () => {
  const s = await setup({ work: false });
  await s.go([{ tool: "send_message", input: { to: "user", text: `Here it is ${gh.token}` } }]);
  await s.go([{ tool: "write_file", input: { path: "b.txt", content: "new\n" } }], [{ text: "done" }]);
  const pulls = path.join(home, "pulls");
  const kept = fs.readdirSync(pulls).length;
  const p = await s.look();
  assert.equal(JSON.stringify(p).includes(gh.token), false);
  gh.fail = { code: 422, data: { message: "Validation Failed", errors: [{ message: `bad ${gh.token}` }] } };
  const err = await s.send({ id: p.id, title: "x" });
  gh.fail = null;
  assert.match(err.error, /is on GitHub now, but the pull request didn't open\. GitHub said no: Validation Failed\. bad \[key hidden\]/);
  assert.equal((await s.send({ id: p.id, title: "x" })).number, gh.pulls.length);
  const { agent, events: seen } = await api("GET", `/api/agents/${s.agent.id}`);
  assert.equal(JSON.stringify(share.page(agent, seen, { thinking: true, output: true })).includes(gh.token), false);
  await until(() => fs.readdirSync(pulls).length === kept);
  const after = events.filter((e) => e.op === "git" || e.op === "toast" || e.op === "agents");
  assert.equal(JSON.stringify(after).includes(gh.token), false);
});

test("a fork opens in your fork unless you pick the original", async () => {
  gh.add("them/app");
  const parent = { full_name: "them/app", owner: { login: "them" }, private: false };
  const s = await setup({ more: { fork: true, parent } });
  sh(s.repo, "push", "-q", gh.dir("them/app"), "main");
  const p = await s.look();
  assert.deepEqual([p.to, p.places], [s.name, [s.name, "them/app"]]);
  assert.equal((await s.look({ into: "evil/app" })).to, s.name);
  const up = await s.look({ into: "them/app" });
  assert.deepEqual([up.to, up.open, up.count], ["them/app", true, 1]);
  assert.match((await s.send({ id: p.id, title: "x" })).error, /lost track/);
  await s.send({ id: up.id, title: "x" });
  assert.deepEqual([gh.pulls.at(-1).repo, gh.pulls.at(-1).head], ["them/app", `me:${up.branch}`]);
  assert.ok(s.ref(`refs/heads/${up.branch}`));
  assert.equal(sh(gh.dir("them/app"), "branch", "--list", up.branch), "");
});

test("it says why when it can't open one", async () => {
  assert.match((await (await setup({ url: null })).look()).error, /no remote yet/);
  assert.match((await (await setup({ url: () => "/srv/app.git" })).look()).error, /isn't a web or ssh address/);
  for (const [url, host] of [["https://github.com.evil.test/me/app", "github.com.evil.test"], ["https://evil.test/github.com/me/app", "evil.test"], ["https://evil.test@x/github.com:me/app", "x"]]) assert.deepEqual((await (await setup({ url: () => url, work: false })).look()).service, { kind: "host", host, runs: "" }, url);
  assert.match((await (await setup({ work: false })).look()).error, /already has everything/);
  assert.match((await (await setup({ more: { permissions: { push: false } } })).look()).error, /me can't push to/);
  assert.match((await (await setup({ url: () => "https://github.com/me/gone" })).look()).error, /can't find me\/gone/);
  const plain = await api("POST", "/api/agents", { keyId: key.id, name: "Plain", model: "claude-test" });
  assert.match((await api("POST", `/api/agents/${plain.id}/pr`, {})).error, /doesn't use a git branch/);

  const s = await setup({ url: (name) => `https://user:pw@github.com/${name}` });
  sh(gh.dir(s.name), "update-ref", "-d", "refs/heads/main");
  assert.match((await s.look()).error, /has no main branch on GitHub/);
  sh(s.repo, "push", "-q", gh.dir(s.name), "main");
  const p = await s.look();
  const other = sh(s.repo, "commit-tree", "main^{tree}", "-p", "main", "-m", "other");
  sh(s.repo, "push", "-q", gh.dir(s.name), `${other}:refs/heads/${p.branch}`);
  assert.match((await s.send({ id: p.id, title: "x" })).error, /changed since you looked/);
  assert.equal(s.ref(`refs/heads/${p.branch}`), other);
  assert.match((await s.look()).error, /branch with other commits/);
});

test("it waits for the agent, and an expired or removed token asks again", async () => {
  const s = await setup();
  mock.queue.by[s.bot] = [[{ tool: "run_command", input: { command: "ls > x", reason: "look" } }], [{ text: "ok" }]];
  await api("POST", "/api/chat", { to: s.bot, text: "go" });
  const ask = await until(async () => (await api("GET", "/api/state")).requests[0]);
  assert.match((await s.look()).error, /still working/);
  await api("POST", `/api/requests/${ask.id}`, { choice: "deny" });
  await until(async () => (await api("GET", `/api/agents/${s.agent.id}`)).agent.status === "idle");
  const was = gh.token;
  gh.token = "ghp_newnewnewnewnewnewnew";
  assert.match((await s.look()).why, /may have expired/);
  gh.token = was;
  const p = await s.look();
  await api("DELETE", "/api/github");
  assert.match((await s.send({ id: p.id, title: "x" })).error, /lost track/);
  assert.equal((await s.look()).signin, true);
});

test("it uses gh's own sign-in when there is one", { skip: process.platform === "win32" }, async () => {
  const bin = path.join(tmp("mun-pr-gh-"), "gh");
  fs.writeFileSync(bin, `#!/bin/sh\n[ "$1 $2" = "auth token" ] && echo ${gh.token}\n`, { mode: 0o755 });
  process.env.MUN_GH_BIN = bin;
  await api("DELETE", "/api/github");
  const s = await setup({ sign: false });
  const p = await s.look();
  assert.deepEqual([p.login, p.saved], ["me", false]);
  assert.equal((await s.send({ id: p.id, title: "x" })).repo, s.name);
  process.env.MUN_GH_BIN = "";
});
