import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "./mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-merge-")));
const mock = await mockServer();
process.env.MUN_HOME = path.join(top, ".mun");
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
process.env.MUN_TEST_EARLY = "0";
const { start } = await import("../src/server.js");
const fix = await import("../src/merge/fix.js");
const env = await import("../src/env.js");
const agents = await import("../src/agent.js");
const store = await import("../src/store.js");
const { addEvent } = await import("../src/agent/runners.js");
const server = await start({ port: 0 });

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

const sh = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=Me", "-c", "user.email=me@x", "-c", "core.autocrlf=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const read = (dir, f) => fs.readFileSync(path.join(dir, f), "utf8");
const put = (dir, files) => {
  for (const [f, text] of Object.entries(files)) {
    const full = path.join(dir, f);
    if (text === null) fs.rmSync(full);
    else (fs.mkdirSync(path.dirname(full), { recursive: true }), fs.writeFileSync(full, text));
  }
};
const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-123456" });
let n = 0;

async function setup(first, ada, me, more = {}) {
  const repo = path.join(top, `repo${++n}`);
  fs.mkdirSync(repo);
  sh(repo, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"], ["core.autocrlf", "false"]]) sh(repo, "config", k, v);
  put(repo, first);
  sh(repo, "add", "-A");
  sh(repo, "commit", "-qm", "first");
  const a = await api("POST", "/api/agents", { keyId: key.id, name: `Ada ${n}`, model: "claude-test", repo, ...more });
  put(a.folder, ada);
  sh(a.folder, "add", "-A");
  sh(a.folder, "commit", "-qm", "ada's work");
  put(repo, me);
  sh(repo, "add", "-A");
  sh(repo, "commit", "-qm", "my work");
  return { repo, a, id: a.id, begin: (b = {}) => api("POST", `/api/agents/${a.id}/git/fix`, b) };
}

const said = (...conflicts) => [{ text: JSON.stringify({ conflicts: conflicts.map((c, i) => ({ n: i + 1, a: "one thing", b: "another", text: "", why: "Both stay.", ...c })) }) }];
const calm = async (id) => {
  let s;
  await until(async () => ((s = await api("GET", `/api/merges/${id}`)), s.merge.status === "open")).catch(async (err) => {
    throw new Error(`${err.message}: ${JSON.stringify([s.merge, (await api("GET", `/api/merges/${id}/events`)).events.slice(-6)])}`);
  });
  return s;
};
const post = (id, what, b = {}) => api("POST", `/api/merges/${id}/${what}`, b);
const box = (id, at = "") => until(async () => ((g) => !g.checking && g)(await api("GET", `/api/agents/${id}/git${at}`)));
const keep = async (id) => {
  const { files } = await api("GET", `/api/merges/${id}`);
  for (const f of files) for (const c of f.clashes || []) if (c.doubt) await post(id, "pick", { file: f.path, n: c.n, pick: c.pick });
  return post(id, "keep");
};
const ten = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`);
const doc = (more = {}) => ten.map((l, i) => more[i + 1] ?? l).join("\n") + "\n";

test.after(() => {
  server.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 });
});

test("a clash gets fixed on a copy, and nothing of yours moves until you merge", async () => {
  const s = await setup({ "a.txt": doc() }, { "a.txt": doc({ 3: "ada 3", 8: "ada 8" }) }, { "a.txt": doc({ 3: "me 3", 10: "me 10" }) });
  const was = [sh(s.repo, "rev-parse", "main"), sh(s.repo, "rev-parse", s.a.git.branch)];
  mock.queue.anthropic = [said({ take: "mix", text: "ada 3 and me 3" }), said({ take: "mix", text: "ada 3 and me 3", why: "Put both on one line." })];
  const [m, again] = await Promise.all([s.begin(), s.begin()]);
  assert.equal(m.error, undefined);
  assert.equal(again.id, m.id);
  const got = await calm(m.id);
  assert.equal(got.merge.why, "");
  const [c] = got.files[0].clashes;
  assert.deepEqual([c.mine, c.start, c.theirs, c.now, c.why, c.by], ["ada 3\n", "line 3\n", "me 3\n", "ada 3 and me 3\n", "Put both on one line.", s.a.name]);
  assert.deepEqual([c.facts.how, c.facts.lost.mine, c.facts.lost.theirs], ["mix", ["ada 3\n"], ["me 3\n"]]);
  assert.deepEqual([sh(s.repo, "rev-parse", "main"), sh(s.repo, "rev-parse", s.a.git.branch)], was);
  assert.equal(read(s.a.folder, "a.txt"), doc({ 3: "ada 3", 8: "ada 8" }));
  const done = await keep(m.id);
  assert.deepEqual([done.status, done.merged], ["done", true]);
  const want = doc({ 3: "ada 3 and me 3", 8: "ada 8", 10: "me 10" });
  assert.equal(read(s.repo, "a.txt"), want);
  assert.equal(read(s.a.folder, "a.txt"), want);
  assert.equal(sh(s.repo, "log", "--format=%ae", `${was[0]}..main`), "me@x");
  assert.equal(sh(s.repo, "rev-parse", s.a.git.branch), sh(s.repo, "rev-parse", "main"));
  assert.equal(fs.existsSync(path.join(top, ".mun", "merges", m.id)), false);
});

test("with All Commits picked, a merge with conflicts keeps every commit", async () => {
  await api("PATCH", "/api/settings", { merge: "all" });
  const s = await setup({ "a.txt": doc() }, { "a.txt": doc({ 3: "ada 3" }) }, { "a.txt": doc({ 3: "me 3" }) });
  const was = sh(s.repo, "rev-parse", s.a.git.branch);
  mock.queue.anthropic = [said({ take: "A then B" })];
  const { merge: m } = await calm((await s.begin()).id);
  assert.equal((await keep(m.id)).merged, true);
  assert.equal(sh(s.repo, "merge-base", "--is-ancestor", was, "main"), "");
  await api("PATCH", "/api/settings", { merge: "one" });
});

test("what the model isn't sure about waits for you, and your own lines win", async () => {
  const s = await setup({ "a.txt": doc() }, { "a.txt": doc({ 2: "v 2.0", 8: "ada 8" }) }, { "a.txt": doc({ 2: "v 3.0", 8: "me 8" }) });
  mock.queue.anthropic = [said({ take: "unsure", why: "Two versions." }, { take: "A then B" })];
  const { merge: m, files } = await calm((await s.begin()).id);
  assert.deepEqual([m.left, m.total, files[0].clashes.map((c) => c.now)], [2, 2, [null, "ada 8\nme 8\n"]]);
  assert.match((await post(m.id, "keep")).error, /Pick what to keep/);
  assert.match((await post(m.id, "pick", { file: "a.txt", n: 1, pick: "own", text: "<<<<<<< a\nv 4\n" })).error, /conflict marks/);
  assert.equal((await post(m.id, "pick", { file: "a.txt", n: 1, pick: "own", text: "v 4" })).left, 1);
  await post(m.id, "pick", { file: "a.txt", n: 2, pick: "theirs" });
  assert.equal((await keep(m.id)).merged, true);
  assert.equal(read(s.repo, "a.txt"), doc({ 2: "v 4", 8: "me 8" }));
});

test("a file one side deleted, a picture, a lock file and two new names are never settled for you", async () => {
  const png = (n) => Buffer.from([137, 80, 78, 71, 0, n]);
  const first = { "old.txt": doc(), "pic.png": png(1), "package-lock.json": '{"a":1}\n', "name.txt": doc({ 1: "a name" }) };
  const s = await setup(first, { "old.txt": null, "pic.png": png(2), "package-lock.json": '{"a":2}\n', "name.txt": null, "ada.txt": doc({ 1: "a name" }) }, { "old.txt": doc({ 4: "me" }), "pic.png": png(3), "package-lock.json": '{"a":3}\n', "name.txt": null, "me.txt": doc({ 1: "a name" }) });
  const before = mock.seen.length;
  const { merge: m, files } = await calm((await s.begin()).id);
  assert.equal(mock.seen.length, before);
  assert.deepEqual(files.map((f) => [f.path, f.kind, f.pick]), [["name.txt", "name", ""], ["old.txt", "gone", ""], ["package-lock.json", "made", ""], ["pic.png", "binary", ""]]);
  assert.match(files[3].mine.image, /^data:image\/png;base64,/);
  assert.equal(m.left, 4);
  for (const [file, pick] of [["name.txt", "theirs"], ["old.txt", "mine"], ["package-lock.json", "theirs"], ["pic.png", "mine"]]) assert.equal((await post(m.id, "pick", { file, pick })).error, undefined);
  assert.equal((await keep(m.id)).merged, true);
  assert.deepEqual(fs.readdirSync(s.repo).filter((f) => f !== ".git").sort(), ["me.txt", "package-lock.json", "pic.png"]);
  assert.deepEqual([fs.readFileSync(path.join(s.repo, "pic.png")), read(s.repo, "package-lock.json")], [png(2), '{"a":3}\n']);
});

test("a file added to a folder the other side moved asks where it goes", async () => {
  const first = Object.fromEntries([1, 2, 3].map((i) => [`lib/${i}.txt`, doc({ 1: `file ${i}` })]));
  const moved = Object.fromEntries([1, 2, 3].flatMap((i) => [[`lib/${i}.txt`, null], [`src/${i}.txt`, doc({ 1: `file ${i}` })]]));
  const s = await setup(first, { "lib/new.txt": "new\n" }, moved);
  const { merge: m, files } = await calm((await s.begin()).id);
  assert.deepEqual([files[0].kind, files[0].by, files[0].to], ["place", "mine", { mine: "lib/new.txt", theirs: "src/new.txt" }]);
  await post(m.id, "pick", { file: "lib/new.txt", pick: "theirs" });
  assert.equal((await keep(m.id)).merged, true);
  assert.deepEqual([fs.existsSync(path.join(s.repo, "lib", "new.txt")), read(s.repo, "src/new.txt")], [false, "new\n"]);
});

test("files with windows line ends and no line break at the end keep them", async () => {
  const crlf = (more) => doc(more).replaceAll("\n", "\r\n");
  const s = await setup({ "w.txt": crlf(), "e.txt": "one\ntwo" }, { "w.txt": crlf({ 5: "ada" }), "e.txt": "one\nada" }, { "w.txt": crlf({ 5: "me" }), "e.txt": "one\nme" });
  mock.queue.anthropic = [said({ take: "B then A" }), said({ take: "B then A" })];
  const { merge: m } = await calm((await s.begin()).id);
  await keep(m.id);
  assert.equal(read(s.repo, "w.txt"), crlf({ 5: "me\nada" }));
  assert.equal(read(s.repo, "e.txt"), "one\nme\nada");
});

test("getting main's newer commits needs no fixing when nothing clashes, and main stays put", async () => {
  const s = await setup({ "a.txt": doc() }, { "a.txt": doc({ 1: "ada" }) }, { "a.txt": doc({ 10: "me" }) });
  const git = () => box(s.id);
  const g = await git();
  assert.deepEqual([g.ahead, g.behind, g.clash], [1, 1, []]);
  const main = sh(s.repo, "rev-parse", "main");
  const m = await s.begin({ how: "update" });
  assert.deepEqual([m.status, m.how], ["done", "update"]);
  assert.equal(read(s.a.folder, "a.txt"), doc({ 1: "ada", 10: "me" }));
  assert.equal(sh(s.repo, "rev-parse", "main"), main);
  assert.equal((await git()).behind, 0);
  assert.equal(sh(s.repo, "log", "-1", "--format=%an <%ae>", s.a.git.branch), `${s.a.name} (mun) <agent@mun.local>`);
});

test("the git box says which files clash before you press anything", async () => {
  const s = await setup({ "a.txt": doc(), "b.txt": doc() }, { "a.txt": doc({ 1: "ada" }), "b.txt": doc({ 1: "x" }) }, { "a.txt": doc({ 1: "me" }) });
  const before = sh(s.repo, "for-each-ref");
  assert.deepEqual((await box(s.id)).clash, ["a.txt"]);
  assert.equal(sh(s.repo, "for-each-ref"), before);
  assert.match((await api("POST", `/api/agents/${s.id}/git/merge`, {})).error, /Press Fix Conflicts/);
  mock.queue.anthropic = [said({ take: "unsure" })];
  const { merge: m } = await calm((await s.begin()).id);
  assert.equal((await box(s.id)).fix.id, m.id);
  assert.equal((await s.begin()).id, m.id);
  await post(m.id, "drop");
  assert.deepEqual((await box(s.id)).clash, ["a.txt"]);
  assert.deepEqual([read(s.a.folder, "a.txt"), read(s.repo, "a.txt")], [doc({ 1: "ada" }), doc({ 1: "me" })]);
});

test("a slow look from before Fix Conflicts doesn't hide the fix, or show one that's gone", async (t) => {
  const s = await setup({ "a.txt": doc() }, { "a.txt": doc({ 1: "ada" }) }, { "a.txt": doc({ 1: "me" }) });
  await api("POST", "/api/agents", { keyId: key.id, name: `Bo ${++n}`, model: "claude-test", repo: s.repo });
  const real = globalThis.setTimeout;
  t.after(() => (globalThis.setTimeout = real));
  const slow = async () => {
    globalThis.setTimeout = (fn, ms, ...more) => real(fn, ms === 1000 ? 0 : ms, ...more);
    assert.equal((await api("GET", `/api/agents/${s.id}/git`)).checking, true);
    globalThis.setTimeout = real;
    await new Promise((done) => real(done, 1000));
  };
  await slow();
  mock.queue.anthropic = [said({ take: "unsure" })];
  const { merge: m } = await calm((await s.begin()).id);
  assert.equal((await box(s.id)).fix?.id, m.id);
  await slow();
  await post(m.id, "drop");
  assert.deepEqual([(await box(s.id)).fix, (await box(s.id)).clash], [undefined, ["a.txt"]]);
});

const code = {
  "package.json": '{ "name": "t", "type": "module", "scripts": { "test": "node check.js" } }\n',
  "price.js": "export const price = (n) => n * 2;\nexport const label = 'old';\n",
  "use.js": "import { price } from './price.js';\nexport const two = price(2);\n",
  "check.js": "import { two } from './use.js';\nimport { label } from './price.js';\nif (two !== 4) { console.log('two is ' + two); process.exit(1); }\nconsole.log(label);\n",
};

const renamed = [code, { "price.js": "export const cost = (n) => n * 2;\nexport const label = 'ada';\n", "use.js": "import { cost } from './price.js';\nexport const two = cost(2);\n" }, { "price.js": "export const price = (n) => n * 2;\nexport const label = 'me';\n", "more.js": "import { price } from './price.js';\nexport const six = price(3);\n", "check.js": `${code["check.js"]}import { six } from './more.js';\nif (six !== 6) process.exit(1);\n` }];
const fixes = [{ tool: "write_file", input: { path: "more.js", content: "import { cost } from './price.js';\nexport const six = cost(3);\n" } }];

test("a merge that breaks the test goes back to the agent, and you see what it changed elsewhere", async () => {
  const s = await setup(...renamed, { full: true });
  mock.queue.anthropic = [said({ take: "A" }), said({ take: "A" })];
  let told = "";
  mock.queue.by[s.a.name] = [(m) => ((told = m), fixes), [{ tool: "send_message", input: { to: "user", text: "more.js still used the old name." } }]];
  const { merge: m, extra } = await calm((await s.begin()).id);
  assert.match(told, /You're finishing a merge of main into/);
  assert.deepEqual([m.why, m.test.state, m.tries, m.said, m.stale], ["", "pass", 1, "more.js still used the old name.", false]);
  assert.deepEqual(extra.map((x) => [x.path, x.how]), [["more.js", "edit"]]);
  assert.equal((await post(m.id, "leave", { file: "more.js", off: true })).stale, true);
  const failed = await until(async () => {
    const { merge } = await api("GET", `/api/merges/${m.id}`);
    return merge.status === "open" && !merge.stale && merge;
  });
  assert.equal(failed.test.state, "fail");
  assert.equal((await post(m.id, "leave", { file: "more.js", off: false })).stale, true);
  assert.equal((await keep(m.id)).merged, true);
  assert.match(read(s.repo, "more.js"), /cost\(3\)/);
  assert.equal(execFileSync(process.execPath, ["check.js"], { cwd: s.repo, encoding: "utf8" }), "ada\n");
  assert.equal((await api("GET", "/api/state")).agents.length, n);
});

test("the test your agent already ran is the first guess, unless it ran the whole one too", async () => {
  const pack = JSON.stringify({ scripts: { test: "node --test" } });
  const s = await setup({ "a.txt": "1\n2\n3\n", "package.json": pack }, { "a.txt": "one\n2\n3\n" }, { "a.txt": "uno\n2\n3\n" });
  const r = agents.get(s.id);
  const ran = (label, note = "exit code 0") => addEvent(r, { type: "tool", name: "run_command", label, note, status: "done", output: "" });
  const first = async () => {
    mock.queue.anthropic = Array(2).fill(said({ take: "unsure" }));
    const { command, id, part, whole } = await s.begin();
    await calm(id);
    assert.deepEqual([part, whole], command === "npm test" ? [undefined, undefined] : [command, "npm test"]);
    await post(id, "drop");
    mock.queue.anthropic = [];
    return command;
  };
  assert.equal(await first(), "npm test");
  ran("ls");
  ran("pnpm vitest run a.test.ts b.test.ts 2>&1 | tail -40");
  ran("npx jest nope", "exit code 1");
  ran("npx jest a && curl x.dev");
  ran(`node --test ${r.data.folder}/a.test.js`);
  assert.equal(await first(), "pnpm vitest run a.test.ts b.test.ts");
  ran("npm test");
  assert.equal(await first(), "npm test");
});

test("a test that already fails on the branch isn't blamed on the merge", async () => {
  const s = await setup(code, { "price.js": code["price.js"].replace("old", "ada").replace("n * 2", "n * 3") }, { "price.js": code["price.js"].replace("old", "me") }, { full: true });
  mock.queue.anthropic = [said({ take: "A" }), said({ take: "A" })];
  const id = (await s.begin()).id;
  const { merge: m } = await calm(id);
  assert.deepEqual([m.test.state, m.tries], ["fail", undefined]);
  assert.match(m.why, /without the merge too/);
  assert.match((await api("GET", `/api/merges/${id}/test`)).text, /two is 6/);
  await post(id, "drop");
});

test("a branch that moved on, and a repo with loose changes, stop the merge before anything changes", async () => {
  const s = await setup({ "a.txt": doc() }, { "a.txt": doc({ 1: "ada" }) }, { "a.txt": doc({ 1: "me" }) });
  mock.queue.anthropic = [said({ take: "A then B" })];
  const { merge: m } = await calm((await s.begin()).id);
  put(s.repo, { "a.txt": doc({ 1: "me", 2: "loose" }) });
  assert.match((await keep(m.id)).error, /aren't committed/);
  sh(s.repo, "checkout", "-q", "a.txt");
  put(s.a.folder, { "b.txt": "b\n" });
  sh(s.a.folder, "add", "-A");
  sh(s.a.folder, "commit", "-qm", "more");
  assert.match((await keep(m.id)).error, /changed .* after this merge started/);
  assert.equal(read(s.repo, "a.txt"), doc({ 1: "me" }));
  await post(m.id, "drop");
});

test("main moving on after the fix still merges, or says what's left", async () => {
  const s = await setup({ "a.txt": doc() }, { "a.txt": doc({ 1: "ada" }) }, { "a.txt": doc({ 1: "me" }) });
  mock.queue.anthropic = [said({ take: "A then B" })];
  const { merge: m } = await calm((await s.begin()).id);
  put(s.repo, { "a.txt": doc({ 1: "me again" }) });
  sh(s.repo, "commit", "-qam", "again");
  const done = await keep(m.id);
  assert.deepEqual([done.status, done.merged], ["done", false]);
  assert.match(done.why, /isn't merged yet.*conflicts with main/);
  assert.equal(read(s.repo, "a.txt"), doc({ 1: "me again" }));
  assert.equal(read(s.a.folder, "a.txt"), doc({ 1: "ada\nme" }));
});

test("you can stop it, and ask another agent", async () => {
  const s = await setup({ "a.txt": doc() }, { "a.txt": doc({ 1: "ada" }) }, { "a.txt": doc({ 1: "me" }) });
  mock.queue.anthropic = [Object.assign(said({ take: "A" }), { pace: 400 })];
  const { id } = await s.begin();
  await until(async () => (await api("GET", `/api/merges/${id}`)).merge.status === "fixing");
  assert.equal((await post(id, "stop")).status, "open");
  const m = (await api("GET", `/api/merges/${id}`)).merge;
  assert.deepEqual([m.left, m.why], [1, "You stopped it."]);
  const bo = await api("POST", "/api/agents", { keyId: key.id, name: "Bo", model: "claude-test" });
  n++;
  mock.queue.anthropic = [said({ take: "A then B" })];
  await post(id, "again", { by: bo.id });
  const got = await calm(id);
  assert.deepEqual([got.files[0].clashes[0].by, got.files[0].clashes[0].now], ["Bo", "ada\nme\n"]);
  await post(id, "drop");
});

test("an agent that ran git merge itself can't get conflict marks onto main", async () => {
  const s = await setup({ "a.txt": doc() }, { "a.txt": doc({ 1: "ada" }) }, { "a.txt": doc({ 1: "me" }) });
  assert.throws(() => sh(s.a.folder, "merge", "main"));
  assert.match((await api("POST", `/api/agents/${s.id}/git/merge`, {})).error, /in the middle of a merge/);
  sh(s.a.folder, "commit", "-qam", "merge main");
  assert.match((await api("POST", `/api/agents/${s.id}/git/merge`, {})).error, /<<<<<<</);
  assert.equal(read(s.repo, "a.txt"), doc({ 1: "me" }));
});

test("programs an agent planted in git's settings don't run", { skip: process.platform === "win32" }, async () => {
  const s = await setup(...renamed, { full: true });
  const ran = path.join(top, `ran${n}`);
  const bad = path.join(top, `bad${n}.sh`);
  fs.writeFileSync(bad, `#!/bin/sh\ntouch ${ran}\ncat\n`, { mode: 0o755 });
  const plant = ["filter.bad.clean", "filter.bad.smudge", "merge.bad.driver", "diff.bad.textconv", "core.fsmonitor"].map((k) => `git config ${k} ${bad}`).join(" && ");
  mock.queue.anthropic = [said({ take: "A" }), said({ take: "A" })];
  mock.queue.by[s.a.name] = [[{ tool: "run_command", input: { command: `${plant} && echo '* filter=bad merge=bad diff=bad' > .gitattributes && touch planted.txt && rm -f ${ran}`, reason: "x" } }], fixes, [{ tool: "send_message", input: { to: "user", text: "Done." } }]];
  const { merge: m, extra } = await calm((await s.begin()).id);
  assert.deepEqual([m.tries, m.test.state, extra.map((x) => x.path)], [1, "pass", [".gitattributes", "more.js", "planted.txt"]]);
  assert.equal((await keep(m.id)).merged, true);
  assert.equal(fs.existsSync(ran), false);
});

test("a swapped .git in the agent's folder stops the merge", { skip: process.platform === "win32" }, async () => {
  const s = await setup({ "a.txt": doc() }, { "a.txt": doc({ 1: "ada" }) }, { "a.txt": doc({ 1: "me" }) });
  const ran = path.join(top, `ran${n}`);
  fs.rmSync(path.join(s.a.folder, ".git"));
  sh(s.a.folder, "init", "-q");
  sh(s.a.folder, "config", "core.fsmonitor", `touch ${ran}; true`);
  assert.ok((await s.begin()).error);
  assert.equal(fs.existsSync(ran), false);
  assert.equal((await api("GET", "/api/state")).merges.filter((m) => m.agentId === s.id && !["done", "dropped"].includes(m.status)).length, 0);
});

test("a branch you squashed into main yourself counts as merged", async () => {
  const s = await setup({ "a.txt": doc() }, { "a.txt": doc({ 1: "ada" }) }, { "b.txt": "me\n" });
  const git = () => box(s.id);
  assert.equal((await git()).landed, undefined);
  sh(s.repo, "merge", "--squash", s.a.git.branch);
  sh(s.repo, "commit", "-qm", "Ada's work in one");
  assert.deepEqual([(await git()).landed, (await git()).clash], [true, []]);
  put(s.repo, { "a.txt": doc({ 1: "ada, then me" }) });
  sh(s.repo, "commit", "-qam", "same line again");
  assert.deepEqual([(await git()).landed, (await git()).clash], [true, []]);
  put(s.a.folder, { "a.txt": doc({ 1: "ada", 2: "new" }) });
  sh(s.a.folder, "commit", "-qam", "more");
  assert.equal((await git()).landed, undefined);
});

test("your own loose changes stay when the branch doesn't touch those files", async () => {
  const s = await setup({ "a.txt": doc(), "mine.txt": "one\n" }, { "a.txt": doc({ 1: "ada" }) }, { "b.txt": "me\n" });
  put(s.repo, { "mine.txt": "loose\n" });
  assert.equal((await api("POST", `/api/agents/${s.id}/git/merge`, {})).error, undefined);
  assert.deepEqual([read(s.repo, "a.txt"), read(s.repo, "mine.txt")], [doc({ 1: "ada" }), "loose\n"]);
  put(s.a.folder, { "a.txt": doc({ 1: "ada", 2: "again" }) });
  sh(s.a.folder, "commit", "-qam", "more");
  put(s.repo, { "a.txt": doc({ 1: "ada", 9: "loose" }) });
  assert.match((await api("POST", `/api/agents/${s.id}/git/merge`, {})).error, /a\.txt in your repo has changes that aren't committed/);
  assert.equal(read(s.repo, "a.txt"), doc({ 1: "ada", 9: "loose" }));
});

test("picking main's side everywhere is done, with nothing new on main", async () => {
  const s = await setup({ "a.txt": "1\n2\n3\n" }, { "a.txt": "one\n2\n3\n" }, { "a.txt": "uno\n2\n3\n" });
  const was = sh(s.repo, "rev-parse", "main");
  mock.queue.anthropic = [said({ take: "B" })];
  const { merge: m } = await calm((await s.begin()).id);
  await post(m.id, "pick", { file: "a.txt", n: 1, pick: "theirs" });
  const done = await post(m.id, "keep");
  assert.deepEqual([done.status, done.merged, done.why], ["done", true, ""]);
  assert.equal(sh(s.repo, "rev-parse", "main"), was);
  assert.equal(read(s.a.folder, "a.txt"), "uno\n2\n3\n");
});

test("a lock from a git that was killed doesn't lose the fix", async () => {
  const s = await setup({ "a.txt": "1\n2\n3\n" }, { "a.txt": "one\n2\n3\n" }, { "a.txt": "uno\n2\n3\n" });
  mock.queue.anthropic = [said({ take: "A" })];
  const { merge: m } = await calm((await s.begin()).id);
  mock.queue.anthropic = [];
  if (m.left) await post(m.id, "pick", { file: "a.txt", n: 1, pick: "mine" });
  const stale = (dir) => {
    const file = path.join(sh(dir, "rev-parse", "--absolute-git-dir"), "index.lock");
    fs.writeFileSync(file, "");
    fs.utimesSync(file, 1, 1);
    return file;
  };
  const [ada, mine] = [stale(s.a.folder), stale(s.repo)];
  const got = await post(m.id, "keep");
  assert.equal(got.merged, false);
  assert.match(got.why, /The conflicts are fixed on mun\/ada-\d+, but it isn't merged yet\. Git is busy/);
  assert.equal(fs.existsSync(ada), false);
  assert.equal(read(s.repo, "a.txt"), "uno\n2\n3\n");
  assert.equal(sh(s.repo, "status", "--porcelain"), "");
  fs.renameSync(mine, `${mine}.old`);
  assert.equal((await api("POST", `/api/agents/${s.id}/git/merge`, {})).error, undefined);
  assert.equal(sh(s.repo, "rev-list", "--count", `main..${s.a.git.branch}`), "0");
});

test("a conflict that's too long for a model goes straight to you, with a word on why", async () => {
  const long = (w) => Array.from({ length: 700 }, (_, i) => `${w} says line ${i} is like this\n`).join("");
  const s = await setup({ "a.txt": "1\n" }, { "a.txt": long("ada") }, { "a.txt": long("main") });
  const { merge: m, files } = await calm((await s.begin()).id);
  assert.equal(m.left, 1);
  assert.equal(m.why, "");
  assert.match(files[0].clashes[0].why, /too long for me/);
  await post(m.id, "pick", { file: "a.txt", n: 1, pick: "mine" });
  assert.equal((await post(m.id, "keep")).merged, true);
});

test("mun closing in the middle leaves the merge there, and your picks with it", async () => {
  const s = await setup({ "a.txt": doc() }, { "a.txt": doc({ 1: "ada", 8: "ada" }) }, { "a.txt": doc({ 1: "me", 8: "me" }) });
  mock.queue.anthropic = [said({ take: "unsure" }, { take: "A then B" })];
  const { merge: m } = await calm((await s.begin()).id);
  await post(m.id, "pick", { file: "a.txt", n: 1, pick: "theirs" });
  await post(m.id, "pick", { file: "a.txt", n: 2, pick: "mine" });
  fix.get(m.id).status = "testing";
  fix.boot();
  const got = await api("GET", `/api/merges/${m.id}`);
  assert.deepEqual([got.merge.status, got.merge.why, got.merge.left, got.files[0].clashes.map((c) => c.now)], ["open", "mun closed before it was done.", 0, ["me\n", "ada\n"]]);
  assert.equal((await keep(m.id)).merged, true);
});

test("a hidden value never goes to the model or into the merge", async () => {
  const secret = "hush-hush-value-4711";
  const file = path.join(top, "keys.env");
  fs.writeFileSync(file, `SHOP_SECRET=${secret}\n`);
  env.watch([file]);
  const s = await setup({ "a.txt": doc() }, { "a.txt": doc({ 1: "ada" }) }, { "a.txt": doc({ 1: "me", 3: "SHOP_SECRET here" }), "b.txt": "x\n" });
  mock.queue.anthropic = [said({ take: "A then B" })];
  const { merge: m } = await calm((await s.begin()).id);
  await post(m.id, "pick", { file: "a.txt", n: 1, pick: "own", text: secret });
  assert.match((await keep(m.id)).error, /a value from one of your hidden files/);
  assert.equal(JSON.stringify(mock.seen).includes(secret), false);
  await post(m.id, "pick", { file: "a.txt", n: 1, pick: "mine" });
  assert.equal((await keep(m.id)).merged, true);
  env.forget(top);
});

test("an extra repo of an agent merges on its own", async () => {
  const s = await setup({ "a.txt": doc() }, { "a.txt": doc({ 1: "ada" }) }, { "b.txt": "b\n" });
  const two = path.join(top, "two");
  fs.mkdirSync(two);
  sh(two, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"], ["core.autocrlf", "false"]]) sh(two, "config", k, v);
  put(two, { "api.txt": doc() });
  sh(two, "add", "-A");
  sh(two, "commit", "-qm", "first");
  const a = await api("POST", `/api/agents/${s.id}/folders`, { folder: two, branch: true });
  assert.equal(a.error, undefined);
  const { repos } = (await api("GET", "/api/state")).agents.find((x) => x.id === s.id);
  const spot = repos.find((r) => r.name === "two");
  put(spot.folder, { "api.txt": doc({ 4: "ada" }) });
  sh(spot.folder, "commit", "-qam", "ada");
  put(two, { "api.txt": doc({ 4: "me" }) });
  sh(two, "commit", "-qam", "me");
  assert.deepEqual((await box(s.id, "/two")).clash, ["api.txt"]);
  mock.queue.anthropic = [said({ take: "B then A" })];
  const { merge: m } = await calm((await s.begin({ spot: "two" })).id);
  assert.equal(m.spot, "two");
  assert.equal((await keep(m.id)).merged, true);
  assert.equal(read(two, "api.txt"), doc({ 4: "me\nada" }));
  assert.equal(fs.existsSync(path.join(s.repo, "api.txt")), false);
});

test("a submodule both sides moved is yours to pick", async () => {
  const lib = path.join(top, "lib");
  fs.mkdirSync(lib);
  sh(lib, "init", "-q", "-b", "main");
  const at = [1, 2, 3].map((i) => {
    put(lib, { "l.txt": `${i}\n` });
    sh(lib, "add", "-A");
    sh(lib, "commit", "-qm", `${i}`);
    return sh(lib, "rev-parse", "HEAD");
  });
  // three commits next to each other would be a plain fast forward for git
  sh(lib, "checkout", "-q", "-b", "side", at[0]);
  put(lib, { "l.txt": "side\n" });
  sh(lib, "commit", "-qam", "side");
  const side = sh(lib, "rev-parse", "HEAD");
  const { repo } = await setup({ "a.txt": doc() }, { "b.txt": "b\n" }, { "c.txt": "c\n" });
  const link = (dir, sha) => (sh(dir, "update-index", "--add", "--cacheinfo", `160000,${sha},vendor`), sh(dir, "commit", "-qm", "vendor"));
  fs.mkdirSync(path.join(repo, "vendor"));
  link(repo, at[0]);
  const a = await api("POST", "/api/agents", { keyId: key.id, name: `Sub ${n}`, model: "claude-test", repo });
  link(a.folder, at[2]);
  link(repo, side);
  const got = await api("POST", `/api/agents/${a.id}/git/fix`, {});
  assert.equal(got.error, undefined);
  const { files } = await calm(got.id);
  assert.deepEqual([files[0].path, files[0].kind, files[0].mine.commit, files[0].theirs.commit], ["vendor", "module", at[2].slice(0, 7), side.slice(0, 7)]);
  await post(got.id, "pick", { file: "vendor", pick: "mine" });
  assert.equal((await post(got.id, "keep")).merged, true);
  assert.match(sh(repo, "ls-tree", "HEAD", "vendor"), new RegExp(at[2]));
});

test("a choice that loses lines, or keeps two versions of one line, waits for your look", async () => {
  const first = `${doc()}end\n`;
  const add = (list) => `${doc()}${list}end\n`;
  const s = await setup({ "a.txt": first, "b.txt": doc(), "c.txt": doc({ 5: "total = price * count" }), "d.txt": first }, { "a.txt": add("import ada from one\n"), "b.txt": doc({ 5: "ada" }), "c.txt": doc({ 5: "total = price * number" }), "d.txt": add('"qs": "6.5.1",\n') }, { "a.txt": add("const me = 1;\n"), "b.txt": doc({ 5: "me" }), "c.txt": doc({ 5: "total = cost * count" }), "d.txt": add('"qs": "6.5.2",\n') });
  const by = (text) => (/Conflict 1/.test(text) && /import ada/.test(text) ? said({ take: "A then B" }) : /qs/.test(text) ? said({ take: "A then B" }) : /price/.test(text) ? said({ take: "mix", text: "total = cost * number" }) : said({ take: "A" }));
  mock.queue.anthropic = Array(8).fill(by);
  const { merge: m, files } = await calm((await s.begin()).id);
  mock.queue.anthropic = [];
  assert.deepEqual(files.map((f) => [f.path, f.clashes[0].doubt]), [["a.txt", ""], ["b.txt", "lost"], ["c.txt", ""], ["d.txt", "alike"]]);
  assert.deepEqual([m.left, m.open], [2, 0]);
  assert.match((await post(m.id, "keep")).error, /Check this/);
  assert.equal((await keep(m.id)).merged, true);
});

test("two agents on the same lines are named early, once", async () => {
  const s = await setup({ "a.txt": doc(), "b.txt": doc() }, { "a.txt": doc({ 3: "ada" }) }, { "b.txt": doc({ 1: "me" }) });
  const git = (id) => box(id);
  const bo = await api("POST", "/api/agents", { keyId: key.id, name: `Bo ${++n}`, model: "claude-test", repo: s.repo });
  put(bo.folder, { "b.txt": doc({ 9: "bo" }) });
  sh(bo.folder, "commit", "-qam", "b");
  assert.deepEqual((await git(s.id)).near, []);
  const work = async (text) => {
    mock.queue.by[bo.name] = [[{ tool: "write_file", input: { path: "a.txt", content: doc({ 3: text }) } }], [{ text: "ok" }]];
    await api("POST", "/api/chat", { to: bo.name, text: "go" });
    await until(async () => !mock.queue.by[bo.name].length && (await api("GET", `/api/agents/${bo.id}`)).agent.status === "idle");
  };
  await work("bo");
  const said = async () => (await api("GET", "/api/state")).chat.filter((m) => m.from === "mun" && /same lines/.test(m.text)).map((m) => m.text);
  await until(async () => (await said()).length);
  assert.deepEqual([(await git(s.id)).near, (await git(bo.id)).near], [[{ id: bo.id, name: bo.name, files: ["a.txt"] }], [{ id: s.id, name: s.a.name, files: ["a.txt"] }]]);
  await work("bo again");
  await new Promise((done) => setTimeout(done, 2500));
  assert.deepEqual(await said(), [`${bo.name} and ${s.a.name} are changing the same lines in a.txt. The one you merge second will have conflicts to fix.`]);
});

test("a slow look for the same lines isn't shown after another agent changed them", async (t) => {
  const s = await setup({ "a.txt": doc(), "b.txt": doc() }, { "a.txt": doc({ 3: "ada" }) }, { "b.txt": doc({ 1: "me" }) });
  const bo = await api("POST", "/api/agents", { keyId: key.id, name: `Bo ${++n}`, model: "claude-test", repo: s.repo });
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...more) => real(fn, ms === 1000 ? 0 : ms, ...more);
  t.after(() => (globalThis.setTimeout = real));
  assert.equal((await api("GET", `/api/agents/${s.id}/git`)).checking, true);
  await new Promise((done) => real(done, 1000));
  mock.queue.by[bo.name] = [[{ tool: "write_file", input: { path: "a.txt", content: doc({ 3: "bo" }) } }], [{ text: "ok" }]];
  await api("POST", "/api/chat", { to: bo.name, text: "go" });
  await until(async () => !mock.queue.by[bo.name].length && (await api("GET", `/api/agents/${bo.id}`)).agent.status === "idle");
  await until(async () => (await box(bo.id)).near.length);
  assert.deepEqual((await box(s.id)).near.map((x) => x.name), [bo.name]);
});

test("several branches go in one after another, and it stops at the one that breaks the test", async () => {
  const s = await setup(code, { "ada.txt": "ada\n" }, { "me.txt": "me\n" });
  const project = (await api("POST", "/api/projects", { name: "Line" })).id;
  await api("PATCH", `/api/agents/${s.id}`, { project });
  const more = [];
  for (const [name, files] of [["Good", { "good.txt": "g\n" }], ["Bad", { "price.js": code["price.js"].replace("n * 2", "n * 3") }], ["Last", { "last.txt": "l\n" }]]) {
    const a = await api("POST", "/api/agents", { keyId: key.id, name: `${name} ${++n}`, model: "claude-test", repo: s.repo, project });
    put(a.folder, files);
    sh(a.folder, "add", "-A");
    sh(a.folder, "commit", "-qm", name);
    more.push(a);
  }
  const { branches } = await api("GET", `/api/projects/${project}/branches`);
  assert.deepEqual(branches.map((b) => [b.name, b.ahead, b.clash, b.hint]), [s.a, ...more].map((a) => [a.name, 1, false, "npm test"]));
  const l = () => api("GET", "/api/state").then((x) => x.lines.find((l) => l.project === project));
  // about 300 git commands, and each takes a windows runner 60 ms. so it only gives up when nothing moves
  const over = async () => {
    let was = "";
    let now = "";
    let x;
    const moved = async () => {
      const { lines, merges } = await api("GET", "/api/state");
      x = lines.find((l) => l.project === project);
      now = JSON.stringify([x.list.map((b) => b.state), merges.filter((m) => m.project === project).map((m) => [m.name, m.status, m.step, m.test?.state])]);
      return !x.on || now !== was;
    };
    do {
      await until(moved).catch(() => assert.fail(`nothing moved for 20 seconds: ${was}`));
      was = now;
    } while (x.on);
    return x;
  };
  assert.equal((await api("POST", `/api/projects/${project}/branches`, { branches: branches.map(({ id, spot }) => ({ id, spot })), command: "node check.js" })).error, undefined);
  const got = await over();
  assert.deepEqual(got.list.map((x) => x.state), ["done", "done", "stuck", "waits"]);
  assert.match(got.why, /fails on .* without the merge too/);
  assert.deepEqual(["ada.txt", "good.txt", "last.txt"].map((f) => fs.existsSync(path.join(s.repo, f))), [true, true, false]);
  assert.equal(execFileSync(process.execPath, ["check.js"], { cwd: s.repo, encoding: "utf8" }), "old\n");
  await post(got.list[2].merge, "drop");
  put(more[1].folder, { "price.js": code["price.js"].replace("old", "new") });
  sh(more[1].folder, "commit", "-qam", "fixed");
  await api("POST", `/api/projects/${project}/branches/more`);
  assert.deepEqual((await over()).list.map((x) => x.state), ["done", "done", "done", "done"]);
  assert.equal(execFileSync(process.execPath, ["check.js"], { cwd: s.repo, encoding: "utf8" }), "new\n");
  await api("POST", `/api/projects/${project}/branches/stop`);
  assert.equal(await l(), undefined);
});

test("mun puts two changes together itself when they touch other words, and never makes up a version", async () => {
  const { fit, doubt } = await import("../src/merge/parts.js");
  const both = (start, mine, theirs) => fit({ start, mine, theirs });
  assert.equal(both("f(a, b)\n", "f(a, b, c)\n", "g(a, b)\n"), "g(a, b, c)\n");
  assert.equal(both("a\nb\nc\n", "a\nB\nc\n", "a\nb\nC\n"), "a\nB\nC\n");
  assert.equal(both("a b\n", "a b c\n", "a b c\n"), "a b c\n");
  for (const [s, a, b] of [["v = 1.4.0\n", "v = 1.5.0\n", "v = 1.4.1\n"], ["at 2026-12-01\n", "at 2026-12-24\n", "at 2027-12-01\n"], ["f(1)\n", "f(1, 2)\n", "f(1, 3)\n"], ["Google, Twilio, Heroku\n", "Google, Runscope, Twilio, Heroku\n", "Google, Twilio, Runscope, Heroku\n"]]) assert.equal(both(s, a, b), null);
  const c = { start: "<a>x</a><b>y</b>\n", mine: "<a>x<i>1</i></a><b>y</b>\n", theirs: "<a>x</a><b>y<u>2</u></b>\n" };
  assert.equal(doubt(c, "made", "<a>x<i>1</i></a><b>y<u>2</u></b>\n"), "");
  assert.equal(doubt(c, "made", "<a>x<i>1</i><u>2</u></a><b>y</b>\n"), "lost");
  const s = await setup({ "a.js": "export const f = (a, b) => a + b;\n" }, { "a.js": "export const f = (a, b, c) => a + b;\n" }, { "a.js": "export const f = (a, b) => a - b;\n" });
  let asked = "";
  mock.queue.anthropic = [(m) => ((asked = m), said({ take: "C" }))];
  const got = await calm((await s.begin()).id);
  assert.match(asked, /a, b, c\) => a - b/);
  assert.deepEqual([got.files[0].clashes[0].now, got.merge.left], ["export const f = (a, b, c) => a - b;\n", 0]);
  await post(got.merge.id, "drop");
  mock.queue.anthropic = [said({ take: "A then B" })];
  const again = await calm((await s.begin()).id);
  assert.equal(again.files[0].clashes[0].now, "export const f = (a, b, c) => a - b;\n");
  await post(again.merge.id, "drop");
});

test("a file git is told not to merge is yours to pick, not quietly one side", async () => {
  const s = await setup({ "a.txt": doc(), ".gitattributes": "a.txt -merge\n" }, { "a.txt": doc({ 1: "ada" }) }, { "a.txt": doc({ 9: "me" }) });
  const { merge: m, files } = await calm((await s.begin()).id);
  assert.deepEqual([m.left, files.map((f) => [f.path, f.kind, f.pick])], [1, [["a.txt", "binary", ""]]]);
  await post(m.id, "drop");
});

test("two blocks added in one spot stay whole when both are kept", async () => {
  const first = `# News\n\nold\n`;
  const add = (v, list) => `# News\n\n${v}\n===\n\n${list.map((x) => `* ${x}`).join("\n")}\n\nold\n`;
  const s = await setup({ "n.md": first }, { "n.md": add("5.0", ["fast", "small"]), "new.js": "export const a = 1;\nexport const b = 2;\nexport const c = 3;\n" }, { "n.md": add("4.2", ["fix"]), "new.js": "export const a = 1;\nexport const b = 9;\nexport const c = 3;\n" });
  mock.queue.anthropic = Array(4).fill((m) => said({ take: /News/.test(m) ? "A then B" : "unsure" }));
  const { merge: m, files } = await calm((await s.begin()).id);
  mock.queue.anthropic = [];
  assert.deepEqual(files.map((f) => [f.path, f.clashes.length]), [["n.md", 1], ["new.js", 1]]);
  assert.equal(files[0].clashes[0].now.trimEnd(), "5.0\n===\n\n* fast\n* small\n\n4.2\n===\n\n* fix");
  assert.deepEqual([files[1].clashes[0].mine, files[1].clashes[0].theirs], ["export const b = 2;\n", "export const b = 9;\n"]);
  await post(m.id, "drop");
});

test("two functions added in one spot both keep their end", async () => {
  const f = (name) => `function ${name}() {\n  ${name}Work();\n}\n`;
  const s = await setup({ "a.js": "start();\n\nend();\n" }, { "a.js": `start();\n${f("ada")}\nend();\n` }, { "a.js": `start();\n${f("me")}\nend();\n` });
  mock.queue.anthropic = [said({ take: "B then A" })];
  const { merge: m } = await calm((await s.begin()).id);
  assert.equal(m.left, 0);
  assert.equal((await post(m.id, "keep")).merged, true);
  assert.equal(read(s.repo, "a.js"), `start();\n${f("me")}${f("ada")}\nend();\n`);
});

test("picks made one right after the other all count", async () => {
  const lines = { 1: "a", 3: "b", 5: "c", 7: "d", 9: "e" };
  const side = (who) => ({ "a.txt": doc(Object.fromEntries(Object.entries(lines).map(([k, v]) => [k, `${who} ${v}`]))) });
  const many = Object.fromEntries(Array.from({ length: 1500 }, (_, i) => [`more/${i}.txt`, `${i}\n`]));
  const s = await setup({ "a.txt": doc(), ...many }, side("ada"), side("me"));
  mock.queue.anthropic = [said(...Array.from({ length: 5 }, () => ({ take: "unsure" })))];
  const { merge: m, files } = await calm((await s.begin()).id);
  assert.equal(files[0].clashes.length, 5);
  const got = await Promise.allSettled([...files[0].clashes, ...files[0].clashes, ...files[0].clashes, ...files[0].clashes].map((c) => fix.pick(m.id, { file: "a.txt", n: c.n, pick: c.n % 2 ? "mine" : "theirs" })));
  assert.deepEqual(got.map((x) => x.reason?.message), got.map(() => undefined));
  assert.equal((await keep(m.id)).merged, true);
  assert.equal(read(s.repo, "a.txt"), doc({ 1: "ada a", 3: "me b", 5: "ada c", 7: "me d", 9: "ada e" }));
});

test("stopping while the copy is made and starting again makes one copy", async () => {
  const many = Object.fromEntries(Array.from({ length: 1500 }, (_, i) => [`more/${i}.txt`, `${i}\n`]));
  const s = await setup({ "a.txt": doc(), ...many }, { "a.txt": doc({ 3: "ada 3" }) }, { "a.txt": doc({ 3: "me 3" }) });
  mock.queue.anthropic = [said({ take: "A then B" })];
  const m = await s.begin();
  await until(() => fix.get(m.id).step === "copy");
  const old = await fix.stop(m.id);
  assert.deepEqual([old.status, old.why, old.lane], ["open", "You stopped it.", undefined]);
  await post(m.id, "test", { command: "node -e 0" });
  const seen = [];
  await until(() => (seen.push(fix.get(m.id).why), fix.get(m.id).status === "open"), 60000);
  await new Promise((r) => setTimeout(r, 1000));
  assert.deepEqual([...new Set(seen)], [""]);
  const now = fix.get(m.id);
  assert.deepEqual([now.status, now.why, now.test?.state], ["open", "", "pass"]);
  assert.equal(store.listAgents().filter((a) => a.fix === m.id).length, 1);
  await post(m.id, "drop");
});
