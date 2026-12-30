import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { commands, help } from "../src/term/help.js";
import { closeApps, folder, look, mun, openApp, place, records, wipe } from "./term-run.js";
import { mockServer } from "./mock.js";

const top = place("crew");
const mock = await mockServer();
const secret = "sk-ant-test-crew-998877665544";
const tty = { skip: process.platform === "win32" && "no Python terminal here" };
let made = 0;

const fresh = (env) => ({ MUN_HOME: path.join(top, `home-${++made}`, ".mun"), MUN_ANTHROPIC_URL: mock.url, ANTHROPIC_API_KEY: secret, ...env });
const queue = (...steps) => mock.queue.anthropic.push(...steps);
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];
const use = (tool, input) => [{ tool, input }];
const command = (command) => use("run_command", { command, reason: "To check it." });
const edit = (old, now) => use("edit_file", { path: "a.txt", old, new: now });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const screenOf = (job) => look(job.out).join("\n");

async function until(check, ms = 20000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(40)) {
    const got = await check();
    if (got) return got;
  }
  throw new Error("timed out");
}

function repo(name, files = { "a.txt": "one\ntwo\n" }) {
  const cwd = folder(top, name, files);
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "Test"], ["user.email", "test@example.com"], ["core.autocrlf", "false"]]) git("config", k, v);
  git("add", ".");
  git("commit", "-qm", "first");
  return { cwd, git };
}

async function app(env) {
  const got = await openApp(env);
  await got.api("POST", "/api/keys", { provider: "anthropic", label: "Work", secret });
  return got;
}

const from = ({ cwd }, env) => async (...args) => {
  const got = await mun(args, { cwd, env }).done;
  return { ...got, all: got.out + got.err };
};
const list = async (run) => records(await run("agents", "--json"));
const quietNow = (run, name) => until(async () => (await list(run)).find((a) => a.agent === name && a.status === "idle"));
const waits = (run) => until(async () => records(await run("asks", "--json"))[0]);

test.after(() => {
  closeApps();
  mock.server.closeAllConnections();
  mock.server.close();
  wipe(top);
});
test.beforeEach(() => (mock.queue.anthropic.length = 0));

test("every command has its own help and is in the list of them", async () => {
  const env = fresh();
  const run = from({ cwd: top }, env);
  for (const name of Object.keys(commands)) {
    const got = await run(...(name.length % 2 ? ["help", name] : [name, "--help"]));
    assert.deepEqual([got.code, got.out.trim()], [0, commands[name].text], name);
    assert.ok(commands[name].text.split("\n").every((l) => l.length < 80), name);
    for (const f of commands[name].takes) assert.ok(commands[name].text.includes(`--${f}`), `${name} --${f}`);
    if (!["news", "run"].includes(name)) assert.match(help, new RegExp(`mun ${name}\\b`));
  }
  assert.equal((await run("help", "nope")).code, 2);
  assert.equal((await run("diff", "ada", "--budget", "3")).code, 2);
  assert.ok(!fs.existsSync(path.join(env.MUN_HOME, "agents.json")));
});

test("you start, answer, read, merge and undo an agent while mun is open", async () => {
  const env = fresh();
  const at = repo("story");
  const run = from(at, env);
  const { api, close } = await app(env);
  assert.match((await run("agents")).out, /no agents yet/);
  queue(edit("two", "2"), command("echo ran > ran.txt"), say("Changed two to 2."));
  const start = await run("start", "change two to 2 in the list");
  assert.equal(start.code, 0, start.all);
  assert.match(start.out, /^two-list started on mun\/two-list, from main in .*story with claude-test \(Work\)\nTo watch it: mun follow two-list\n$/);
  const ask = await waits(run);
  assert.deepEqual([ask.agent, ask.target, ask.choices], ["two-list", "echo ran > ran.txt", ["allow", "always", "deny"]]);
  assert.match((await run("agents")).out, new RegExp(`^two-list  Waiting on you  wants to run a command\\n    echo ran > ran\\.txt\\n    mun answer ${ask.id} allow\\|always\\|deny\\n$`));

  const follow = await run("follow");
  assert.equal(follow.code, 4);
  assert.match(follow.out, /> change two to 2 in the list\n[\s\S]*\* edit file a\.txt[\s\S]*\? two-list wants to run a command[\s\S]*two-list waits for your answer\.\nmun answer \w{12} allow/);
  assert.equal(records(await run("follow", "two-list", "--json")).at(-1).state, "waiting");

  for (const bad of [["answer"], ["answer", "two-list"], ["answer", ask.id], ["answer", ask.id, "yes"], ["answer", ask.id, "allow", "please"], ["answer", "two-list", "allow"], ["answer", ask.id.slice(0, 6), "allow"]]) assert.ok([1, 2].includes((await run(...bad)).code), bad.join(" "));
  assert.equal((await waits(run)).id, ask.id);
  const yes = await run("answer", ask.id, "allow");
  assert.deepEqual([yes.code, yes.out], [0, "Allowed once. two-list wants to run a command: echo ran > ran.txt\n"]);
  assert.match((await run("answer", ask.id, "allow")).err, /Nothing waits under/);
  await quietNow(run, "two-list");

  const end = await run("follow", "two-list");
  assert.equal(end.code, 0, end.all);
  assert.match(end.out, /Changed two to 2\.\n\nDone after [\s\S]*2 files changed\n[\s\S]*To see it, run mun diff two-list\. To add it to main, run mun merge two-list\./);
  assert.equal(fs.readFileSync(path.join(at.cwd, "a.txt"), "utf8"), "one\ntwo\n");
  const patch = await run("diff", "two-list");
  assert.match(patch.out, /^diff --git a\/a\.txt b\/a\.txt\n[\s\S]*-two\n\+2\n[\s\S]*\+ran\s*$/);
  assert.deepEqual((await run("diff", "--files")).out.trim().split("\n"), ["~ a.txt  +1 -1", "+ ran.txt  +1 -0"]);

  assert.equal((await run("merge", "two-list")).code, 2);
  assert.equal((await run("merge", "--yes")).code, 2);
  assert.equal(at.git("rev-list", "--count", "main"), "1");
  const merged = await run("merge", "two-list", "--yes", "--title", "fix: count in digits");
  assert.equal(merged.code, 0, merged.all);
  assert.deepEqual([at.git("log", "-1", "--format=%an %s"), fs.readFileSync(path.join(at.cwd, "a.txt"), "utf8")], ["Test fix: count in digits", "one\n2\n"]);
  assert.equal((await run("merge", "two-list", "--yes")).code, 1);
  assert.equal((await run("merge", "two-list", "--undo", "--yes")).code, 0);
  assert.equal(at.git("rev-list", "--count", "main"), "1");

  const back = await run("undo", "two-list");
  assert.equal(back.code, 0, back.all);
  assert.match(back.out, /^Undid two-list's work on "change two to 2 in the list"\. Put back 2 files\.\n {2}a\.txt\n {2}ran\.txt\n$/);
  assert.match((await run("diff", "two-list")).err, /hasn't changed any files/);
  assert.equal((await run("undo", "two-list")).code, 1);
  const { agents } = await api("GET", "/api/state");
  assert.deepEqual(agents.map((a) => [a.name, a.full]), [["two-list", false]]);
  await close();
});

test("a message goes to an agent that's done, and --last shows only what came of it", async () => {
  const env = fresh();
  const run = from(repo("last"), env);
  const { close } = await app(env);
  queue(edit("one", "1"), say("ok"), edit("two", "2"), say("Both now."));
  await run("start", "-n", "Ada", "first");
  await quietNow(run, "Ada");
  const sent = await run("say", "ada", "now the other");
  assert.deepEqual([sent.code, sent.out], [0, "Sent. Ada is on it.\n"]);
  const end = await run("follow", "Ada", "--json");
  assert.deepEqual([end.code, records(end).at(-1).said, records(end)[1]], [0, "Both now.", { type: "said", agent: "Ada", from: "user", text: "now the other" }]);
  const last = await run("diff", "ada", "--last");
  assert.match(last.out, /^diff --git a\/a\.txt b\/a\.txt\n--- a\/a\.txt\n\+\+\+ b\/a\.txt\n@@ -1,2 \+1,2 @@\n 1\n-two\n\+2\n$/);
  assert.match((await run("diff", "ada")).out, /-one\n-two\n\+1\n\+2\n/);
  assert.match((await run("undo", "ada")).out, /"now the other"/);
  assert.match((await run("diff", "ada")).out, /-one\n\+1\n two\n/);
  await close();
});

test("mun merge leaves out what a command left behind, and --all makes a commit for each thing you asked", async () => {
  const env = fresh();
  const at = repo("clean");
  const run = from(at, env);
  const { close, api } = await app(env);
  queue(edit("one", "1"), command("echo x > run.log"), say("ok"));
  await run("start", "-n", "Ada", "change one to 1 in the list");
  await run("answer", (await waits(run)).id, "allow");
  await quietNow(run, "Ada");
  queue(edit("two", "2"), say("Both now."));
  await pause(1100);
  await run("say", "Ada", "add the digit 2 to the list");
  await quietNow(run, "Ada");
  mock.queue.check = () => "no title here";
  const seen = await run("merge", "Ada", "--all", "--yes");
  assert.equal(seen.code, 0, seen.all);
  assert.match(seen.out, /as 2 commits:\n[\s\S]*run\.log stays on the branch, it's a log\./);
  assert.equal(at.git("log", "--format=%an", "-n", "3").split("\n").length, 3);
  assert.equal(fs.readFileSync(path.join(at.cwd, "a.txt"), "utf8"), "1\n2\n");
  assert.ok(!fs.existsSync(path.join(at.cwd, "run.log")));
  assert.equal((await run("merge", "Ada", "--yes")).code, 1);
  const { agents } = await api("GET", "/api/state");
  await api("POST", `/api/agents/${agents[0].id}/archive`, {});
  assert.match((await run("follow", "Ada")).err, /Ada is in the archive/);
  assert.match((await run("agents")).out, /no agents yet/);
  await close();
});

test("a patch from mun diff goes into another copy byte for byte", async () => {
  const env = fresh();
  const bytes = Buffer.from("caf\xe9\tone\nx\x1b[31m\nno end", "latin1");
  const at = repo("bytes");
  fs.writeFileSync(path.join(at.cwd, "b.txt"), bytes);
  at.git("add", ".");
  at.git("commit", "-qm", "more");
  const run = from(at, env);
  const { close } = await app(env);
  queue(command("node -e \"const f=require('fs');f.writeFileSync('b.txt',Buffer.concat([f.readFileSync('b.txt'),Buffer.from([10,0xe9,9,10])]))\""), say("ok"));
  await run("start", "-n", "Ada", "add a line");
  await run("answer", (await waits(run)).id, "allow");
  await quietNow(run, "Ada");
  const { out } = await run("diff", "ada", "--json");
  assert.equal(JSON.parse(out).files[0].path, "b.txt");
  const file = path.join(top, "ada.patch");
  const fd = fs.openSync(file, "w");
  const { spawnSync } = await import("node:child_process");
  spawnSync(process.execPath, [path.resolve("bin/mun.js"), "diff", "ada"], { cwd: at.cwd, env: { ...process.env, ...env }, stdio: ["ignore", fd, "inherit"] });
  fs.closeSync(fd);
  at.git("apply", file);
  assert.deepEqual(fs.readFileSync(path.join(at.cwd, "b.txt")), Buffer.concat([bytes, Buffer.from([10, 0xe9, 9, 10])]));
  await close();
});

test("a name that fits two agents is never guessed", async () => {
  const env = fresh();
  const [one, two] = [repo("left"), repo("right")];
  const { api, close } = await app(env);
  queue(say("a"), say("b"));
  await from(one, env)("start", "-n", "Ada", "hello");
  await api("POST", "/api/projects", { name: "Web" });
  await from(two, env)("start", "-n", "Ada", "hello");
  const away = from({ cwd: top }, env);
  for (const args of [["stop", "Ada"], ["say", "Ada", "hi"], ["undo", "Ada"], ["merge", "Ada", "--yes"]]) {
    const got = await away(...args);
    assert.equal(got.code, 1, args.join(" "));
    assert.match(got.err, /2 agents are called Ada, so add --project with one of these: Main, Web\./);
  }
  assert.equal((await away("stop", "Ada", "-p", "web")).code, 0);
  assert.equal((await away("stop", "Ada", "-p", "nope")).code, 1);
  assert.equal(records(await from(two, env)("follow", "ada", "--json"))[0].project, "Web");
  assert.equal(records(await from(one, env)("follow", "--json"))[0].project, "Main");
  await close();
});

test("in a terminal you answer while you watch, and Ctrl+C leaves the agent working", tty, async () => {
  const env = fresh();
  const at = repo("watch");
  const run = from(at, env);
  const { close } = await app(env);
  queue(command("echo one > one.txt"), command("echo two > two.txt"), say("Both made."));
  await run("start", "-n", "Ada", "make files");
  const first = mun(["follow"], { cwd: at.cwd, env, rows: 30 });
  await first.sees(/y allow once/);
  first.key("\x03");
  assert.equal((await first.done).code, 130);
  assert.match(screenOf(first), /Ada goes on\. To stop it: mun stop Ada/);
  assert.equal((await list(run))[0].status, "waiting");
  const job = mun(["follow", "ada"], { cwd: at.cwd, env, rows: 30 });
  for (const name of ["one", "two"]) {
    await job.sees(new RegExp(`echo ${name} > ${name}\\.txt\\n[\\s\\S]*y allow once[^\\n]*$`));
    await pause(700);
    job.key("y");
  }
  assert.equal((await job.done).code, 0);
  assert.match(screenOf(job), /Allowed once\.[\s\S]*Allowed once\.[\s\S]*Both made\.[\s\S]*Done after/);
  await close();
});

test("mun answer goes through what waits one by one", tty, async () => {
  const env = fresh();
  const at = repo("each");
  const run = from(at, env);
  const { api, close } = await app(env);
  mock.queue.by.Ada = [command("echo a"), say("a done")];
  mock.queue.by.Bo = [command("echo b"), say("b done")];
  mock.queue.by.Cy = [command("echo c"), say("c done")];
  for (const n of ["Ada", "Bo", "Cy"]) await run("start", "-n", n, "go");
  await until(async () => records(await run("asks", "--json")).length === 3);
  const job = mun(["answer"], { cwd: at.cwd, env, rows: 40 });
  await job.sees(/y allow once/);
  await pause(700);
  job.key("y");
  await until(async () => (await api("GET", "/api/state")).requests.length === 2);
  await job.sees((rows) => rows.filter((r) => r.startsWith("? ")).length === 2 && /y allow once/.test(rows.at(-1)));
  const [mid] = (await api("GET", "/api/state")).requests;
  await api("POST", `/api/requests/${mid.id}`, { choice: "deny" });
  await job.sees((rows) => rows.filter((r) => r.startsWith("? ")).length === 3 && /y allow once/.test(rows.at(-1)));
  await pause(700);
  job.key("n");
  await job.sees(/Why not\?/);
  job.key("use printf\r");
  assert.equal((await job.done).code, 0);
  assert.match(screenOf(job), /Allowed once\.[\s\S]*Answered somewhere else\.[\s\S]*Denied\. use printf/);
  mock.queue.by = {};
  await close();
});

test("with mun closed a script can't start what nobody can answer", async () => {
  const env = fresh();
  const at = repo("closed");
  const run = from(at, env);
  for (const args of [["start", "hello"], ["say", "ada", "hello"]]) {
    const got = await run(...args);
    assert.deepEqual([got.code, /mun isn't open and nobody can answer/.test(got.err)], [1, true]);
  }
  assert.deepEqual(await list(run), []);
  assert.equal((await run("asks")).out, "Nothing waits for your answer.\n");
  assert.ok(!fs.existsSync(path.join(env.MUN_HOME, "running.json")));
});

test("with mun closed the agent works in your terminal, and other terminals join that one", tty, async () => {
  const env = fresh();
  const at = repo("here");
  const run = from(at, env);
  queue(edit("two", "2"), command("echo ok"), say("Done here."));
  const job = mun(["start", "-n", "Ada", "change two to 2"], { cwd: at.cwd, env, rows: 30 });
  await job.sees(/y allow once/);
  const held = JSON.parse(fs.readFileSync(path.join(env.MUN_HOME, "running.json"), "utf8"));
  assert.equal(held.term, true);
  assert.deepEqual((await list(run)).map((a) => [a.agent, a.status]), [["Ada", "waiting"]]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(env.MUN_HOME, "running.json"), "utf8")).pid, held.pid);
  assert.equal((await run("answer", (await waits(run)).id, "allow")).code, 0);
  assert.equal((await job.done).code, 0);
  assert.match(screenOf(job), /mun isn't open, so this runs here until it's done\.[\s\S]*Answered somewhere else: Allowed once\.[\s\S]*Done here\./);
  assert.ok(!fs.existsSync(path.join(env.MUN_HOME, "running.json")));
  assert.match((await run("agents")).out, /^Ada {2}Answered {2}Done here\.\n$/);
  assert.match((await run("diff")).out, /-two\n\+2\n/);
  assert.equal((await run("merge", "Ada", "--yes")).code, 0);
  assert.equal(fs.readFileSync(path.join(at.cwd, "a.txt"), "utf8"), "one\n2\n");
});

test("with mun closed, commands in several terminals at once all get their answer", async () => {
  const run = from(repo("many"), fresh());
  for (let n = 0; n < 4; n++) {
    const got = await Promise.all([["agents"], ["asks"], ["follow", "nobody"], ["agents", "--json"], ["news"], ["models"]].map((a) => run(...a)));
    assert.deepEqual(got.map((r) => r.code), [0, 0, 1, 0, 0, 0], got.map((r) => r.all).join("\n"));
  }
});

test("Ctrl+C with mun closed stops the agent", tty, async () => {
  const env = fresh();
  const at = repo("cut");
  queue(command("echo ok"), say("never"));
  const job = mun(["start", "-n", "Ada", "wait"], { cwd: at.cwd, env, rows: 30 });
  await job.sees(/y allow once/);
  job.key("\x03");
  assert.equal((await job.done).code, 130);
  assert.match(screenOf(job), /Stopping\.[\s\S]*Stopped after/);
  assert.match((await from(at, env)("agents")).out, /^Ada {2}Stopped/);
});

test("nothing an agent is called or changes can draw on your terminal", tty, async () => {
  const env = fresh();
  const at = repo("draw");
  const run = from(at, env);
  const { close } = await app(env);
  queue(use("write_file", { path: "x.txt", content: "a\x1b[2J\x1b]0;t\x07b\u202e\n" }), say("\x1b[2Jgone"));
  await run("start", "-n", "Ada\x1b[2J", "draw");
  await until(async () => (await list(run))[0]?.status === "idle");
  for (const args of [["agents"], ["diff"], ["follow"]]) {
    const job = mun(args, { cwd: at.cwd, env: { ...env, PAGER: "cat" }, rows: 30 });
    assert.equal((await job.done).code, 0, job.out);
    assert.match(screenOf(job), /\\u\{1b\}\[2J/);
  }
  await close();
});

test("Tab finishes commands, names and answers, and a name never runs", async () => {
  const env = fresh();
  const at = repo("tab");
  const run = from(at, env);
  const { api, close } = await app(env);
  queue(command("echo ok"));
  await run("start", "-n", "Ada", "go");
  const ask = await waits(run);
  const bad = path.join(top, "ran");
  const { keys } = await api("GET", "/api/state");
  for (const name of [`$(touch ${bad})`, "`id`", "two words", "-rf"]) await api("POST", "/api/agents", { name, keyId: keys[0].id, model: "claude-test" });
  const words = async (...w) => (await run("complete", ...w)).out.split("\n").filter(Boolean);
  assert.deepEqual(await words("fo"), ["follow"]);
  assert.deepEqual(await words("say", ""), ["Ada"]);
  assert.deepEqual(await words("answer", ""), ["Ada", ask.id]);
  assert.deepEqual(await words("answer", ask.id, "a"), ["allow", "always"]);
  assert.ok((await words("start", "--t")).includes("--test"));
  assert.deepEqual(await words("follow", "ada", ""), []);
  const has = (bin) => process.platform !== "win32" && ["/bin", "/usr/bin", "/usr/local/bin", "/opt/homebrew/bin"].some((d) => fs.existsSync(path.join(d, bin)));
  const own = folder(top, "own-bin");
  if (process.platform !== "win32") fs.writeFileSync(path.join(own, "mun"), `#!/bin/sh\nexec '${process.execPath}' '${path.resolve("bin/mun.js")}' "$@"\n`, { mode: 0o755 });
  const shell = (bin, args) => execFileSync(bin, args, { cwd: at.cwd, encoding: "utf8", env: { ...process.env, ...env, PATH: `${own}:${process.env.PATH}`, HOME: own } });
  if (has("bash")) assert.equal(shell("bash", ["-c", 'eval "$(mun completion bash)"; COMP_WORDS=(mun say ""); COMP_CWORD=2; _mun; printf "%s\\n" "${COMPREPLY[@]}"']), "Ada\n");
  if (has("fish")) assert.equal(shell("fish", ["-c", "mun completion fish | source; complete -C 'mun say '"]).trim(), "Ada");
  if (has("zsh")) assert.equal(shell("zsh", ["-fc", 'compdef() { :; }; functions[compdef]=":"; eval "$(mun completion zsh)"; compadd() { print -l -- "${(@P)@[-1]}"; }; words=(mun say ""); CURRENT=3; _mun']).trim(), "Ada");
  assert.ok(!fs.existsSync(bad));
  await close();
});
