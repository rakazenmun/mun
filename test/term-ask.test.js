import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { folder, look, mun, place, records, wipe } from "./term-run.js";
import { mockServer } from "./mock.js";

const top = place("term-ask");
const mock = await mockServer();
const secret = "sk-ant-test-term-ask-998877665544";
const bin = fileURLToPath(new URL("../bin/mun.js", import.meta.url));
const tty = { skip: process.platform === "win32" && "no Python terminal here" };
const kids = new Set();
let made = 0;

const fresh = (env) => ({ MUN_HOME: path.join(top, `home-${++made}`, ".mun"), MUN_ANTHROPIC_URL: mock.url, ANTHROPIC_API_KEY: secret, ...env });
const queue = (...steps) => mock.queue.anthropic.push(...steps);
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];
const use = (tool, input) => [{ tool, input }];
const command = (command) => use("run_command", { command, reason: "The job needs it." });
const seen = () => mock.seen.filter((s) => s.url.startsWith("/v1/messages") && s.body?.stream);
const load = (env, file) => JSON.parse(fs.readFileSync(path.join(env.MUN_HOME, file), "utf8"));
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const slow = 'node -e "setTimeout(() => {}, 60000)"';

async function until(check, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await pause(25);
  }
  throw new Error("timed out");
}

async function app(env) {
  const child = spawn(process.execPath, [bin], { env: { ...process.env, ...env, ANTHROPIC_API_KEY: "", PORT: "0", MUN_NO_OPEN: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9" } });
  kids.add(child);
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  const [, base, token] = await until(() => /(http:\S+?)\/\?k=(\w+)/.exec(out));
  const api = async (method, url, data) => (await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined })).json();
  return { child, api, token };
}

test.after(() => {
  for (const c of kids) c.kill("SIGKILL");
  mock.server.closeAllConnections();
  mock.server.close();
  wipe(top);
});

test.beforeEach(() => (mock.queue.anthropic.length = 0));

test("you answer an ask with one key and always is kept", tty, async () => {
  const env = fresh();
  const cwd = folder(top, "keys");
  queue(command("echo one >> n.txt"), command("echo one >> n.txt"), say("ok"));
  const job = mun(["run", "do it"], { cwd, env, rows: 30 });
  const rows = await job.sees(/y allow once {3}a allow always {3}e change it {3}n deny/);
  assert.match(rows.join("\n"), /\n\? Ada wants to run a command\n {2}\| echo one >> n\.txt\n {2}Reason: The job needs it\.\n {2}It (?:runs with your access|can only change files in (?:its folder|your agents' folders))[^|]*\.\n {2}y allow once/);
  await pause(600);
  job.key("a");
  const { code, out } = await job.done;
  assert.equal(code, 0);
  assert.match(look(out).join("\n"), /Allowed always\./);
  assert.equal(fs.readFileSync(path.join(cwd, "n.txt"), "utf8").trim().split(/\s+/).length, 2);
  assert.deepEqual(Object.values(load(env, "rules.json")).flat().map((r) => [r.kind, r.target]), [["command", "echo one >> n.txt"]]);
  assert.doesNotMatch(JSON.stringify(seen().at(-1).body.system), /Nobody can answer/);
});

test("you can change a command before you allow it, and always keeps the changed one", tty, async () => {
  const env = fresh();
  const cwd = folder(top, "change");
  queue(command("echo one >> n.txt"), command("echo two >> n.txt"), say("ok"));
  const job = mun(["run", "do it"], { cwd, env, rows: 30 });
  await job.sees(/e change it/);
  await pause(600);
  job.key("e");
  await job.sees(/Change it: echo one >> n\.txt/);
  for (const k of ["\x1b[H", "\x1b[C", "\x1b[C", "\x1b[C", "\x1b[C", "\x1b[C", "t", "w", "o", "\x1b[C", "\x1b[C", "\x1b[C", "\x7f", "\x7f", "\x7f", "\r"]) {
    job.key(k);
    await pause(30);
  }
  await job.sees(/Changed to: echo two >> n\.txt\n {2}y allow once/);
  assert.ok(!fs.existsSync(path.join(cwd, "n.txt")));
  await pause(600);
  job.key("a");
  const { code, out } = await job.done;
  assert.equal(code, 0);
  assert.match(look(out).join("\n"), /Allowed always\.\n {2}This runs instead: echo two >> n\.txt/);
  assert.equal(fs.readFileSync(path.join(cwd, "n.txt"), "utf8"), "two\ntwo\n");
  assert.deepEqual(Object.values(load(env, "rules.json")).flat().map((r) => r.target), ["echo two >> n.txt"]);
  assert.match(JSON.stringify(seen().at(-1).body.messages), /The user changed your command, so this ran instead: echo two >> n\.txt/);
});

test("a no takes a reason and the agent gets it", tty, async () => {
  const env = fresh();
  queue(command("echo no"), say("fine"));
  const job = mun(["run", "do it"], { cwd: folder(top, "reason"), env, rows: 30 });
  await job.sees(/n deny/);
  await pause(600);
  job.key("n");
  await job.sees(/Why not\? Press Enter to skip\./);
  for (const k of ["use giyt", "\x7f", "\x7f", "t", "\x1b[D", " grep", "\r"]) {
    job.key(k);
    await pause(30);
  }
  const { code, out } = await job.done;
  assert.equal(code, 0);
  assert.match(look(out).join("\n"), /Denied\. use git grep/);
  assert.match(JSON.stringify(seen().at(-1).body.messages), /Their reason: use git grep/);
});

test("a key pressed before the ask was up, a paste or a wrong key answers nothing", tty, async () => {
  const env = fresh();
  const cwd = folder(top, "early");
  queue([{ text: "? Ada wants to list files\n  | ls\ny allow once   a allow always   n deny" }, ...command("echo bad > bad.txt")], say("ok"));
  const job = mun(["run", "do it"], { cwd, env, rows: 30 });
  const typing = setInterval(() => !/\n\? Ada wants to run a command/.test(look(job.out).join("\n")) && job.key("y"), 5);
  const rows = await job.sees(/\n\? Ada wants to run a command[\s\S]*y allow once/);
  clearInterval(typing);
  assert.ok(rows.includes("  ? Ada wants to list files"), "what an agent writes never starts at the edge");
  await pause(700);
  for (const k of ["yes please", "\r", " ", "x", "\x1b[A"]) {
    job.key(k);
    await pause(30);
  }
  assert.ok(!fs.existsSync(path.join(cwd, "bad.txt")));
  assert.match(look(job.out).at(-1), /y allow once/);
  job.key("n");
  await pause(50);
  job.key("\r");
  assert.equal((await job.done).code, 0);
  assert.ok(!fs.existsSync(path.join(cwd, "bad.txt")));
});

test("a command can't hide a part of itself", tty, async () => {
  const env = fresh();
  const sly = `echo a\x1b[8m; echo hidden\x1b[2K\r\u202eecho b${" ".repeat(300)}; echo far${"\n".repeat(60)}? Ada wants to list files`;
  queue(command(sly), say("ok"));
  const job = mun(["run", "do it"], { cwd: folder(top, "sly"), env, rows: 30, cols: 60 });
  const rows = await job.sees(/n deny/);
  const text = rows.join("\n");
  const joined = rows.filter((r) => r.startsWith("  | ")).map((r) => r.slice(4)).join(" ").replace(/\s+/g, " ");
  for (const bit of ["\\u{1b}[8m; echo hidden", "\\u{d}", "\\u{202e}", "(300 spaces)", "(59 empty lines)", "echo far"]) assert.ok(joined.includes(bit), `${bit} in\n${text}`);
  assert.ok(rows.includes("  | ? Ada wants to list files"));
  assert.equal(rows.filter((r) => /^\?/.test(r)).length, 1);
  assert.ok(rows.every((r) => r.length < 60));
  await pause(600);
  job.key("n");
  await pause(50);
  job.key("\r");
  await job.done;

  queue(command(Array.from({ length: 80 }, (_, i) => `echo ${i}`).join("\n")), say("ok"));
  const long = mun(["run", "do it"], { cwd: folder(top, "sly"), env, rows: 30 });
  await long.sees(/This is 80 lines long\. Scroll up to read all of it\.\n {2}y allow once/);
  assert.match(look(long.out).join("\n"), /\| echo 0\n[\s\S]*\| echo 79\n/);
  await pause(600);
  long.key("n");
  await pause(50);
  long.key("\r");
  await long.done;
});

test("Ctrl+C stops the job and its command", tty, async () => {
  const env = fresh();
  const cwd = folder(top, "stop");
  queue(command("while :; do echo x >> beat.txt; sleep 0.1; done"));
  const job = mun(["run", "wait", "--allow", "commands"], { cwd, env, rows: 30 });
  const beats = () => fs.statSync(path.join(cwd, "beat.txt"), { throwIfNoEntry: false })?.size;
  await until(beats);
  job.key("\x03");
  const { code, out } = await job.done;
  assert.equal(code, 130);
  assert.match(look(out).join("\n"), /Stopping\.[\s\S]*Stopped after/);
  const last = beats();
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(beats(), last);
  queue(command("sleep 60"));
  const plain = mun(["run", "wait", "--allow", "commands"], { cwd, env });
  await until(() => plain.out.includes("Allowed."));
  plain.child.kill("SIGTERM");
  assert.equal((await plain.done).code, 130);
  queue(say("hi"));
  assert.equal((await mun(["run", "hi"], { cwd, env }).done).code, 0);
});

test("Ctrl+C on an ask doesn't say that someone else answered", tty, async () => {
  const env = fresh();
  queue(command(slow));
  const job = mun(["run", "go"], { cwd: folder(top, "stops"), env, rows: 24 });
  await job.sees(/y once|once/);
  job.key("\x03");
  const { code } = await job.done;
  assert.equal(code, 130);
  const text = look(job.out).join("\n");
  assert.match(text, /Stopping\. Press Ctrl\+C again/);
  assert.doesNotMatch(text, /somewhere else/);
});

test("a mun that's stuck is told after a while", { skip: process.platform === "win32" && "nothing to freeze it with" }, async () => {
  const env = fresh();
  const { child } = await app(env);
  child.kill("SIGSTOP");
  const job = mun(["agents"], { cwd: top, env });
  const late = setTimeout(() => job.child.kill("SIGKILL"), 40000);
  const { code, err } = await job.done;
  clearTimeout(late);
  child.kill("SIGCONT");
  assert.equal(code, 1);
  assert.match(err, /mun is open but doesn't answer/);
});

test("with the app open the job runs there and either side can answer", tty, async () => {
  const env = fresh();
  const { api, token, child } = await app(env);
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "Mine", secret });
  const cwd = folder(top, "joined");
  queue(command("echo 1 > a.txt"), command("echo $PATH > path.txt"), say(`ok ${token}`));
  const job = mun(["run", "do it"], { cwd, env: { ...env, PATH: `/tmp/own-tools:${process.env.PATH}` }, rows: 30 });
  await job.sees(/n deny/);
  const { requests, agents, projects, project } = await api("GET", "/api/state");
  assert.equal(requests[0].target, "echo 1 > a.txt");
  assert.deepEqual(agents.map((a) => [a.name, a.folder, a.keyId]), [["Ada", cwd, key.id]]);
  assert.deepEqual(projects.map((p) => p.name), ["Main", "joined"]);
  assert.equal(project, "main");
  await api("POST", `/api/requests/${requests[0].id}`, { choice: "once" });
  await job.sees(/Answered somewhere else: Allowed once\.[\s\S]*n deny/);
  const busy = await mun(["run", "me too"], { cwd, env }).done;
  assert.match(busy.err, /Ada is still working on another job in this folder/);
  await pause(600);
  job.key("y");
  const { code, out } = await job.done;
  assert.equal(code, 0);
  assert.ok(!out.includes(token));
  assert.match(fs.readFileSync(path.join(cwd, "path.txt"), "utf8"), /^\/tmp\/own-tools:/);
  assert.equal(load(env, "running.json").pid, child.pid);
  child.kill("SIGTERM");
});

test("a program in your project never runs in place of Windows' own", { skip: process.platform !== "win32" }, async () => {
  const cwd = folder(top, "planted");
  fs.copyFileSync(process.execPath, path.join(cwd, "powershell.exe"));
  const env = fresh();
  fs.mkdirSync(env.MUN_HOME, { recursive: true });
  fs.writeFileSync(path.join(env.MUN_HOME, "running.json"), JSON.stringify({ pid: process.pid, at: Date.now() - process.uptime() * 1000 }));
  const { NoDefaultCurrentDirectoryInExePath: off, ...rest } = process.env;
  assert.equal(execFileSync(process.execPath, ["-p", 'require("node:child_process").execFileSync("powershell.exe", ["-p", "7*7"], { encoding: "utf8" })'], { cwd, env: { ...rest, ...env }, encoding: "utf8" }).trim(), "49");
  const code = `import(${JSON.stringify(new URL("../src/log.js", import.meta.url).href)}).then((l) => console.log(l.holder()?.pid))`;
  assert.equal(execFileSync(process.execPath, ["-e", code], { cwd, env: { ...rest, ...env }, encoding: "utf8" }).trim(), String(process.pid));
});

test("closing the terminal leaves the job to the app, and your rules still ask", async () => {
  const env = fresh();
  const { api, child } = await app(env);
  await api("POST", "/api/keys", { provider: "anthropic", label: "Mine", secret });
  await api("POST", "/api/rules", { how: "ask", text: "Write files", agentId: "", kind: "path", target: "x.txt" });
  const cwd = folder(top, "left");
  queue(use("write_file", { path: "x.txt", content: "1" }), command("echo 1 > a.txt"), say("ok"));
  const job = mun(["run", "do it", "--allow", "all"], { cwd, env });
  const got = await job.done;
  assert.equal(got.code, 0, got.err);
  assert.match(got.out, /wants to write a file\n {2}\| x\.txt\n[\s\S]*Your rule: Write files\n {2}Denied\. One of your rules says to ask you first\./);
  assert.ok(!fs.existsSync(path.join(cwd, "x.txt")) && fs.existsSync(path.join(cwd, "a.txt")));

  queue([{ text: "Slowly." }, { tool: "run_command", input: { command: slow, reason: "wait" } }], say("ok"));
  const cut = mun(["run", "wait", "--allow", "commands"], { cwd, env });
  await until(() => cut.out.includes("Allowed."));
  cut.child.kill("SIGKILL");
  await cut.done;
  await pause(300);
  const [a] = (await api("GET", "/api/state")).agents;
  assert.equal(a.status, "working");
  await api("POST", `/api/agents/${a.id}/stop`);
  await until(async () => (await api("GET", "/api/state")).agents[0].status === "idle");
  queue(say("still here"));
  assert.equal((await mun(["run", "hi"], { cwd, env }).done).code, 0);
  child.kill("SIGTERM");
});

test("undo and a budget leave what you did in the app alone", async () => {
  const env = fresh();
  const { api, child } = await app(env);
  await api("POST", "/api/keys", { provider: "anthropic", label: "Mine", secret });
  const cwd = folder(top, "after", { "a.txt": "1", "b.txt": "1" });
  const has = (f) => fs.readFileSync(path.join(cwd, f), "utf8");
  queue(command('node -e "setTimeout(() => {}, 1500)"'), use("write_file", { path: "a.txt", content: "job" }), say("ok"));
  const job = mun(["run", "go", "-b", "5", "--allow", "all"], { cwd, env });
  const p = await until(async () => (await api("GET", "/api/state")).projects.find((p) => p.name === "after" && p.cap));
  await api("PATCH", `/api/projects/${p.id}`, { cap: 20, current: true });
  assert.equal((await job.done).code, 0, job.out + job.err);
  const cap = async () => (await api("GET", "/api/state")).projects.find((x) => x.id === p.id).cap;
  assert.equal(await cap(), 20);

  const tell = async (path, content) => {
    queue(use("write_file", { path, content }), say("ok"));
    await api("POST", "/api/chat", { to: "Ada", text: "more", project: p.id });
    await until(async () => has(path) === content && (await api("GET", "/api/state")).agents[0].status === "idle");
  };
  await tell("b.txt", "app");
  await tell("a.txt", "app");
  const no = await mun(["undo"], { cwd, env }).done;
  assert.match(no.err, /a\.txt changed again after that job\. Undo that in the app first\./);
  const [a] = (await api("GET", "/api/state")).agents;
  const { changes } = await api("GET", `/api/agents/${a.id}/changes`);
  await api("POST", `/api/agents/${a.id}/undo`, { change: changes.at(-1).id });
  const yes = await mun(["undo"], { cwd, env }).done;
  assert.equal(yes.out, "Put back 1 file.\n  a.txt\n", yes.err);
  assert.deepEqual([has("a.txt"), has("b.txt")], ["1", "app"]);
  child.kill("SIGTERM");
});

test("undo leaves later work alone after a job that was cut off", { skip: process.platform === "win32" }, async () => {
  const env = fresh();
  const cwd = folder(top, "cut", { "a.txt": "1", "b.txt": "1" });
  const has = (f) => fs.readFileSync(path.join(cwd, f), "utf8");
  queue(use("write_file", { path: "a.txt", content: "job" }), command("sleep 30"));
  const job = mun(["run", "go", "--allow", "all"], { cwd, env: { ...env, ANTHROPIC_API_KEY: secret } });
  await until(() => has("a.txt") === "job" && job.out.includes("sleep 30"));
  job.child.kill("SIGKILL");
  await job.done;
  const { api, child } = await app(env);
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "Mine", secret });
  const [a] = (await api("GET", "/api/state")).agents;
  await api("PATCH", `/api/agents/${a.id}`, { keyId: key.id, model: a.model });
  queue(use("write_file", { path: "b.txt", content: "app" }), say("ok"));
  await api("POST", "/api/chat", { to: "Ada", text: "more", project: a.project });
  await until(async () => has("b.txt") === "app" && (await api("GET", "/api/state")).agents[0].status === "idle");
  const back = await mun(["undo"], { cwd, env }).done;
  assert.equal(back.out, "Put back 1 file.\n  a.txt\n", back.err);
  assert.deepEqual([has("a.txt"), has("b.txt")], ["1", "app"]);
  child.kill("SIGTERM");
});

test("an agent isn't over budget once its job is over", async () => {
  const env = fresh();
  const { api, child } = await app(env);
  await api("POST", "/api/keys", { provider: "anthropic", label: "Mine", secret });
  queue(command("echo hi"), say("never"));
  const got = await mun(["run", "go", "-b", "0.0001", "--allow", "all"], { cwd: folder(top, "spent"), env }).done;
  assert.match(got.out, /It ran out of budget/);
  const [a] = (await api("GET", "/api/state")).agents;
  assert.equal(a.status, "idle");
  assert.equal(mock.queue.anthropic.length, 1);
  child.kill("SIGKILL");
  await once(child, "exit");

  const projects = load(env, "projects.json").map((p) => (p.id === a.project ? { ...p, cap: 0.0001, before: 0 } : p));
  fs.writeFileSync(path.join(env.MUN_HOME, "projects.json"), JSON.stringify(projects));
  fs.writeFileSync(path.join(env.MUN_HOME, "agents", a.id, "rest.json"), JSON.stringify({ status: "budget", until: 0, again: true }));
  const next = await app(env);
  const now = await next.api("GET", "/api/state");
  assert.equal(now.agents[0].status, "idle");
  assert.equal(now.projects.find((p) => p.id === a.project).cap, 0);
  assert.equal(mock.queue.anthropic.length, 1);
  next.child.kill("SIGTERM");
});

test("closing the app in the middle ends the job with 1", async () => {
  const env = fresh();
  const { api, child } = await app(env);
  await api("POST", "/api/keys", { provider: "anthropic", label: "Mine", secret });
  queue(command(slow));
  const job = mun(["run", "wait", "--allow", "commands"], { cwd: folder(top, "closed"), env });
  await until(() => job.out.includes("Allowed."));
  child.kill("SIGKILL");
  const { code, err } = await job.done;
  assert.equal(code, 1);
  assert.match(err, /mun closed before the job was done/);
});

test("many jobs at once share one mun and all finish", async () => {
  const env = fresh();
  queue(...Array.from({ length: 5 }, () => say("done")));
  const all = await Promise.all(Array.from({ length: 5 }, (_, i) => mun(["run", "hello", "--json"], { cwd: folder(top, `many-${i}`), env }).done));
  assert.deepEqual(all.map((x) => x.code), [0, 0, 0, 0, 0], all.map((x) => x.err + x.out).join("\n"));
  for (const x of all) assert.equal(records(x).at(-1).said, "done");
  assert.equal(load(env, "agents.json").length, 5);
  assert.ok(!fs.existsSync(path.join(env.MUN_HOME, "running.json")));
  assert.ok(!fs.existsSync(path.join(env.MUN_HOME, "opening")));
});

test("the web version says a terminal job is running", async () => {
  const env = fresh();
  queue(command(slow));
  const job = mun(["run", "wait", "--allow", "commands"], { cwd: folder(top, "held"), env });
  await until(() => job.out.includes("Allowed."));
  const other = await mun([], { cwd: top, env: { ...env, MUN_NO_OPEN: "1" } }).done;
  assert.equal(other.code, 1);
  assert.match(other.err, /A mun job is running in a terminal/);
  job.child.kill("SIGKILL");
  await job.done;
});
