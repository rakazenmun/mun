import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fakeApps } from "./apps/setup.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-apps-"));
process.env.MUN_HOME = home;
process.env.MUN_TEST_MODEL = "1";
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.CLAUDECODE = "1";
const fake = fakeApps(["claude", "codex", "copilot", "opencode", "pi"]);
const { start } = await import("../src/server.js");
const { closeAll } = await import("../src/providers/apps/session.js");
const { shut } = await import("../src/providers/apps/codex.js");
const store = await import("../src/store.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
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

const file = { claudecode: "claude", codex: "codex", copilot: "copilot", opencode: "opencode", pi: "pi" };
const login = { claudecode: "claude", codex: "codex", copilot: "copilot login", opencode: "opencode auth login", pi: "pi" };
const whole = ["copilot", "opencode", "pi"];
const open = (id) => api("GET", `/api/agents/${id}`);
const idle = (id, n = 0) => until(async () => {
  const a = await open(id);
  return ["idle", "error", "limit"].includes(a.agent.status) && a.events.length > n && a;
});
const say = (to, text) => api("POST", "/api/chat", { to, text });
const ask = () => until(async () => (await api("GET", "/api/state")).requests[0]);
const answer = (r, choice, why) => api("POST", `/api/requests/${r.id}`, { choice, why });
const mail = async (from) => (await api("GET", "/api/state")).chat.filter((m) => m.from === from).map((m) => [m.to, m.text]);
const tools = (a) => a.events.filter((e) => e.type === "tool").map((e) => [e.name, e.status]);
const heard = (app) => fake.log(file[app]).filter((x) => x.heard).map((x) => JSON.stringify(x.heard));

test.after(() => {
  closeAll();
  shut();
  server.close();
});

test("every app shows as signed in, and the ones that aren't say why", async () => {
  let { clis } = await api("POST", "/api/clis");
  assert.deepEqual([clis.claudecode.status, clis.claudecode.version, clis.claudecode.plan], ["ready", "2.1.357", true]);
  assert.deepEqual([clis.codex.status, clis.codex.version, clis.codex.plan], ["ready", "0.180.0", true]);
  fake.set("claude", [], { auth: { loggedIn: false, authMethod: "none" } });
  fake.set("codex", [], { account: { account: null } });
  ({ clis } = await api("POST", "/api/clis"));
  assert.deepEqual([clis.claudecode.status, clis.codex.status], ["signedout", "signedout"]);
  fake.set("claude", [], { auth: "error: unknown command auth" });
  assert.equal((await api("POST", "/api/clis")).clis.claudecode.status, "old");
  const bin = process.env.MUN_CLAUDE_BIN;
  process.env.MUN_CLAUDE_BIN = "";
  assert.equal((await api("POST", "/api/clis")).clis.claudecode.status, "missing");
  process.env.MUN_CLAUDE_BIN = bin;
  fake.set("claude");
  fake.set("codex");
  await api("POST", "/api/clis");
  assert.deepEqual(whole.map((id) => [clis[id].status, clis[id].version, clis[id].plan]), [["ready", "1.0.129", true], ["ready", "1.19.6", false], ["ready", "1.12.0", false]]);
  for (const id of whole) fake.set(id, [], { auth: false });
  ({ clis } = await api("POST", "/api/clis"));
  assert.deepEqual(whole.map((id) => [clis[id].status, clis[id].login, clis[id].type]), [["signedout", "copilot login", undefined], ["signedout", "opencode auth login", undefined], ["signedout", "pi", "/login"]]);
  for (const [id, version] of [["copilot", "0.0.400"], ["opencode", "1.14.9"], ["pi", "0.84.3"]]) fake.set(id, [], { version });
  ({ clis } = await api("POST", "/api/clis"));
  assert.deepEqual(whole.map((id) => clis[id].status), ["old", "old", "old"]);
  fake.set("pi", [], { version: "pi is 3.14159" });
  ({ clis } = await api("POST", "/api/clis"));
  assert.match(clis.pi.error, /may not be Pi/);
  for (const id of whole) fake.set(id);
  await api("POST", "/api/clis");
});

test("opencode: version 2 works too, with nothing of the person's own on and no server left behind", async () => {
  const v2 = { version: "opencode v2.6.7" };
  fake.set("opencode", [], v2);
  const a = await api("POST", "/api/agents", { keyId: "opencode", name: "Newer", model: "default" });
  await say("Newer", "hi");
  await until(async () => (await open(a.id)).agent.status === "error");
  assert.equal((await open(a.id)).events.at(-1).text, "OpenCode was updated. Send the message again.");
  assert.deepEqual(heard("opencode"), []);
  fake.wipe("opencode");
  fake.set("opencode", [[{ tool: "write_file", input: { path: "a.txt", content: "hi" } }], [{ text: "Wrote it." }]], v2);
  await say("Newer", "write a.txt");
  await until(async () => (await mail("Newer")).at(-1)?.[1] === "Wrote it.");
  assert.equal((await idle(a.id)).spend.total.input, 2000);
  assert.deepEqual(fake.log("opencode").filter((x) => x.off !== undefined), [{ off: true, plugins: ["-*", "opencode.*"] }]);
  assert.deepEqual(fake.log("opencode").filter((x) => x.background), []);
  fake.set("opencode", [], v2);
  assert.equal((await api("POST", "/api/clis")).clis.opencode.version, "2.6.7");
  fake.set("opencode");
  await api("POST", "/api/clis");
});

for (const app of Object.keys(file)) {
  const name = { claudecode: "Clo", codex: "Cody", copilot: "Cope", opencode: "Opie", pi: "Pia" }[app];
  const f = file[app];
  let id;

  test(`${app}: thinking, a file and a plain answer show like any agent's`, async () => {
    ({ id } = await api("POST", "/api/agents", { keyId: app, name, model: "default", role: "Coder" }));
    const { agent } = await open(id);
    fs.writeFileSync(path.join(agent.folder, "CLAUDE.md"), "Always use tabs.");
    fake.wipe(f);
    fake.set(f, [[{ think: "I'll write it." }, { tool: "write_file", input: { path: "a.txt", content: "hi\n" } }], [{ text: "Wrote a.txt." }]]);
    await say(name, "write a.txt");
    const r = await ask();
    assert.deepEqual([r.kind, r.detail], ["guide", "Always use tabs."]);
    assert.equal(heard(app).length, 0);
    await answer(r, "once");
    const a = await idle(id, 3);
    assert.equal(fs.readFileSync(path.join(agent.folder, "a.txt"), "utf8"), "hi\n");
    assert.ok(a.events.some((e) => e.type === "thinking" && e.text === "I'll write it." && e.end));
    assert.deepEqual(tools(a), [["write_file", "done"]]);
    assert.deepEqual((await mail(name)).at(-1), ["user", "Wrote a.txt."]);
    assert.ok(a.spend.total.input > 0 && a.spend.total.cached > 0 && a.spend.total.output > 0);
    assert.equal(a.spend.total.cost.toFixed(4), ["opencode", "pi"].includes(app) ? "0.0020" : "0.0000");
    if (whole.includes(app)) assert.deepEqual([a.spend.total.input, a.spend.total.cached, a.spend.total.output], [2000, 1800, 40]);
    assert.match(heard(app)[0], /> Always use tabs\.[\s\S]*user to you: write a\.txt/);
    assert.doesNotMatch(JSON.stringify(fake.log(f).filter((x) => !x.heard)), /Always use tabs/);
  });

  test(`${app}: works until a test passes, in the same session`, async () => {
    fake.wipe(f);
    fake.set(f, [[{ text: "Done." }], [{ tool: "write_file", input: { path: "ok", content: "x" } }], [{ text: "Done now." }]]);
    await api("PATCH", `/api/agents/${id}`, { full: true });
    await api("POST", `/api/agents/${id}/goal`, { text: "make it pass", command: `node -e "process.exit(require('fs').existsSync('ok') ? 0 : 7)"` });
    const g = await until(async () => (await api("GET", "/api/state")).goals.find((g) => g.agentId === id && ["pass", "stop"].includes(g.state)));
    // opencode ends a turn slower so the first result can reach it before its first try
    assert.deepEqual([g.state, app === "opencode" ? 2 : g.try], ["pass", 2]);
    assert.match(heard(app)[0], /make it pass[\s\S]*\[test\] When you finish your turn/);
    assert.match(heard(app)[1], /\[test\] [\s\S]*failed with exit code/);
    assert.equal(fake.log(f).filter((x) => x.args || x.opened).length, 0);
    await idle(id);
    await api("PATCH", `/api/agents/${id}`, { full: false });
  });

  test(`${app}: a second message goes to the same session`, async () => {
    fake.wipe(f);
    fake.set(f, [[{ text: "Second." }]]);
    await say(name, "and again");
    await until(async () => (await mail(name)).at(-1)[1] === "Second.");
    await idle(id);
    assert.equal(fake.log(f).filter((x) => x.args || x.opened).length, 0);
    assert.doesNotMatch(heard(app)[0], /write a\.txt|Always use tabs/);
  });

  test(`${app}: a new rule reaches a session that's already open, and stops its calls`, async () => {
    fake.wipe(f);
    fake.set(f, [[{ tool: "run_command", input: { command: "git push -f", reason: "ship" } }], [{ text: "Stopped." }]]);
    const rule = await api("POST", "/api/rules", { how: "never", text: "Push to git", agentId: id, kind: "command", target: "git push" });
    const n = (await open(id)).events.length;
    await say(name, "push it");
    const a = await idle(id, n + 2);
    assert.match(heard(app)[0], /instructions changed[\s\S]*- Never: Push to git/);
    assert.deepEqual(tools(a).at(-1), ["run_command", "denied"]);
    assert.match(JSON.stringify(fake.log(f).filter((x) => x.tool).at(-1).res), /The user's rule stops this: Push to git/);
    await api("DELETE", `/api/rules/${rule.id}`);
  });

  test(`${app}: a file outside its folder asks first, and a deny goes back with its reason`, async () => {
    const out = path.join(home, "..", `mun-out-${process.pid}-${app}.txt`);
    fs.writeFileSync(out, "outside");
    fake.wipe(f);
    fake.set(f, [[{ tool: "read_file", input: { path: out, reason: "Need it." } }], [{ tool: "read_file", input: { path: out } }], [{ text: "ok" }]]);
    const n = (await open(id)).events.length;
    await say(name, "read it");
    const r = await ask();
    assert.deepEqual([r.agent, r.kind, r.act, r.reason], [name, "path", "read", "Need it."]);
    assert.equal((await open(id)).agent.status, "waiting");
    await answer(r, "deny", "that one is private");
    await answer(await ask(), "always");
    const a = await idle(id, n + 3);
    assert.deepEqual(tools(a).slice(-2), [["read_file", "denied"], ["read_file", "done"]]);
    const back = fake.log(f).filter((x) => x.tool).map((x) => JSON.stringify(x.res));
    assert.match(back[0], /Their reason: that one is private/);
    assert.doesNotMatch(back[0], /outside"/);
    assert.match(back[1], /outside/);
    assert.equal(a.rules.length, 1);
    fs.rmSync(out);
  });

  test(`${app}: every command asks when boxes are off`, async () => {
    fake.set(f, [[{ tool: "run_command", input: { command: "echo hello", reason: "Say hi." } }], [{ text: "ran" }]]);
    const n = (await open(id)).events.length;
    await say(name, "run it");
    const r = await ask();
    assert.deepEqual([r.kind, r.target], ["command", "echo hello"]);
    await answer(r, "once");
    const a = await idle(id, n + 2);
    assert.match(a.events.findLast((e) => e.type === "tool").output, /hello/);
  });

  test(`${app}: messages go to other agents and come back`, async () => {
    const pal = await api("POST", "/api/agents", { keyId: "test", name: `Pal-${app}`, model: "mun-test" });
    fake.wipe(f);
    fake.set(f, [[{ tool: "send_message", input: { to: pal.name, text: "list your files" } }], [{ text: "Asked." }], [{ text: "It said hi." }]]);
    await say(name, `ask Pal-${app}`);
    await until(async () => (await mail(name)).some(([to, text]) => to === pal.name && text === "list your files"));
    await until(() => heard(app).some((h) => h.includes(`${pal.name} to you`)));
    await idle(id);
    assert.ok(!(await mail(name)).some(([, text]) => text === "Asked."));
  });

  test(`${app}: stop ends the turn in the app too, and the next message works`, async () => {
    fake.wipe(f);
    fake.set(f, [[{ think: "Long thought." }, { hang: true }], [{ text: "Back." }]]);
    const n = (await open(id)).events.length;
    await say(name, "think hard");
    await until(async () => (await open(id)).events.slice(n).some((e) => e.type === "thinking"));
    await api("POST", `/api/agents/${id}/stop`);
    await idle(id, n + 2);
    await until(() => fake.log(f).some((x) => x.interrupt));
    await say(name, "still there?");
    await until(async () => (await mail(name)).at(-1)[1] === "Back.");
  });

  test(`${app}: stop while an ask waits drops the ask`, async () => {
    fake.set(f, [[{ tool: "run_command", input: { command: "echo no", reason: "x" } }], [{ text: "Fine." }]]);
    await say(name, "run no");
    await ask();
    await api("POST", `/api/agents/${id}/stop`);
    await idle(id);
    assert.equal((await api("GET", "/api/state")).requests.length, 0);
    await say(name, "ok?");
    await until(async () => (await mail(name)).at(-1)[1] === "Fine.");
  });

  test(`${app}: a message sent while it works reaches the same turn`, async () => {
    fake.wipe(f);
    fake.set(f, [[{ tool: "run_command", input: { command: "echo one", reason: "x" } }], [{ text: "Both done." }]]);
    await say(name, "first");
    const r = await ask();
    await say(name, "also this");
    await answer(r, "once");
    await until(async () => (await mail(name)).at(-1)[1] === "Both done.");
    await idle(id);
    assert.ok([...heard(app).slice(1), ...fake.log(f).filter((l) => l.tool).map((l) => JSON.stringify(l.res))].some((h) => h.includes("also this")));
  });

  test(`${app}: an edited message starts a new session with the older chat in it`, async () => {
    const { events } = await open(id);
    const ev = events.findLast((e) => e.type === "msg" && e.dir === "in" && e.text === "first");
    fake.wipe(f);
    fake.set(f, [[{ text: "Edited." }]]);
    await api("POST", `/api/agents/${id}/rewind`, { n: ev.n, text: "changed" });
    await until(async () => (await mail(name)).at(-1)[1] === "Edited.");
    const [first] = heard(app);
    assert.match(first, /new session of a chat/);
    assert.match(first, /user to you: write a\.txt/);
    assert.match(first, /user to you: changed/);
    assert.doesNotMatch(first, /also this/);
  });

  test(`${app}: an app that dies says so and Retry picks up`, async () => {
    fake.set(f, []);
    const p = JSON.parse(fs.readFileSync(path.join(fake.dir, `${f}.json`), "utf8"));
    fs.writeFileSync(path.join(fake.dir, `${f}.json`), JSON.stringify({ ...p, steps: [{ die: true }, [{ text: "Alive." }]] }));
    const n = (await open(id)).events.length;
    await say(name, "crash");
    const a = await idle(id, n + 1);
    assert.match(a.events.at(-1).text, /closed before it finished/);
    await api("POST", `/api/agents/${id}/retry`);
    await until(async () => (await mail(name)).at(-1)[1] === "Alive.");
    await idle(id);
  });

  test(`${app}: a signed-out app and a used-up plan say what to do`, async () => {
    const reset = Math.round(Date.now() / 1000) + 3600;
    const bad = {
      claudecode: [{ error: "authentication_failed", text: "Not logged in" }, { error: "rate_limit", text: "limit", reset }],
      codex: [{ error: { message: "401", codexErrorInfo: "unauthorized" } }, { error: { message: "limit", codexErrorInfo: "usageLimitExceeded" }, rate: { primary: { usedPercent: 100, resetsAt: reset } } }],
      copilot: [{ error: "Authentication required" }, { error: "You have used all of your premium requests." }],
      opencode: [{ error: "Login required" }, { error: "Rate limit exceeded" }],
      pi: [{ error: "No API key found for fake" }, { error: "429 too many requests" }],
    }[app];
    fake.set(f, bad);
    await api("PATCH", `/api/agents/${id}`, { model: app === "opencode" ? "fake/limited" : "limited" });
    let n = (await open(id)).events.length;
    await say(name, "hi");
    let a = await idle(id, n + 1);
    assert.match(a.events.at(-1).text, /isn't signed in/);
    assert.match(a.events.at(-1).fix, new RegExp(`Run \`${login[app]}\` in a terminal`));
    n = a.events.length;
    await say(name, "hi");
    a = await until(async () => {
      a = await open(id);
      return a.agent.status === (whole.includes(app) ? "error" : "limit") && a.events.length > n + 1 && a;
    }).catch(() => assert.fail(`it was ${a.agent.status} after ${JSON.stringify(a.events.slice(-4))} and ${JSON.stringify(fake.log(f).slice(-6))}`));
    assert.match(a.events.at(-1).text, /usage limit is reached/);
    if (!whole.includes(app)) assert.ok(Math.abs(a.agent.until - reset * 1000) < 2000);
  });

  test(`${app}: a key instead of a plan counts dollars`, { skip: whole.includes(app) }, async () => {
    fake.set(f, [[{ text: "Paid." }]], app === "codex" ? { account: { account: { type: "apiKey" } } } : { auth: { loggedIn: true, authMethod: "api_key" } });
    shut();
    await api("POST", "/api/clis");
    const p = await api("POST", "/api/agents", { keyId: app, name: `Paid-${app}`, model: "default" });
    await say(p.name, "hi");
    const a = await idle(p.id, 1);
    assert.ok(a.spend.total.cost > 0);
    assert.equal(a.spend.total.priced, true);
    fake.set(f);
    shut();
    await api("POST", "/api/clis");
  });
}

for (const app of whole) {
  const f = file[app];

  test(`${app}: picks its saved session back up after mun closes it`, async () => {
    const name = `Rez-${app}`;
    const a = await api("POST", "/api/agents", { keyId: app, name, model: "default" });
    fake.wipe(f);
    fake.set(f, [[{ text: "One." }], [{ text: "Two." }], [{ text: "Three." }]]);
    await say(name, "one");
    await until(async () => (await mail(name)).at(-1)?.[1] === "One.");
    await idle(a.id);
    const { opened } = fake.log(f).find((x) => x.opened);
    closeAll();
    fake.wipe(f);
    await say(name, "two");
    await until(async () => (await mail(name)).at(-1)[1] === "Two.");
    const got = await idle(a.id);
    assert.ok(fake.log(f).some((x) => x.resumed === opened));
    assert.doesNotMatch(heard(app)[0], /new session/);
    assert.ok(!got.events.some((e) => e.text === "An old answer."));
    assert.equal(got.spend.total.input, 2000);
    closeAll();
    fs.rmSync(app === "pi" ? opened : path.join(fake.dir, opened));
    fake.wipe(f);
    await say(name, "three");
    await until(async () => (await mail(name)).at(-1)[1] === "Three.");
    assert.match(heard(app)[0], /new session of a chat[\s\S]*You: Two\./);
  });

  test(`${app}: is stopped if it uses a tool that isn't mun's, not if it only tries one`, async () => {
    const name = `Odd-${app}`;
    fake.set(f, [[{ own: "bash", fails: true }, { text: "No bash here." }], [{ own: "bash" }, { hang: true }]]);
    const a = await api("POST", "/api/agents", { keyId: app, name, model: "default" });
    await say(name, "hi");
    await until(async () => (await mail(name)).at(-1)?.[1] === "No bash here.");
    const n = (await idle(a.id)).events.length;
    await say(name, "hi");
    const got = await idle(a.id, n + 1);
    assert.match(got.events.at(-1).text, /tools mun can't hold to your asks/);
    assert.equal(got.events.at(-1).fix, "bash");
  });

  test(`${app}: answers the router and lists its models`, async () => {
    const { provider } = await import("../src/providers/index.js");
    fake.set(f, [[{ think: "Hm." }, { text: '{"Ada":{"step_in":true}}' }]]);
    fake.wipe(f);
    const x = await provider(store.getKey(app)).ask({ model: "default", system: "You route.", text: "who?" });
    assert.equal(x.text, '{"Ada":{"step_in":true}}');
    assert.deepEqual([x.usage.input, x.usage.cached, x.usage.output], [1000, 900, 20]);
    const s = fake.log(f).find((x) => x.opened);
    assert.match(s.system, /^You route\./);
    assert.ok(!s.tools?.length);
    await until(() => !fs.readdirSync(path.join(home, "clis")).some((d) => d.startsWith("ask-")));
    assert.deepEqual(await provider(store.getKey(app)).models(), ["default", ...{ copilot: ["auto", "limited"], opencode: ["opencode/big-pickle", "fake/one", "fake/limited"], pi: ["fake/one"] }[app]]);
  });
}

test("copilot and opencode get mun's tools only, and the person's own servers stay off", async () => {
  for (const app of ["copilot", "opencode"]) {
    const name = `Set-${app}`;
    fake.wipe(app);
    fake.set(app, [[{ asks: "shell" }, { text: "Asked." }]]);
    const a = await api("POST", "/api/agents", { keyId: app, name, model: "default" });
    await say(name, "hi");
    await until(async () => (await mail(name)).at(-1)?.[1] === "Asked.");
    await idle(a.id);
    const s = fake.log(app).find((x) => x.opened);
    assert.deepEqual(fake.log(app).find((x) => x.answer).answer, { outcome: { outcome: "selected", optionId: "no" } });
    assert.ok(!s.cwd.startsWith(fs.realpathSync(a.folder)));
    assert.equal(s.env.mun, undefined);
    assert.equal(s.env.inside, home);
    assert.match(s.system, new RegExp(`through ${{ copilot: "GitHub Copilot", opencode: "OpenCode" }[app]}`));
    if (app === "copilot") {
      const only = s.args.find((x) => x.startsWith("--available-tools=")).split("=")[1].split(",");
      assert.ok(only.includes("mun-write_file") && only.every((x) => x.startsWith("mun-")));
      assert.equal(s.args[s.args.indexOf("--disable-mcp-server") + 1], "mine");
      assert.ok(s.args.includes("--disable-builtin-mcps") && s.args.includes("--sync-session=off"));
      assert.equal(s.env.all, "false");
    } else {
      assert.deepEqual(s.config.agent.mun.tools, { "*": false, "mun_*": true });
      assert.deepEqual(s.config.mcp.mine, { type: "local", command: ["true"], enabled: false });
      assert.equal(s.env.project, "1");
      assert.ok(s.env.password.length > 40);
    }
  }
});

test("a message goes in with the next result when opencode won't take it mid-turn", async () => {
  const a = await api("POST", "/api/agents", { keyId: "opencode", name: "Late", model: "default" });
  fake.wipe("opencode");
  fake.set("opencode", [[{ tool: "run_command", input: { command: "echo one", reason: "x" } }], [{ text: "Both." }]], { picky: true });
  await say("Late", "first");
  const r = await ask();
  await say("Late", "also this");
  await answer(r, "once");
  await until(async () => (await mail("Late")).at(-1)?.[1] === "Both.");
  await idle(a.id);
  assert.match(JSON.stringify(fake.log("opencode").find((x) => x.tool).res), /one[\s\S]*user to you: also this/);
});

test("a model the app doesn't have says so", async () => {
  const a = await api("POST", "/api/agents", { keyId: "opencode", name: "Nope", model: "fake/none" });
  await say("Nope", "hi");
  const got = await idle(a.id, 1);
  assert.match(got.events.at(-1).text, /OpenCode doesn't have a model called fake\/none/);
});

test("pi with a plan someone signed in to costs nothing", async () => {
  fake.set("pi", [[{ text: "Free." }]], { oauth: true });
  await api("POST", "/api/clis");
  const a = await api("POST", "/api/agents", { keyId: "pi", name: "Plan", model: "default" });
  await say("Plan", "hi");
  const got = await idle(a.id, 1);
  assert.deepEqual([got.spend.total.input, got.spend.total.cost, got.spend.total.priced], [1000, 0, true]);
});

test("copilot's plan costs nothing but counts toward a budget", async () => {
  fake.set("copilot", [[{ text: "Free." }]]);
  await api("POST", "/api/clis");
  const a = await api("POST", "/api/agents", { keyId: "copilot", name: "Capped", model: "default", cap: 50 });
  await say("Capped", "hi");
  const { total } = (await idle(a.id, 1)).spend;
  assert.equal(total.cost, 0);
  assert.ok(total.worth > 0);
});

test("claude code runs with its own tools, hooks, connectors and folder settings off", async () => {
  const s = fake.log("claude").find((x) => x.args?.includes("--mcp-config"));
  const val = (f) => s.args[s.args.indexOf(f) + 1];
  assert.equal(val("--tools"), "");
  assert.equal(val("--setting-sources"), "user");
  assert.ok(s.args.includes("--strict-mcp-config") && s.args.includes("--disable-slash-commands"));
  assert.ok(s.settings.disableAllHooks && s.settings.disableClaudeAiConnectors && !s.settings.enableArtifact);
  assert.equal(s.env.mentions, "1");
  assert.equal(s.env.nested, undefined);
  assert.equal(s.env.mun, undefined);
  assert.match(s.env.skip, /127\.0\.0\.1/);
  assert.equal(s.stranger, 401);
  assert.match(s.system, /through Claude Code/);
  assert.ok(s.tools.includes("write_file") && s.tools.includes("send_message"));
});

test("a picture and a PDF you send reach claude code", async () => {
  fake.wipe("claude");
  const a = await api("POST", "/api/agents", { keyId: "claudecode", name: "Eye", model: "opus" });
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const pdf = Buffer.from("%PDF-1.4").toString("base64");
  const files = [];
  for (const f of [{ name: "a.png", type: "image/png", data: png }, { name: "b.pdf", type: "application/pdf", data: pdf }]) files.push((await api("POST", "/api/uploads", f)).id);
  await api("POST", "/api/chat", { to: "Eye", text: "what's this", files });
  await idle(a.id, 1);
  const [sent] = fake.log("claude").find((x) => x.heard).heard;
  assert.deepEqual(sent.slice(0, 2), [{ type: "image", source: { type: "base64", media_type: "image/png", data: png } }, { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf } }]);
  assert.match(sent[2].text, /what's this/);
});

test("claude code stops if it ever loads a tool that isn't mun's", async () => {
  fake.set("claude", [[{ text: "nope" }]], { extra: ["Bash"] });
  const a = await api("POST", "/api/agents", { keyId: "claudecode", name: "Odd", model: "opus" });
  await say("Odd", "hi");
  const got = await idle(a.id, 1);
  assert.match(got.events.at(-1).text, /tools mun can't hold to your asks/);
  assert.equal(got.events.at(-1).fix, "Bash");
  fake.set("claude");
});

test("claude code picks its saved session back up after mun closes it", async () => {
  const a = await api("POST", "/api/agents", { keyId: "claudecode", name: "Rez", model: "sonnet" });
  fake.set("claude", [[{ text: "One." }], [{ text: "Two." }], [{ text: "Three." }]]);
  await say("Rez", "one");
  await until(async () => (await mail("Rez")).at(-1)?.[1] === "One.");
  await idle(a.id);
  const sid = fake.log("claude").findLast((x) => x.sid).sid;
  closeAll();
  fake.wipe("claude");
  await say("Rez", "two");
  await until(async () => (await mail("Rez")).at(-1)[1] === "Two.");
  await idle(a.id);
  assert.equal(fake.log("claude").find((x) => x.sid).resume, sid);
  assert.doesNotMatch(heard("claudecode")[0], /new session/);
  closeAll();
  fs.rmSync(path.join(fake.dir, sid));
  fake.wipe("claude");
  await say("Rez", "three");
  await until(async () => (await mail("Rez")).at(-1)[1] === "Three.");
  assert.match(heard("claudecode")[0], /new session of a chat[\s\S]*You: Two\./);
});

test("an answer that lands all at once still shows once", async () => {
  const a = await api("POST", "/api/agents", { keyId: "codex", name: "Quick", model: "gpt-6.2-sol" });
  fake.set("codex", [[{ text: "Hi." }], [{ think: "Short one." }, { text: "Bye." }]]);
  await say("Quick", "hi");
  await until(async () => (await mail("Quick")).at(-1)?.[1] === "Hi.");
  await idle(a.id);
  fake.burst(true);
  await say("Quick", "bye");
  await until(async () => (await mail("Quick")).length > 1);
  const got = await idle(a.id);
  fake.burst(false);
  assert.deepEqual((await mail("Quick")).map(([, text]) => text), ["Hi.", "Bye."]);
  assert.ok(got.events.some((e) => e.type === "thinking" && e.text === "Short one."));
});

test("codex opens a thread with only mun's tools and no way to its own", async () => {
  const t = fake.log("codex").find((x) => x.opened)?.opened;
  assert.equal(t.isolatedDynamicTools, true);
  assert.deepEqual([t.environments, t.ephemeral, t.sandbox, t.approvalPolicy], [[], true, "read-only", "never"]);
  assert.ok(t.dynamicTools.includes("run_command"));
  assert.match(t.baseInstructions, /through Codex/);
});

test("a codex without isolated tools is refused, and so is one that uses its own", async () => {
  fake.set("codex", [[{ text: "x" }]], { old: true });
  const a = await api("POST", "/api/agents", { keyId: "codex", name: "Olda", model: "default" });
  await say("Olda", "hi");
  let got = await idle(a.id, 1);
  assert.match(got.events.at(-1).text, /too old for mun/);
  fake.set("codex", [[{ own: "commandExecution" }]]);
  const n = got.events.length;
  await say("Olda", "hi");
  got = await idle(a.id, n + 1);
  assert.match(got.events.at(-1).text, /tools mun can't hold/);
  fake.set("codex", [], { version: "0.178.0" });
  closeAll();
});

test("Stop ends a check that codex is still writing", async () => {
  const { id } = await api("POST", "/api/agents", { keyId: "codex", name: "Ives", model: "default", check: { keyId: "codex", model: "gpt-6.2-sol" } });
  fake.set("codex", [[{ tool: "write_file", input: { path: "a.txt", content: "1" } }], [{ text: "Done." }], [{ hang: true }]]);
  fake.wipe("codex");
  await say("Ives", "Write a.txt");
  await until(() => heard("codex").some((t) => t.includes("a.txt (new file)")));
  await api("POST", `/api/agents/${id}/stop`);
  await until(() => fake.log("codex").some((x) => x.interrupt));
  const row = await until(async () => (await open(id)).events.find((e) => e.name === "check" && e.status !== "running"));
  assert.equal(row.status, "stopped");
});

test("the router can use either app", async () => {
  const { provider } = await import("../src/providers/index.js");
  fake.set("claude", [[{ text: '{"Ada":{"step_in":true}}' }]]);
  fake.set("codex", [[{ text: '{"Ada":{"step_in":false}}' }]]);
  const c = await provider(store.getKey("claudecode")).ask({ model: "default", system: "You route.", text: "who?" });
  assert.match(c.text, /true/);
  assert.equal(c.usage.input, 1050);
  const x = await provider(store.getKey("codex")).ask({ model: "default", system: "You route.", text: "who?", schema: { type: "object" } });
  assert.match(x.text, /false/);
  assert.equal(x.usage.output, 30);
  assert.deepEqual([c.usage.as, x.usage.as], [undefined, undefined]);
  fake.set("claude", [], { auth: { loggedIn: true, authMethod: "api_key" } });
  fake.set("codex", [], { account: { account: { type: "apiKey" } } });
  shut("codex");
  await api("POST", "/api/clis");
  const paid = async (id) => (await provider(store.getKey(id)).ask({ model: "default", system: "You route.", text: "who?" })).usage.as;
  assert.deepEqual([await paid("claudecode"), await paid("codex")], [{ provider: "anthropic", model: "claude-sonnet-5-6" }, { provider: "openai", model: "gpt-6.2-sol" }]);
  fake.set("claude");
  fake.set("codex");
  shut("codex");
  await api("POST", "/api/clis");
  assert.deepEqual(await provider(store.getKey("codex")).models(), ["default", "gpt-6.2-sol"]);
});

test("switching an agent between an app and a key keeps the chat", async () => {
  const a = await api("POST", "/api/agents", { keyId: "claudecode", name: "Swi", model: "default" });
  fake.set("claude", [[{ tool: "list_files", input: {} }], [{ text: "Empty folder." }], [{ text: "Home again." }]]);
  await say("Swi", "look around");
  await until(async () => (await mail("Swi")).at(-1)?.[1] === "Empty folder.");
  await idle(a.id);
  await api("PATCH", `/api/agents/${a.id}`, { keyId: "test", model: "mun-test" });
  let n = (await open(a.id)).events.length;
  await say("Swi", "hello");
  await idle(a.id, n + 1);
  assert.match((await mail("Swi")).at(-1)[1], /Test reply/);
  await api("PATCH", `/api/agents/${a.id}`, { keyId: "claudecode", model: "default" });
  fake.wipe("claude");
  await say("Swi", "back");
  await until(async () => (await mail("Swi")).at(-1)[1] === "Home again.");
  assert.match(heard("claudecode")[0], /look around[\s\S]*You called list_files[\s\S]*Test reply/);
});

test("Claude Code and Codex can race, and both sessions close when it ends", async () => {
  const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-apps-race-")));
  fs.writeFileSync(path.join(work, "CLAUDE.md"), "Always use tabs.");
  const ids = [];
  for (const [keyId, name] of [["claudecode", "RaceClo"], ["codex", "RaceCody"]]) ids.push((await api("POST", "/api/agents", { keyId, name, model: "default" })).id);
  fake.wipe("claude");
  fake.set("claude", [[{ tool: "write_file", input: { path: "a.txt", content: "clo\n" } }], [{ text: "Clo is done." }]]);
  fake.set("codex", [[{ tool: "write_file", input: { path: path.join(work, "a.txt"), content: "cody\n" } }], [{ tool: "write_file", input: { path: "a.txt", content: "cody\n" } }], [{ text: "Cody is done." }]]);
  const { id } = await api("POST", "/api/races", { job: "Write a.txt", ids, folder: work });
  await answer(await ask(), "once");
  const r = await until(async () => {
    const x = (await api("GET", "/api/state")).races.find((x) => x.id === id);
    return x.lanes.every((l) => l.state === "done" && l.count === 1) && x;
  });
  assert.deepEqual(r.lanes.map((l) => l.answer), ["Clo is done.", "Cody is done."]);
  assert.ok(!fs.existsSync(path.join(work, "a.txt")));
  const opened = fake.log("claude").find((x) => x.args);
  assert.equal(opened.cwd, fs.realpathSync(r.lanes[0].folder));
  for (const app of ["claudecode", "codex"]) assert.match(heard(app).join(), /> Always use tabs/);
  assert.doesNotMatch(opened.system, /Always use tabs/);
  assert.ok(!opened.system.includes(work) && !opened.tools.includes("make_agent"));
  await api("POST", `/api/races/${id}/1/keep`);
  assert.equal(fs.readFileSync(path.join(work, "a.txt"), "utf8"), "cody\n");
  assert.ok(!fs.existsSync(path.join(home, "races", id)));
});

test("the built-in apps can't be added or removed as keys", async () => {
  await assert.rejects(api("DELETE", "/api/keys/codex"), /built in/);
  await assert.rejects(api("POST", "/api/keys", { provider: "codex", secret: "0123456789abc" }));
});

// added by the person
const js = fileURLToPath(new URL("./apps/plug.mjs", import.meta.url));

function plugged(name, ...opts) {
  const at = path.join(fake.dir, `${name}.steps`);
  fs.writeFileSync(at, "[]");
  fs.writeFileSync(`${at}.log`, "");
  return {
    add: () => api("POST", "/api/clis/add", { name, wall: false, command: [`"${process.execPath}"`, `"${js}"`, `"${at}"`, ...opts].join(" ") }),
    set: (...steps) => fs.writeFileSync(at, JSON.stringify(steps)),
    log: (key) => fs.readFileSync(`${at}.log`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((x) => key in x),
  };
}

test("an added agent gets mun's tools, and its own are turned down", async () => {
  const x = plugged("Plug");
  const { id, clis } = await x.add();
  assert.deepEqual([clis[id].status, clis[id].version, clis[id].other], ["ready", "9.8.7", true]);
  assert.deepEqual((await api("GET", `/api/keys/${id}/models`)).models, ["default", "one", "two"]);
  await assert.rejects(x.add(), /already an agent app called Plug/);
  const a = await api("POST", "/api/agents", { keyId: id, name: "Pluto", model: "two" });
  x.set([{ tool: "write_file", input: { path: "a.txt", content: "hi" } }, { own: "touch b.txt", kind: "execute" }, { own: "mun_read_file (x); touch b.txt", kind: "execute" }, { own: "mun_read_file (x); touch b.txt" }, { text: "Wrote it." }]);
  await say("Pluto", "write a.txt");
  await until(async () => (await mail("Pluto")).at(-1)?.[1] === "Wrote it.");
  assert.equal(fs.readFileSync(path.join(a.folder, "a.txt"), "utf8"), "hi");
  assert.deepEqual(x.log("own").map((l) => l.yes), [false, false, false]);
  assert.deepEqual([x.log("mode"), x.log("model")], [[{ mode: "default" }, { mode: "default" }], [{ model: "two" }]]);
  const [first] = x.log("heard");
  assert.ok(first.tools.every((t) => t.startsWith("mun_")));
  assert.match(first.heard, /You are Pluto[\s\S]*don't use your own[\s\S]*write a\.txt/);
  const got = await idle(a.id);
  assert.deepEqual([got.spend.total.input, got.spend.total.priced], [100, false]);
  x.set([{ tool: "run_command", input: { command: "echo hi", reason: "Try it." } }, { text: "Ran it." }]);
  await say("Pluto", "run it");
  const r = await ask();
  assert.deepEqual([r.kind, r.target], ["command", "echo hi"]);
  await answer(r, "deny", "not now");
  await until(async () => (await mail("Pluto")).at(-1)[1] === "Ran it.");
  assert.match(x.log("result").at(-1).result, /not now/);
  assert.ok(!x.log("heard").at(-1).heard.includes("You are Pluto"));
});

test("an added agent that does something without asking is stopped", async () => {
  const { keys } = await api("GET", "/api/state");
  const { id } = keys.find((k) => k.label === "Plug");
  const at = path.join(fake.dir, "Plug.steps");
  const a = (await api("GET", "/api/state")).agents.find((x) => x.name === "Pluto");
  const n = (await idle(a.id)).events.length;
  fs.writeFileSync(at, JSON.stringify([[{ own: "~/.ssh/id_rsa", kind: "read", quiet: true }, { hang: true }]]));
  await say("Pluto", "look around");
  const got = await idle(a.id, n + 1);
  assert.equal(got.agent.status, "error");
  assert.match(got.events.at(-1).text, /Plug has tools mun can't hold to your asks/);
  await assert.rejects(api("DELETE", `/api/keys/${id}`), /Remove or move its agents first/);
  await api("DELETE", `/api/agents/${a.id}`);
  await api("DELETE", `/api/keys/${id}`);
  const s = await api("GET", "/api/state");
  assert.ok(!s.keys.some((k) => k.id === id) && !s.clis[id]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(process.env.MUN_HOME, "apps.json"), "utf8")), []);
});

test("an added agent that can't run says why", async () => {
  const at = async (...x) => {
    const { id, clis } = await plugged(...x).add();
    await api("DELETE", `/api/keys/${id}`);
    return clis[id];
  };
  assert.match((await at("Deaf", "--deaf")).error, /Deaf can't take tools from mun/);
  assert.equal((await at("Out", "--out")).status, "signedout");
  const { id, clis } = await api("POST", "/api/clis/add", { name: "Gone", command: "no-such-agent --acp" });
  assert.equal(clis[id].status, "missing");
  await api("DELETE", `/api/keys/${id}`);
});

test("Qwen Code waits for mun's tools and doesn't pay for suggestions, unless this computer has settings for it", async (t) => {
  const one = plugged("Qwen One");
  await one.add();
  assert.deepEqual(one.log("qwen")[0].qwen, { waits: "1", mcp: { allowed: ["mun"] }, ui: { enableFollowupSuggestions: false } });
  const near = path.join(fake.dir, "qwen-company");
  fs.mkdirSync(near);
  fs.writeFileSync(path.join(near, "system-defaults.json"), "{}");
  t.after(() => delete process.env.QWEN_CODE_SYSTEM_SETTINGS_PATH);
  process.env.QWEN_CODE_SYSTEM_SETTINGS_PATH = path.join(near, "settings.json");
  const two = plugged("Qwen Two");
  await two.add();
  assert.deepEqual(two.log("qwen")[0].qwen, { waits: "1", err: "ERR_INVALID_ARG_TYPE" });
});

test("a message sent while an added agent works reaches it", async () => {
  const x = plugged("Busy");
  const { id } = await x.add();
  const a = await api("POST", "/api/agents", { keyId: id, name: "Buzz", model: "default" });
  x.set([{ tool: "run_command", input: { command: "echo hi", reason: "Try it." } }, { text: "One." }], [{ text: "Two." }]);
  await say("Buzz", "first");
  const r = await ask();
  await say("Buzz", "second");
  await answer(r, "deny");
  await until(async () => (await mail("Buzz")).length && (await open(a.id)).agent.status === "idle");
  assert.ok([...x.log("result").map((l) => l.result), ...x.log("heard").map((l) => l.heard)].some((t) => t.includes("second")));
});
