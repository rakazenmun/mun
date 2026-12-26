import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fakeApps } from "./apps/setup.js";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-accounts-")));
const user = path.join(root, "user");
fs.mkdirSync(user);
Object.assign(process.env, { MUN_HOME: path.join(user, ".mun"), HOME: user, USERPROFILE: user, MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_LEFT_MS: "300", MUN_LOOK_MS: "50", ANTHROPIC_API_KEY: "sk-computer", OPENAI_API_KEY: "sk-computer" });
for (const k of ["CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete process.env[k];
const fake = fakeApps();
const { start } = await import("../src/server.js");
const { closeAll } = await import("../src/providers/apps/session.js");
const { shut } = await import("../src/providers/apps/codex.js");
const jobs = await import("../src/jobs.js");
const store = await import("../src/store.js");
const server = await start({ port: 0 });

async function api(method, at, data) {
  const res = await fetch(`http://localhost:${server.address().port}${at}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}

async function until(check, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
}

const HOUR = 36e5;
const secs = (ms) => Math.round((Date.now() + ms) / 1000);
const state = () => api("GET", "/api/state");
const open = (id) => api("GET", `/api/agents/${id}`);
const said = async (from) => (await state()).chat.filter((m) => m.from === from).at(-1)?.text;
const used = async (id) => (await state()).left[id]?.rows.map((r) => [r.id, r.used]);
const win = process.platform === "win32";
const claude = (percent) => [{ kind: "session", percent, resets_at: new Date(secs(2 * HOUR) * 1000).toISOString() }];
const codex = (usedPercent) => ({ rateLimits: { limitId: "codex", primary: { usedPercent, windowDurationMins: 300, resetsAt: secs(HOUR) } } });
const out = { auth: { loggedIn: false, authMethod: "none" }, account: { account: null } };
const both = (steps, more) => fake.set("claude", steps, more) || fake.set("codex", steps, more);
const opened = (app) => fake.log(app).filter((x) => (app === "claude" ? x.sid : x.start)).map((x) => x.home);
const ids = {};
const pair = {};

test.after(() => {
  closeAll();
  shut();
  server.close();
});

for (const [app, file, dir, env, login] of [["claudecode", "claude", ".claude-work", "CLAUDE_CONFIG_DIR", "claude auth login"], ["codex", "codex", ".codex-work", "CODEX_HOME", "codex login"]]) {
  const name = { claudecode: "Claude Code", codex: "Codex" }[app];

  test(`${app}: a second account gets its own folder and says how to sign in`, async () => {
    fake.set(file, [], { homes: { [dir]: out } });
    await api("POST", "/api/clis");
    const { id } = await api("POST", "/api/accounts", { provider: app, name: "Work" });
    ids[app] = id;
    const at = path.join(user, dir);
    assert.ok(fs.statSync(at).isDirectory());
    if (!win) assert.equal(fs.statSync(at).mode & 0o777, 0o700);
    const { keys, clis } = await state();
    const all = keys.filter((k) => k.app).map((k) => k.label);
    assert.equal(all[all.indexOf(name) + 1], `${name} Work`);
    assert.deepEqual([clis[app].status, clis[id].status], ["ready", "signedout"]);
    assert.equal(clis[id].run, win ? `cmd /c "set ${env}=${at}&& ${login}"` : `${env}='${at}' ${login}`);
    assert.equal(clis[app].run, undefined);
    fake.wipe(file);
    const PATH = [fake.dir, process.env.PATH].join(path.delimiter);
    const shells = win ? [["cmd", ["/d", "/s", "/c", `"${clis[id].run}"`]], ["powershell", ["-NoProfile", "-Command", clis[id].run]]] : [["sh", ["-c", clis[id].run]]];
    for (const [sh, args] of shells) spawnSync(sh, args, { env: { ...process.env, PATH }, input: "", windowsVerbatimArguments: sh === "cmd" });
    const ran = fake.log(file).filter((x) => (x.args || x.start)?.join(" ") === login.split(" ").slice(1).join(" "));
    assert.deepEqual(ran.map((x) => x.home), shells.map(() => dir), "the command works as shown");
    fake.set(file);
    assert.equal((await api("POST", "/api/clis")).clis[id].status, "ready");
    assert.deepEqual(fs.readdirSync(at), [], "mun puts nothing in the account's folder");
  });

  test(`${app}: each agent runs on its own account and a computer-wide key doesn't win over it`, async () => {
    fake.wipe(file);
    shut();
    const a = await api("POST", "/api/agents", { keyId: app, name: `${file}One`, model: "default" });
    const b = await api("POST", "/api/agents", { keyId: ids[app], name: `${file}Two`, model: "default" });
    for (const [x, home] of [[a, ""], [b, dir]]) {
      fake.set(file, [[{ text: `From ${home || "main"}.` }]]);
      await api("POST", "/api/chat", { to: x.name, text: "hi" });
      await until(async () => (await said(x.name)) === `From ${home || "main"}.`);
      await until(async () => (await open(x.id)).agent.status === "idle");
    }
    assert.deepEqual([...new Set(opened(file))], ["", dir]);
    const last = fake.log(file).findLast((x) => (file === "claude" ? x.sid : x.start) && x.home === dir);
    assert.equal(file === "claude" ? last.env.key : last.key, undefined);
    const first = fake.log(file).find((x) => (file === "claude" ? x.sid : x.start) && !x.home);
    assert.equal(file === "claude" ? first.env.key : first.key, "sk-computer");
    pair[file] = [a, b];
  });

  test(`${app}: each account shows its own limits`, async () => {
    const at = file === "claude" ? claude : codex;
    fake.set(file, [], { limits: at(90), homes: { [dir]: { limits: at(20) } } });
    await new Promise((r) => setTimeout(r, 350));
    await api("POST", "/api/left");
    await until(async () => (await used(app))?.[0][1] === 90 && (await used(ids[app]))?.[0][1] === 20);
    assert.deepEqual([await used(app), await used(ids[app])], [[["five", 90]], [["five", 20]]]);
  });

  test(`${app}: a used-up account waits and mun doesn't move the agent to the other one`, async () => {
    const [a] = pair[file];
    fake.wipe(file);
    const at = secs(1500);
    fake.set(file, [file === "claude" ? { error: "rate_limit", text: "Limit.", reset: at } : { error: { message: "Limit.", codexErrorInfo: "usageLimitExceeded" }, rate: { limitId: "codex", primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: at } } }, [{ text: "Back." }]]);
    await api("POST", "/api/chat", { to: a.name, text: "go" });
    await until(async () => (await open(a.id)).agent.status === "limit");
    const { agent } = await open(a.id);
    assert.equal(agent.keyId, app);
    await until(async () => (await said(a.name)) === "Back.");
    assert.ok(!opened(file).includes(dir), "nothing ran on the second account");
  });

  test(`${app}: an agent you move goes on in the other account with its chat`, async () => {
    const [a] = pair[file];
    await until(async () => (await open(a.id)).agent.status === "idle");
    await api("PATCH", `/api/agents/${a.id}`, { keyId: ids[app] });
    fake.wipe(file);
    fake.set(file, [[{ text: "Moved." }]]);
    await api("POST", "/api/chat", { to: a.name, text: "and now" });
    await until(async () => (await said(a.name)) === "Moved.");
    const heard = fake.log(file).find((x) => x.heard);
    assert.match(JSON.stringify(heard.heard), /new session of a chat[\s\S]*Back\.[\s\S]*and now/);
    if (file === "claude") {
      const log = fake.log(file).find((x) => x.sid);
      assert.deepEqual([log.home, log.resume], [dir, false], "the old session is in the other account's folder");
    }
  });

  test(`${app}: an account goes away without its folder`, async () => {
    await assert.rejects(api("DELETE", `/api/keys/${ids[app]}`), /agents first/);
    await assert.rejects(api("DELETE", `/api/keys/${app}`), /built in/);
    for (const x of pair[file]) await api("PATCH", `/api/agents/${x.id}`, { keyId: app });
    await api("DELETE", `/api/keys/${ids[app]}`);
    const now = await state();
    assert.ok(!now.keys.some((k) => k.id === ids[app]) && !now.clis[ids[app]] && !now.left[ids[app]]);
    assert.ok(fs.existsSync(path.join(user, dir)));
    await new Promise((r) => setTimeout(r, 200));
    fake.set(file, [[{ text: "Home." }]]);
    await api("POST", "/api/chat", { to: pair[file][0].name, text: "still here?" });
    await until(async () => (await said(pair[file][0].name)) === "Home.");
  });
}

test("a folder that already has an account, or that an agent can read, is refused", async () => {
  both([]);
  const add = (more) => api("POST", "/api/accounts", { provider: "claudecode", name: "Side", ...more });
  await assert.rejects(add({ provider: "openai" }), /Pick an app/);
  await assert.rejects(add({ name: " " }), /name/);
  await assert.rejects(add({ dir: "work" }), /full folder path/);
  await assert.rejects(add({ dir: "~/.claude" }), /first Claude Code account/);
  await assert.rejects(add({ dir: "~/.mun/x" }), /could read/);
  await assert.rejects(add({ dir: user }), /could read/);
  const a = await api("POST", "/api/agents", { keyId: "test", name: "Near", model: "mun-test", folder: path.join(root, "work") });
  await assert.rejects(add({ dir: path.join(a.folder, "acc") }), /could read/);
  assert.ok(!fs.existsSync(path.join(a.folder, "acc")));
  const side = path.join(root, "side");
  fs.mkdirSync(side);
  await api("POST", `/api/agents/${a.id}/folders`, { folder: side });
  await assert.rejects(add({ dir: path.join(side, "acc") }), /could read/);
  const { id } = await add({});
  await assert.rejects(add({ name: "side", dir: "~/other" }), /already a Claude Code side/);
  await assert.rejects(add({ name: "Third", dir: "~/.claude-side" }), /Another account/);
  const third = await add({ name: "Third" });
  assert.deepEqual((await state()).keys.filter((k) => k.app).map((k) => k.label), ["Claude Code", "Claude Code Side", "Claude Code Third", "Codex", "GitHub Copilot", "OpenCode", "Pi"]);
  for (const x of [id, third.id]) await api("DELETE", `/api/keys/${x}`);
});

test("what a job takes is learned for each account, since plans differ in size", async () => {
  const { nameOf } = await import("../web/scores.js");
  const by = [{ provider: "codex", model: nameOf("codex", "default"), pay: "plan" }];
  const one = store.getKey("codex");
  for (let i = 0; i < 6; i++) {
    const j = { id: `j${i}`, agent: "x", state: "done", by };
    jobs.all().push(j);
    jobs.share(j.id, i % 2 ? "codex" : "other", "five", i % 2 ? 10 : 40);
  }
  assert.deepEqual(jobs.usual(one, "default", false), { five: 10 });
  assert.deepEqual(jobs.usual({ ...one, id: "other" }, "default", false), { five: 40 });
});

test("a codex sign-in that runs out is read again after you sign in, with an idle agent open", async () => {
  const a = await api("POST", "/api/agents", { keyId: "codex", name: "Idle", model: "default" });
  fake.set("codex", [{ error: { message: "Signed out.", codexErrorInfo: "unauthorized" } }], { account: { account: null } });
  await api("POST", "/api/chat", { to: "Idle", text: "hi" });
  await until(async () => (await open(a.id)).agent.status === "error");
  assert.equal((await state()).clis.codex.status, "signedout");
  fake.set("codex", [[{ text: "Back in." }]]);
  assert.equal((await api("POST", "/api/clis")).clis.codex.status, "ready");
  await api("POST", "/api/chat", { to: "Idle", text: "again" });
  await until(async () => (await said("Idle")) === "Back in.");
});

test("a message sent right after a codex sign-in runs out doesn't go to the closing program", async () => {
  const a = await api("POST", "/api/agents", { keyId: "codex", name: "Quick", model: "default" });
  fake.set("codex", [{ error: { message: "Signed out.", codexErrorInfo: "unauthorized" } }, [{ text: "Heard you." }]], { linger: 1500 });
  await api("POST", "/api/chat", { to: "Quick", text: "hi" });
  await until(async () => (await open(a.id)).agent.status === "error");
  assert.match((await open(a.id)).events.at(-1).text, /isn't signed in/);
  await api("POST", "/api/chat", { to: "Quick", text: "again" });
  await until(async () => (await said("Quick")) === "Heard you.", 5000);
});
