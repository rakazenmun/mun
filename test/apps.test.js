import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakeApps } from "./apps/setup.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-apps-"));
process.env.MUN_HOME = home;
process.env.MUN_TEST_MODEL = "1";
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.CLAUDECODE = "1";
const fake = fakeApps();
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

const file = { claudecode: "claude", codex: "codex" };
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

test("both apps show as signed in, and the ones that aren't say why", async () => {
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
});

for (const app of ["claudecode", "codex"]) {
  const name = { claudecode: "Clo", codex: "Cody" }[app];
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
    assert.equal(a.spend.total.cost, 0);
    assert.match(heard(app)[0], /> Always use tabs\.[\s\S]*user to you: write a\.txt/);
    assert.doesNotMatch(JSON.stringify(fake.log(f).filter((x) => !x.heard)), /Always use tabs/);
  });

  test(`${app}: works until a test passes, in the same session`, async () => {
    fake.wipe(f);
    fake.set(f, [[{ text: "Done." }], [{ tool: "write_file", input: { path: "ok", content: "x" } }], [{ text: "Done now." }]]);
    await api("PATCH", `/api/agents/${id}`, { full: true });
    await api("POST", `/api/agents/${id}/goal`, { text: "make it pass", command: `node -e "process.exit(require('fs').existsSync('ok') ? 0 : 7)"` });
    const g = await until(async () => (await api("GET", "/api/state")).goals.find((g) => g.agentId === id && ["pass", "stop"].includes(g.state)));
    assert.deepEqual([g.state, g.try], ["pass", 2]);
    assert.match(heard(app)[0], /make it pass[\s\S]*\[test\] When you finish your turn/);
    assert.match(heard(app)[1], /\[test\] [\s\S]*failed with exit code/);
    assert.equal(fake.log(f).filter((x) => x.args || x.opened).length, 0);
    await api("PATCH", `/api/agents/${id}`, { full: false });
  });

  test(`${app}: a second message goes to the same session`, async () => {
    fake.wipe(f);
    fake.set(f, [[{ text: "Second." }]]);
    const n = (await open(id)).events.length;
    await say(name, "and again");
    await idle(id, n + 1);
    assert.equal((await mail(name)).at(-1)[1], "Second.");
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
    assert.ok(heard(app).slice(1).some((h) => h.includes("also this")));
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
    }[app];
    fake.set(f, bad);
    await api("PATCH", `/api/agents/${id}`, { model: "limited" });
    let n = (await open(id)).events.length;
    await say(name, "hi");
    let a = await idle(id, n + 1);
    assert.match(a.events.at(-1).text, /isn't signed in/);
    assert.match(a.events.at(-1).fix, new RegExp(`Run \`${f}\` in a terminal`));
    n = a.events.length;
    await say(name, "hi");
    a = await until(async () => {
      const x = await open(id);
      return x.agent.status === "limit" && x;
    });
    assert.match(a.events.at(-1).text, /usage limit is reached/);
    assert.ok(Math.abs(a.agent.until - reset * 1000) < 2000);
  });

  test(`${app}: a key instead of a plan counts dollars`, async () => {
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
