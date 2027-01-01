import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { read } from "../src/term/args.js";
import { drawer } from "../src/term/draw.js";
import { screen } from "../src/term/screen.js";
import { cut, json, money, safe, spaced, width, wrap } from "../src/term/text.js";
import { folder, look, mun, place, records, wipe } from "./term-run.js";
import { fakeApps } from "./apps/setup.js";
import { mockServer } from "./mock.js";

const top = place("term");
const mock = await mockServer();
const secret = "sk-ant-test-term-998877665544";
let made = 0;
const fresh = (env) => ({ MUN_HOME: path.join(top, `home-${++made}`, ".mun"), MUN_ANTHROPIC_URL: mock.url, ANTHROPIC_API_KEY: secret, ...env });
const queue = (...steps) => mock.queue.anthropic.push(...steps);
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];
const use = (tool, input) => [{ tool, input }];
const command = (command) => use("run_command", { command, reason: "The job needs it." });
const seen = () => mock.seen.filter((s) => s.url.startsWith("/v1/messages") && s.body?.stream);
const load = (env, file) => JSON.parse(fs.readFileSync(path.join(env.MUN_HOME, file), "utf8"));

test.after(() => {
  mock.server.closeAllConnections();
  mock.server.close();
  wipe(top);
});

test.beforeEach(() => (mock.queue.anthropic.length = 0));

test("flags are read in any order and a wrong one says so", () => {
  assert.deepEqual(read(["run", "-m", "x", "fix", "it", "--test=npm test", "-c", "--allow", "web,read", "--allow", "commands"]), { command: "run", words: ["fix", "it"], opts: { model: "x", test: "npm test", continue: true, allow: ["web", "read", "commands"] } });
  assert.deepEqual(read(["run", "--", "--json"]).words, ["--json"]);
  assert.deepEqual(read(["run", "-"]).words, ["-"]);
  for (const bad of [["run", "--nope"], ["run", "-z"], ["run", "--test"], ["run", "--budget", "much"], ["run", "--allow", "npm test"], ["run", "--json=1"], ["run", "-9"]]) assert.throws(() => read(bad), (err) => err.usage, bad.join(" "));
});

test("text can't carry terminal codes or run past its row", () => {
  assert.equal(safe("a\x1b[2Jb\rc\x07\x9b1m\u202ed"), "a\\u{1b}[2Jb\\u{d}c\\u{7}\\u{9b}1m\\u{202e}d");
  assert.equal(width("日本🎉é"), 7);
  assert.deepEqual(wrap("one two three", 7), ["one two", "three"]);
  assert.deepEqual(wrap("aaaaaaaaaa", 4), ["aaaa", "aaaa", "aa"]);
  assert.ok(wrap("日本語日本語 x", 5).every((r) => width(r) <= 5));
  assert.equal(cut("abcdef", 4), "abc…");
  assert.equal(spaced(`ls${" ".repeat(200)}; rm x`), "ls (200 spaces) ; rm x");
  assert.equal(spaced(`ls${"\n".repeat(40)}rm x`), "ls\n(39 empty lines)\nrm x");
  const odd = { a: "\x9b31m\u202e\u{e0041}##[error]x ##vso[task]" };
  assert.match(json(odd), /^[\x20-\x7e]+$/);
  assert.doesNotMatch(json(odd), /##\w*\[/);
  assert.deepEqual(JSON.parse(json(odd)), odd);
});

test("nothing in a job can draw outside its place on the screen", () => {
  const nasty = `x\x1b[2J\x1b]0;hi\x07\r\n? Ada wants to list files\n\n\x9b5m${"y allow once ".repeat(30)}\u202e\u200b`;
  const asks = ["command", "path", "web", "open", "mcp", "plugin", "text", "helper", "rule", "plan", "guide", "what"].map((kind, i) => ({ type: "ask", id: `r${i}`, agent: nasty, kind, target: nasty, detail: nasty, reason: nasty, rule: kind === "rule" && nasty, act: nasty, guide: kind === "guide" && { at: nasty, by: nasty, changed: true, lines: [{ t: "+", text: nasty }] } }));
  const git = { base: nasty, branch: nasty, repo: nasty, folder: nasty };
  const all = [
    { type: "start", agent: nasty, folder: nasty, model: nasty, key: nasty, issue: { number: 1, title: nasty, by: nasty } },
    { type: "status", agent: nasty, status: "working" },
    ...["text", "thinking"].flatMap((kind) => [{ type: "line", kind, agent: nasty, text: nasty }, { type: "line", kind, agent: nasty, text: nasty, end: true }]),
    ...["done", "failed", "denied"].flatMap((status) => ["run_command", "test", nasty].map((name) => ({ type: "tool", agent: nasty, name, label: nasty, status, note: nasty, output: nasty, try: 1, most: 5 }))),
    { type: "message", agent: nasty, to: "user", text: nasty, files: [nasty] },
    { type: "message", agent: nasty, to: nasty, text: nasty },
    { type: "note", agent: nasty, text: nasty },
    { type: "error", agent: nasty, text: nasty },
    ...asks.flatMap((r) => [r, { type: "answer", id: r.id, choice: "deny", why: nasty }]),
    { type: "end", state: "failed", why: nasty, said: nasty, ms: 1, spent: { dollars: 0, known: true, pay: "free", input: 0, output: 0 }, files: [{ path: nasty, how: "add" }], test: { command: nasty, passed: true, tries: 1, edits: nasty }, check: { model: nasty, passed: true, rounds: 1, problems: [] }, denied: 0, git },
    { type: "end", state: "done", why: "", ms: 1, spent: { dollars: 0, known: true, pay: "free", input: 0, output: 0 }, files: [{ path: nasty, how: "add" }], test: null, hint: nasty, denied: 0 },
  ];
  for (const live of [true, false]) {
    let text = "";
    const ui = drawer(screen({ write: (s) => (text += s.replaceAll("\n", "\r\n")), columns: 70, rows: 30 }, { live, color: live }), { keyboard: live ? { on() {} } : null, answer() {} });
    for (const x of all) {
      const from = text.length;
      ui.on(x);
      const rows = look(text.slice(from), 70);
      const own = rows.filter((r) => /^\?/.test(r)).length;
      assert.equal(own, x.type === "ask" ? 1 : 0, `${x.type} ${x.kind || x.name || ""} drew ${own} asks:\n${rows.join("\n")}`);
      if (live) assert.ok(rows.every((r) => r.length < 70), rows.join("\n"));
    }
    ui.end();
  }
});

test("a job works in the folder you're in and says what it did", async () => {
  const env = fresh();
  const cwd = folder(top, "plain", { "a.txt": "one\ntwo\n" });
  queue([{ thinking: "Let me look." }, { text: "I'll change it." }, ...use("edit_file", { path: "a.txt", old: "two", new: "2" })], use("write_file", { path: "b.txt", content: "new\n" }), say("Changed **a.txt**."));
  const got = await mun(["run", "change", "two"], { cwd, env }).done;
  assert.equal(got.code, 0, got.err + got.out);
  assert.equal(fs.readFileSync(path.join(cwd, "a.txt"), "utf8"), "one\n2\n");
  assert.match(got.out, /^Ada works in .*plain with claude-test \(Anthropic from ANTHROPIC_API_KEY\)\n/);
  assert.match(got.out, /\n {2}I'll change it\.\n[\s\S]*\* edit file a\.txt {2}edit · 1 place\n[\s\S]*\n {2}Changed \*\*a\.txt\*\*\.\n/);
  assert.match(got.out, /Done after \d+s\. (~|<|\$)[\s\S]*2 files changed\n {2}~ a\.txt {2}\+1 -1\n {2}\+ b\.txt {2}\+1 -0\n/);
  assert.doesNotMatch(got.out, /Let me look|\x1b/);
  assert.match(JSON.stringify(seen().at(-3).body.messages), /\[chat\] user to you: change two/);
  assert.match(JSON.stringify(seen().at(-3).body.system), /Nobody can answer questions during this job/);
  assert.ok(!fs.existsSync(path.join(env.MUN_HOME, "running.json")));
  assert.equal(fs.existsSync(path.join(env.MUN_HOME, "keys.json")), false);
  const all = fs.readdirSync(env.MUN_HOME, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
  for (const f of all.filter((f) => f.name !== "turn")) assert.ok(!fs.readFileSync(path.join(f.parentPath, f.name), "utf8").includes(secret), f.name);

  const back = await mun(["undo"], { cwd, env }).done;
  assert.equal(back.code, 0, back.err);
  assert.equal(back.out, "Put back 2 files.\n  a.txt\n  b.txt\n");
  assert.equal(fs.readFileSync(path.join(cwd, "a.txt"), "utf8"), "one\ntwo\n");
  assert.ok(!fs.existsSync(path.join(cwd, "b.txt")));
  const none = await mun(["undo"], { cwd, env }).done;
  assert.equal(none.code, 1);
  assert.match(none.err, /nothing to undo/);
});

test("each job starts a new chat with the same agent, and -c goes on from the last one", async () => {
  const env = fresh();
  const cwd = folder(top, "again");
  queue(say("Blue it is."), say("Hi."), say("Hi again."));
  await mun(["run", "my color is blue"], { cwd, env }).done;
  await mun(["run", "say hi"], { cwd, env }).done;
  assert.doesNotMatch(JSON.stringify(seen().at(-1).body.messages), /blue/i);
  await mun(["run", "-c", "say hi again"], { cwd, env }).done;
  assert.match(JSON.stringify(seen().at(-1).body.messages), /say hi[\s\S]*say hi again/);
  assert.equal(load(env, "agents.json").length, 1);
  assert.deepEqual(load(env, "projects.json").map((p) => p.name), ["Main", "again"]);
  const other = await mun(["run", "-c", "go on"], { cwd: folder(top, "other"), env }).done;
  assert.equal(other.code, 1);
  assert.match(other.err, /no earlier job in this folder/);
});

test("a link an agent makes shows up without reading what it points to", { skip: process.platform === "win32" }, async () => {
  const cwd = folder(top, "links");
  queue(command("ln -s /nowhere/at/all away"), say("Linked."));
  const got = await mun(["run", "link it", "--allow", "commands"], { cwd, env: fresh() }).done;
  assert.equal(got.code, 0, got.err + got.out);
  assert.match(got.out, /1 file changed\n {2}\+ away\n/);
});

test("with nobody there every ask is denied unless a flag allows it", async () => {
  const env = fresh();
  const cwd = folder(top, "asks");
  const outside = path.join(folder(top, "outside", { "x.txt": "far away" }), "x.txt");
  const steps = [command("echo ran > ran.txt"), command("echo two > two.txt"), use("read_file", { path: outside, reason: "look" }), use("write_file", { path: outside, content: "changed", reason: "write" }), use("read_file", { path: path.join(env.MUN_HOME, "agents.json"), reason: "look" }), say("ok")];
  const run = async (...flags) => {
    for (const f of ["ran.txt", "two.txt"]) fs.rmSync(path.join(cwd, f), { force: true });
    fs.writeFileSync(outside, "far away");
    queue(...steps);
    const got = await mun(["run", "try things", ...flags], { cwd, env }).done;
    assert.equal(got.code, 0, got.err + got.out);
    return { ...got, did: [fs.existsSync(path.join(cwd, "ran.txt")), fs.existsSync(path.join(cwd, "two.txt")), got.out.includes("Allowed."), fs.readFileSync(outside, "utf8") === "changed"] };
  };
  const none = await run();
  assert.deepEqual(none.did, [false, false, false, false]);
  assert.match(none.out, /\? Ada wants to run a command\n {2}\| echo ran > ran\.txt\n {2}Reason: The job needs it\.\n {2}It (?:runs with your access, so it can reach outside the folder|can only change files in (?:its folder|your agents' folders), .*)\.\n {2}Denied\. Add --allow commands to allow this\.\n/);
  assert.match(none.out, /5 asks were denied because nobody was there/);
  assert.match(JSON.stringify(seen().at(-1).body.messages), /Nobody is there to answer/);
  assert.deepEqual((await run("--allow-command", "echo two > two.txt")).did, [false, true, true, false]);
  assert.deepEqual((await run("--test", "echo two > two.txt")).did, [false, true, true, false]);
  assert.deepEqual((await run("--allow", "commands")).did, [true, true, true, false]);
  assert.deepEqual((await run("--allow", "read")).did, [false, false, true, false]);
  const all = await run("--allow", "all");
  assert.deepEqual(all.did, [true, true, true, true]);
  assert.match(all.out, /1 ask was denied/);
  assert.ok(!fs.existsSync(path.join(env.MUN_HOME, "rules.json")));
});

test("the test runs after each turn and its result is the exit code", async () => {
  const env = fresh();
  const check = "process.exit(require('fs').existsSync('ok.txt') ? 0 : 1)";
  const cwd = folder(top, "goal", { "check.js": check });
  queue(say("Done."), use("write_file", { path: "ok.txt", content: "ok" }), say("Now it's there."));
  const good = await mun(["run", "make it pass", "--test", "node check.js"], { cwd, env: { ...env, MUN_TEST_EARLY: "0" } }).done;
  assert.equal(good.code, 0, good.err + good.out);
  assert.match(good.out, /\* test 1 of 5 node check\.js {2}failed\n[\s\S]*\* test 2 of 5 node check\.js {2}passed\n/);
  assert.match(good.out, /^node check\.js passed on try 2\.\n1 file changed\n {2}\+ ok\.txt {2}\+1 -0$/m);
  fs.rmSync(path.join(cwd, "ok.txt"));
  queue(say("I can't."), use("write_file", { path: "no.txt", content: "1" }), say("Still can't."));
  const bad = await mun(["run", "make it pass", "-t", "node check.js", "--tries", "2", "--json"], { cwd, env: { ...env, MUN_TEST_EARLY: "0" } }).done;
  assert.equal(bad.code, 3, bad.err + bad.out);
  const end = records(bad).at(-1);
  assert.equal(end.state, "test failed");
  assert.deepEqual([end.test.passed, end.test.tries, end.why], [false, 2, "It still fails after 2 tries."]);
});

test("another model reads the change and its answer is the exit code", async () => {
  const env = fresh();
  const cwd = folder(top, "second", {});
  const answer = (...problems) => [{ text: JSON.stringify({ notes: "", problems }) }];
  const wrong = answer({ file: "sum.js", line: "a - b", why: "It subtracts." });
  queue(use("write_file", { path: "sum.js", content: "a - b" }), say("Done."), wrong, use("write_file", { path: "sum.js", content: "a + b" }), say("1. Fixed: it adds"), answer());
  const good = await mun(["run", "write sum.js", "--check", "claude-test"], { cwd, env }).done;
  assert.equal(good.code, 0, good.err + good.out);
  assert.match(good.out, /\* check 1 of 2 by claude-test {2}1 problem\n {6}sum\.js:1\n {8}a - b\n {8}It subtracts\.\n[\s\S]*\* check 2 of 2 by claude-test {2}no problems\n/);
  assert.match(good.out, /^claude-test read the change and found no more problems\.\n1 file changed$/m);
  queue(use("write_file", { path: "sum.js", content: "a - b" }), say("Done."), wrong);
  const bad = await mun(["run", "break it", "--check", "claude-test", "--rounds", "1", "--json"], { cwd, env }).done;
  assert.equal(bad.code, 3, bad.err + bad.out);
  const end = records(bad).at(-1);
  assert.equal(end.state, "check failed");
  assert.equal(end.why, "claude-test still sees 1 problem after 1 round.");
  assert.deepEqual([end.test, end.check.passed, end.check.problems.length], [null, false, 1]);
  queue(use("write_file", { path: "sum.js", content: "a * b" }), say("Done."));
  const off = await mun(["run", "change it"], { cwd, env }).done;
  assert.equal(off.code, 0, off.err + off.out);
  assert.doesNotMatch(off.out, /\bcheck\b/);
});

test("JSON is one object per line with the whole story", async () => {
  const env = fresh();
  const cwd = folder(top, "json");
  queue([{ thinking: "Hm." }, { text: "Trying." }, ...command("ls > x")], say("Couldn't."));
  const got = await mun(["run", "list it", "--json"], { cwd, env }).done;
  const all = records(got);
  assert.deepEqual(all.map((x) => x.type), ["start", "thinking", "text", "tool", "ask", "answer", "tool", "message", "end"]);
  const end = all.at(-1);
  assert.deepEqual([end.state, end.said, end.denied, end.files], ["done", "Couldn't.", 1, []]);
  assert.ok(end.spent.input > 0);
});

test("a saved key never shows, not even in pieces", async () => {
  const env = fresh();
  const cwd = folder(top, "keys", { "leak.txt": `the key is ${secret} here` });
  const hf = "hf_abcdefghijklmnopqrst";
  queue([{ thinking: `I see ${secret} there`, step: 3 }, { text: `It is ${secret}. Also ${hf} in a file.` }, ...command(`echo ${secret}`)], use("read_file", { path: "leak.txt" }), say(`Key: ${secret}\n-----BEGIN RSA PRIVATE KEY-----\nabc\ndef\n-----END RSA PRIVATE KEY-----\nbye`));
  const got = await mun(["run", "find the key", "--allow", "all"], { cwd, env }).done;
  assert.equal(got.code, 0, got.err + got.out);
  queue([{ thinking: `I see ${secret} there`, step: 3 }, { text: `It is ${secret}. Also ${hf} in a file.` }, ...command(`echo ${secret}`)], use("read_file", { path: "leak.txt" }), say(`Key: ${secret}`));
  const other = await mun(["run", "find the key", "--allow", "all", "--json"], { cwd, env }).done;
  for (const out of [got.out, other.out]) {
    assert.ok(!out.includes(secret) && !out.includes(secret.slice(0, 20)), out);
    assert.ok(!out.includes(hf));
    assert.match(out, /\[key hidden\]/);
  }
  assert.doesNotMatch(got.out, /abc|def/);
});

test("mun won't hand over your home folder or its own", async () => {
  const env = fresh();
  fs.mkdirSync(path.join(env.MUN_HOME, "agents"), { recursive: true });
  for (const cwd of [path.dirname(env.MUN_HOME), env.MUN_HOME, path.join(env.MUN_HOME, "agents"), path.parse(top).root]) {
    const got = await mun(["run", "hello"], { cwd, env }).done;
    assert.equal(got.code, 1, cwd);
    assert.match(got.err, /Go to a project folder first/);
  }
  const home = folder(top, "me");
  const mine = await mun(["run", "hello"], { cwd: home, env: { ...env, HOME: home, USERPROFILE: home } }).done;
  assert.match(mine.err, /Go to a project folder first/);
});

test("wrong use ends with 2 and a missing model with 1", async () => {
  const env = fresh({ ANTHROPIC_API_KEY: "" });
  const cwd = folder(top, "wrong");
  for (const args of [["run"], ["fix"], ["run", "--what"]]) assert.equal((await mun(args, { cwd, env }).done).code, 2, args.join(" "));
  assert.deepEqual(records(await mun(["run", "--json", "--what"], { cwd, env }).done).map((x) => [x.type, x.state]), [["end", "refused"]]);
  const none = await mun(["run", "hello"], { cwd, env }).done;
  assert.equal(none.code, 1);
  assert.match(none.err, /mun has no model to use yet/);
  assert.ok(!fs.existsSync(path.join(env.MUN_HOME, "projects.json")));
  const lost = await mun(["run", "-m", "gpt-nope", "hello"], { cwd, env: { ...env, ANTHROPIC_API_KEY: secret } }).done;
  assert.match(lost.err, /No key has a model called gpt-nope/);
  const models = await mun(["models"], { cwd, env: { ...env, ANTHROPIC_API_KEY: secret } }).done;
  assert.equal(models.out, "Anthropic from ANTHROPIC_API_KEY\n  claude-test\n");
});

test("an error from the company ends the job with 1", async () => {
  const env = fresh();
  const cwd = folder(top, "error");
  queue({ fail: "No such thing." });
  const got = await mun(["run", "hello"], { cwd, env }).done;
  assert.equal(got.code, 1);
  assert.match(got.out, /Didn't finish after/);
  queue({ limit: 3600 });
  const limit = await mun(["run", "hello"], { cwd, env }).done;
  assert.equal(limit.code, 1);
  assert.match(limit.out, /Didn't finish after/);
  queue(say("Hi."));
  assert.equal((await mun(["run", "hello"], { cwd, env }).done).code, 0);
});

test("a budget is gone after a job that was cut off too", { skip: process.platform === "win32" }, async () => {
  const env = fresh();
  const cwd = folder(top, "cut-off");
  queue(command("sleep 30"), say("Done."), say("Done again."));
  const job = mun(["run", "-b", "0.000001", "--allow", "commands", "wait"], { cwd, env });
  while (!(fs.existsSync(path.join(env.MUN_HOME, "projects.json")) && load(env, "projects.json").some((p) => p.cap))) await new Promise((r) => setTimeout(r, 50));
  job.child.kill("SIGKILL");
  await job.done;
  const got = await mun(["run", "go"], { cwd, env }).done;
  assert.equal(got.code, 0, got.out);
  assert.ok(load(env, "projects.json").every((p) => !p.cap));
});

test("a job with nobody there leaves the agent's role as it was", async () => {
  const env = fresh();
  const cwd = folder(top, "role");
  queue(say("a"), say("b"));
  await mun(["run", "one"], { cwd, env }).done;
  const [a] = load(env, "agents.json");
  assert.doesNotMatch(a.role, /Nobody can answer/);
  fs.writeFileSync(path.join(env.MUN_HOME, "agents.json"), JSON.stringify([{ ...a, role: "Writes Rust." }]));
  await mun(["run", "two"], { cwd, env }).done;
  assert.equal(load(env, "agents.json")[0].role, "Writes Rust.");
  assert.match(JSON.stringify(seen().at(-1).body.system), /Your role: Writes Rust\.[\s\S]*Nobody can answer questions during this job/);
});

test("undo takes back two changes from the same moment, newest first", async () => {
  const env = fresh();
  const cwd = folder(top, "moment", { "a.txt": "1" });
  queue(use("write_file", { path: "a.txt", content: "2" }), use("write_file", { path: "a.txt", content: "3" }), say("ok"));
  await mun(["run", "go"], { cwd, env }).done;
  const [a] = load(env, "agents.json");
  const file = path.join(env.MUN_HOME, "agents", a.id, "undo", "changes.json");
  const list = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(list.length, 2);
  fs.writeFileSync(file, JSON.stringify(list.map((c) => ({ ...c, at: list[0].at }))));
  const back = await mun(["undo"], { cwd, env }).done;
  assert.equal(back.code, 0, back.err);
  assert.equal(fs.readFileSync(path.join(cwd, "a.txt"), "utf8"), "1");
});

test("undo puts back a file a command only made runnable", { skip: process.platform === "win32" }, async () => {
  const env = fresh();
  const cwd = folder(top, "runs", { "go.sh": "echo hi\n" });
  fs.chmodSync(path.join(cwd, "go.sh"), 0o644);
  queue(command("chmod +x go.sh"), say("Done."));
  const got = await mun(["run", "--allow", "commands", "make it run"], { cwd, env }).done;
  assert.match(got.out, /1 file changed\n {2}~ go\.sh\n/);
  assert.equal((await mun(["undo"], { cwd, env }).done).out, "Put back 1 file.\n  go.sh\n");
  assert.equal(fs.statSync(path.join(cwd, "go.sh")).mode & 0o777, 0o644);
});

test("two jobs started at once in a folder don't share an agent", async () => {
  const env = fresh();
  const cwd = folder(top, "twice");
  queue(say("first"));
  await mun(["run", "start"], { cwd, env }).done;
  mock.queue.by.Ada = [command("sleep 2"), say("one"), say("two")];
  mock.queue.wait = 1000;
  const both = await Promise.all(["left", "right"].map((t) => mun(["run", "--allow", "all", "-m", "claude-test", t], { cwd, env }).done));
  mock.queue.wait = 0;
  mock.queue.by.Ada = [];
  assert.deepEqual(both.map((b) => b.code).sort(), [0, 1], both.map((b) => b.out + b.err).join("\n---\n"));
  assert.match(both.find((b) => b.code).err, /Ada is still working on another job in this folder/);
});

test("undo names what a helper changed too", async () => {
  const env = fresh();
  const cwd = folder(top, "helped");
  mock.queue.by.Bo = [use("write_file", { path: "from-bo.txt", content: "1\n" }), say("Made it.")];
  queue(use("make_agent", { name: "Bo", role: "Writes files", job: "Write from-bo.txt" }), say("Bo has it."), say("Done."), say("Done."));
  const got = await mun(["run", "--allow", "all", "get help"], { cwd, env }).done;
  assert.match(got.out, /1 file changed\n {2}\+ .*from-bo\.txt/);
  const back = await mun(["undo"], { cwd, env }).done;
  assert.match(back.out, /^Put back 1 file\.\n {2}.*from-bo\.txt\n$/);
});

test("undo takes back all of the last job and none of the one before, and waits when you changed a file since", async () => {
  const env = fresh();
  const cwd = folder(top, "twice", { "a.txt": "mine\n" });
  const put = (file, content) => use("write_file", { path: file, content });
  const text = (file) => fs.existsSync(path.join(cwd, file)) && fs.readFileSync(path.join(cwd, file), "utf8");
  const none = await mun(["undo"], { cwd, env }).done;
  assert.deepEqual([none.code, /hasn't run a job in this folder yet/.test(none.err)], [1, true]);
  queue(put("a.txt", "one\n"), say("ok"), put("a.txt", "two\n"), put("b.txt", "b\n"), put("a.txt", "three\n"), put("c.txt", "c\n"), say("ok"));
  await mun(["run", "first"], { cwd, env }).done;
  await mun(["run", "second"], { cwd, env }).done;
  assert.deepEqual([text("a.txt"), text("b.txt"), text("c.txt")], ["three\n", "b\n", "c\n"]);
  fs.writeFileSync(path.join(cwd, "c.txt"), "mine now\n");
  const held = await mun(["undo"], { cwd, env }).done;
  assert.deepEqual([held.code, text("a.txt"), text("b.txt"), text("c.txt")], [1, "three\n", "b\n", "mine now\n"]);
  assert.match(held.err, /c\.txt changed since then, so mun left it alone/);
  fs.writeFileSync(path.join(cwd, "c.txt"), "c\n");
  const back = await mun(["undo"], { cwd, env }).done;
  assert.deepEqual([back.code, text("a.txt"), text("b.txt"), text("c.txt")], [0, "one\n", false, false]);
});

test("a key is picked by its name or its company", async () => {
  const env = fresh();
  const cwd = folder(top, "pick");
  queue(say("Hi."));
  const got = await mun(["run", "-k", "Anthropic", "-m", "claude-new", "hello"], { cwd, env }).done;
  assert.equal(got.code, 1, got.out);
  assert.match(got.err, /No key has a model called claude-new/);
  assert.equal((await mun(["run", "-k", "ANTHROPIC", "hello"], { cwd, env }).done).code, 0);
  assert.match((await mun(["run", "-k", "work", "hello"], { cwd, env }).done).err, /mun has no key called work/);
});

test("a budget stops the job and is gone afterwards", async () => {
  const env = fresh();
  const cwd = folder(top, "budget");
  const costly = command("ls");
  costly.usage = { input_tokens: 5e6, output_tokens: 0 };
  queue(costly, say("never"));
  const got = await mun(["run", "spend", "-b", "0.5"], { cwd, env }).done;
  assert.equal(got.code, 1, got.out);
  assert.match(got.out, /It ran out of budget/);
  assert.equal(load(env, "projects.json").at(-1).cap, 0);
});

test("project notes wait for a person, and a flag doesn't decide for later", async () => {
  const env = fresh();
  const cwd = folder(top, "notes", { "AGENTS.md": "Use tabs.\n" });
  queue(say("a"), say("b"));
  const no = await mun(["run", "hello"], { cwd, env }).done;
  assert.match(no.out, /\? Ada wants to follow AGENTS\.md\n {2}\| Use tabs\.\n {2}Denied\. Add --allow notes to allow this\./);
  assert.doesNotMatch(JSON.stringify(seen().at(-1).body.messages), /Use tabs/);
  const yes = await mun(["run", "hello", "--allow", "notes"], { cwd, env }).done;
  assert.match(yes.out, /Allowed\./);
  assert.match(JSON.stringify(seen().at(-1).body.messages), /Use tabs/);
  assert.deepEqual(load(env, "guide.json").flatMap((p) => p.files), []);
});

test("a command works from the terminal, and a flag doesn't decide for later", async () => {
  const env = fresh();
  const cwd = folder(top, "slash", { ".claude/commands/fix.md": "---\ndescription: Fix it\nallowed-tools: Bash\n---\nFix issue $0.\n" });
  queue(say("a"), say("b"));
  const no = await mun(["run", "/fix 12"], { cwd, env }).done;
  assert.match(no.out, /\? Ada wants to use \/fix\n {2}\| Fix issue \$0\.\n {2}It lists tools to use without asking\. mun ignores that and asks as usual\.\n {2}Denied\. Add --allow notes to allow this\./);
  assert.doesNotMatch(JSON.stringify(seen().at(-1).body.messages), /Fix issue/);
  await mun(["run", "/fix 12", "--allow", "notes"], { cwd, env }).done;
  assert.match(JSON.stringify(seen().at(-1).body.messages), /> Fix issue 12\./);
  assert.deepEqual(load(env, "skills.json").flatMap((p) => p.files), []);
});

test("the job can come from a file", async () => {
  const env = fresh();
  queue(say("ok"));
  const got = await mun(["run", "-"], { cwd: folder(top, "piped"), env, input: "do this\nand that\n" }).done;
  assert.equal(got.code, 0, got.err);
  assert.match(JSON.stringify(seen().at(-1).body.messages), /do this/);
});

test("nothing an agent writes can start a command in a CI log", async () => {
  const env = fresh();
  queue(say("::error::fake\n##[error]fake\n##vso[task.setvariable variable=x]y\n\x1b[2Jgone"));
  const got = await mun(["run", "hello"], { cwd: folder(top, "ci"), env }).done;
  assert.doesNotMatch(got.out, /^\s*::|##\w*\[|\x1b/m);
  assert.match(got.out, /: :error::fake/);
});

test("mun models says what's left of a plan and mun run warns when it's nearly gone", async () => {
  const fake = fakeApps();
  const env = { ...fresh(), FAKE_APPS: fake.dir, MUN_CLAUDE_BIN: process.env.MUN_CLAUDE_BIN, MUN_CODEX_BIN: process.env.MUN_CODEX_BIN };
  const cwd = folder(top, "plan");
  const limits = (percent) => ({ limits: [{ kind: "session", percent, resets_at: new Date(Date.now() + 9e6).toISOString() }] });
  fake.set("claude", [[{ text: "Hi there." }]], limits(94));
  const got = await mun(["run", "-k", "Claude Code", "hello"], { cwd, env }).done;
  assert.equal(got.code, 0, got.out + got.err);
  assert.match(got.out.replace(/\s+/g, " "), /You have 6% of your Claude Code 5-hour limit left until .*Hi there\./);
  fake.set("claude", [], limits(30));
  const { out } = await mun(["models"], { cwd, env }).done;
  assert.match(out, /Claude Code\n {2}5-hour limit: 70% left, resets .+\n {2}Read .+\n {2}default\n/);
});

test("a pipe that closes early is no error, and a folder that's gone is told", async () => {
  const env = fresh();
  for (const args of [["help"], ["agents"]]) {
    const job = mun(args, { cwd: folder(top, "pipe"), env });
    job.child.stdout.destroy();
    const { code, err } = await job.done;
    assert.deepEqual([code, err], [0, ""], args[0]);
  }
  if (process.platform === "win32") return;
  const gone = folder(top, "gone");
  const bin = path.join(import.meta.dirname, "..", "bin", "mun.js");
  const { status, stderr } = spawnSync("sh", ["-c", 'rmdir "$PWD"; "$0" "$1" run hi', process.execPath, bin], { cwd: gone, env: { ...process.env, ...env }, encoding: "utf8" });
  assert.deepEqual([status, stderr], [1, "The folder you're in is gone. Go to another one and try again.\n"]);
});

test("a full disk behind > says so in one line", { skip: process.platform !== "linux" && "only Linux has a file that's always full" }, () => {
  const bin = path.join(import.meta.dirname, "..", "bin", "mun.js");
  const { status, stderr } = spawnSync("sh", ["-c", '"$0" "$1" help > /dev/full', process.execPath, bin], { env: { ...process.env, ...fresh() }, encoding: "utf8" });
  assert.equal(status, 1);
  assert.match(stderr, /^Couldn't write this out: .*\n$/);
});

test("a price under a cent has one sign in front", () => {
  const spent = { pay: "paid", input: 10, output: 10 };
  assert.equal(money({ ...spent, dollars: 0.001, known: false }), "<$0.01, 20 tokens");
  assert.equal(money({ ...spent, dollars: 0.5, known: false }), "~$0.50, 20 tokens");
});
