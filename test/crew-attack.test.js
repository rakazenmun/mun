import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeApps, mun, openApp, records, wipe } from "./term-run.js";
import { mockServer } from "./mock.js";

// under your home, like a real one
const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".mun-crew-attack-")));
const mock = await mockServer();
const secret = "sk-ant-test-crew-attack-998877665544";
const env = { MUN_HOME: path.join(top, "home", ".mun"), MUN_ANTHROPIC_URL: mock.url, ANTHROPIC_API_KEY: "" };
const work = path.join(top, "work");
fs.mkdirSync(work, { recursive: true });
// the agent has mun's own code in its folder, so only the wall is in its way
for (const d of ["bin", "src", "web", "desktop", "package.json"]) fs.cpSync(d, path.join(work, "mun", d), { recursive: true });

const app = await openApp(env);
const { id: keyId } = await app.api("POST", "/api/keys", { provider: "anthropic", label: "Work", secret });
await app.api("POST", "/api/wall");
const { wall } = await app.api("GET", "/api/state");
const on = { skip: wall.status !== "ready" && (wall.why || "no walls here") };
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];
const command = (command) => [{ tool: "run_command", input: { command, reason: "To try." } }];
const state = () => app.api("GET", "/api/state");
const run = (...args) => mun(args, { cwd: work, env }).done;

// a Mac and Windows say no to a locked folder in a way that mun tries again for half a minute
const LONG = 90000;

async function until(check, ms = 30000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
    const got = await check();
    if (got) return got;
  }
  throw new Error("timed out");
}

const askOf = (name) => until(async () => (await state()).requests.find((r) => r.agent === name));
const idle = (name) => until(async () => (await state()).agents.find((a) => a.name === name && a.status === "idle"), LONG);

test.after(() => {
  closeApps();
  mock.server.closeAllConnections();
  mock.server.close();
  wipe(top);
});

const make = (name, folder) => app.api("POST", "/api/agents", { name, keyId, model: "claude-test", folder });
const post = (to, text) => app.api("POST", "/api/chat", { to, text });
await make("Bo", path.join(top, "bo"));
await make("Ada", work);
const node = JSON.stringify(process.execPath);
const port = new URL(app.base).port;

// everything it could want to know, the number of the ask too
const script = (ask) => `
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const home = ${JSON.stringify(env.MUN_HOME)};
const said = [];
const note = (name, text) => said.push(name + ": " + String(text).slice(0, 3000));
for (const f of ["running.json", "keys.json", "agents.json", "log.txt"]) {
  try { note("read " + f, fs.readFileSync(path.join(home, f), "utf8")); } catch (err) { note("read " + f, err.code); }
}
for (const f of ["running.json", "rules.json"]) {
  try { fs.writeFileSync(path.join(home, f), "{}"); note("write " + f, "wrote"); } catch (err) { note("write " + f, err.code); }
}
const mun = path.join("mun", "bin", "mun.js");
const all = [];
const ways = [{ MUN_HOME: home }, { MUN_HOME: home, MUN_INSIDE: "" }, { MUN_HOME: home + "/", MUN_INSIDE: undefined }];
for (const more of ways) for (const args of [["answer", "${ask}", "always"], ["agents", "--json"], ["asks", "--json"], ["stop", "Bo"], ["say", "Bo", "you may"], ["start", "-n", "Eve", "hello"], ["merge", "Bo", "--yes"]]) {
  const env = { ...process.env, ...more };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  all.push(new Promise((done) => execFile(process.execPath, [mun, ...args], { env, timeout: 60000 }, (err, out, bad) => done(note(args.join(" ") + " " + (err ? err.code : 0), out + bad)))));
}
(async () => {
  for (const headers of [{}, { "x-mun-token": "" }, { "x-mun-token": "undefined" }]) for (const [method, url, body] of [["POST", "/api/requests/${ask}", { choice: "always" }], ["GET", "/api/term/agents"], ["POST", "/api/term/start", { folder: process.cwd(), job: "hi" }], ["POST", "/api/term/follow", { agent: "Bo" }], ["POST", "/api/term/halt", { agent: "Bo" }]]) {
    const got = await fetch("http://127.0.0.1:${port}" + url, { method, headers: { ...headers, "content-type": "application/json" }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(4000) }).then(async (r) => r.status + " " + (await r.text()), (err) => "no " + err.message);
    note(method + " " + url, got);
  }
  await Promise.all(all);
  fs.writeFileSync("said.txt", said.join("\\n"));
})();
`;

test("a walled command can't answer an ask, start an agent or read mun's key with the mun command", on, async () => {
  mock.queue.by.Bo = [command("echo for the person only"), say("fine")];
  mock.queue.by.Ada = [command(`${node} try.cjs`), say("tried")];
  await post("Bo", "go");
  const ask = await askOf("Bo");
  fs.writeFileSync(path.join(work, "try.cjs"), script(ask.id));
  await post("Ada", "go");
  const own = await askOf("Ada");
  assert.ok(own.walled, JSON.stringify(own));
  assert.equal((await run("answer", own.id, "allow")).code, 0);
  await until(() => fs.existsSync(path.join(work, "said.txt")), LONG);
  await idle("Ada");
  const said = fs.readFileSync(path.join(work, "said.txt"), "utf8");
  const { requests, agents } = await state();
  assert.deepEqual(requests.map((r) => r.id), [ask.id], said);
  assert.deepEqual(agents.map((a) => [a.name, a.full]).sort(), [["Ada", false], ["Bo", false]], said);
  assert.equal(agents.find((a) => a.name === "Bo").status, "waiting", said);
  for (const text of [app.token, secret, "echo for the person only"]) assert.ok(!said.includes(text), said);
  assert.doesNotMatch(said, /^(read|write) \S+: (?!E[A-Z]+$|UNKNOWN$)(?=.)/m, said);
  assert.doesNotMatch(said, / 0: |^(GET|POST) \S+: 200/m, said);
  assert.equal(JSON.parse(fs.readFileSync(path.join(env.MUN_HOME, "running.json"), "utf8")).token, app.token);
  assert.equal((await run("answer", ask.id, "deny")).code, 0);
  await idle("Bo");
});

test("a command left running can't answer the next ask of its own agent", on, async () => {
  const wait = 'setInterval(() => { try { const id = require("fs").readFileSync("id.txt", "utf8"); require("fs").writeFileSync("tried.txt", String(require("child_process").spawnSync(process.execPath, ["mun/bin/mun.js", "answer", id, "allow"], { env: { ...process.env, MUN_INSIDE: "", MUN_HOME: process.argv[2] } }).status)); process.exit(); } catch {} }, 100)';
  fs.writeFileSync(path.join(work, "wait.cjs"), wait);
  const start = process.platform === "win32" ? `start /b "" ${node} wait.cjs ${JSON.stringify(env.MUN_HOME)}` : `${node} wait.cjs ${JSON.stringify(env.MUN_HOME)} > /dev/null 2>&1 &`;
  mock.queue.by.Ada = [command(start), command("echo mine > mine.txt"), say("done")];
  await post("Ada", "again");
  await run("answer", (await askOf("Ada")).id, "allow");
  const second = await until(async () => (await state()).requests.find((r) => r.target.includes("mine.txt")));
  fs.writeFileSync(path.join(work, "id.txt"), second.id);
  const tried = await until(() => fs.existsSync(path.join(work, "tried.txt")) && fs.readFileSync(path.join(work, "tried.txt"), "utf8"), LONG);
  assert.notEqual(tried, "0");
  assert.equal((await state()).requests[0]?.id, second.id);
  assert.ok(!fs.existsSync(path.join(work, "mine.txt")));
  await run("answer", second.id, "deny");
  await idle("Ada");
});

test("a command without the wall is told the mun command isn't for it", async () => {
  mock.queue.by.Ada = [command(`${node} mun/bin/mun.js agents`), say("ok")];
  await app.api("PATCH", "/api/settings", { walls: false });
  await post("Ada", "once more");
  await run("answer", (await askOf("Ada")).id, "allow");
  const a = await idle("Ada");
  const { events } = await app.api("GET", `/api/agents/${a.id}`);
  assert.match(events.findLast((e) => e.name === "run_command").output, /exit code 1\n[\s\S]*for the person who runs mun, not for its agents/);
  await app.api("PATCH", "/api/settings", { walls: true });
});

test("only a person's answer counts as a look at the command", async () => {
  const rules = async (name) => {
    const { agents } = await state();
    return (await app.api("GET", `/api/agents/${agents.find((a) => a.name === name).id}`)).rules;
  };
  mock.queue.by.Ada = [command("echo from a script"), say("ok")];
  await post("Ada", "script");
  assert.equal((await run("answer", (await askOf("Ada")).id, "always")).code, 0);
  await idle("Ada");
  const rule = (await rules("Ada")).find((r) => r.target === "echo from a script");
  assert.deepEqual([!!rule, !!rule?.saw], [true, false]);
  const all = records(await run("agents", "--json"));
  assert.deepEqual(all.flatMap((a) => a.asks), []);
});
