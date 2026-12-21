import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-test-"));
process.env.MUN_TEST_MODEL = "1";
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const mock = await mockServer();
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = server.token;
const SECRET = "sk-ant-test-0123456789-secret";

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return { status: res.status, body: await res.json() };
}

async function until(check, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

test.after(() => {
  server.close();
  mock.server.close();
});

test("api needs the page token and localhost", async () => {
  assert.equal((await fetch(base + "/api/state")).status, 401);
  const code = await new Promise((done) => {
    http.get({ host: "127.0.0.1", port: server.address().port, path: "/api/state", headers: { host: "evil.example", "x-mun-token": token } }, (res) => done(res.statusCode));
  });
  assert.equal(code, 403);
});

test("the page only hands out its token with mun's own link", async () => {
  const bare = await fetch(base);
  assert.equal(bare.status, 401);
  assert.ok(!(await bare.text()).includes(token));
  const res = await fetch(`${base}/?k=${token}`);
  assert.equal(res.status, 200);
  assert.ok((await res.text()).includes(token));
  const cookie = res.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  const again = await fetch(base, { headers: { cookie: cookie.split(";")[0] } });
  assert.equal(again.status, 200);
  assert.equal((await fetch(`${base}/?k=wrong`)).status, 401);
});

test("agent runs, stays in its folder, asks to go outside, and chats", async () => {
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: SECRET });
  assert.equal(key.status, 200);
  const keyFile = path.join(home, "keys.json");
  assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600);

  const state = await api("GET", "/api/state");
  assert.ok(!JSON.stringify(state.body).includes(SECRET));
  assert.equal(state.body.keys.find((k) => !k.local && !k.fixed).hint, "…cret");

  const models = await api("GET", `/api/keys/${key.body.id}/models`);
  assert.deepEqual(models.body.models, ["claude-test"]);

  const agent = (await api("POST", "/api/agents", { keyId: key.body.id, name: "Coder", model: "claude-test", role: "writes code" })).body;
  assert.ok(agent.folder.startsWith(fs.realpathSync(home)));
  const dupe = await api("POST", "/api/agents", { keyId: key.body.id, name: "coder", model: "claude-test" });
  assert.equal(dupe.status, 400);

  const outside = path.join(home, "outside.txt");
  fs.writeFileSync(outside, "secret stuff");
  mock.queue.anthropic.push(
    [{ thinking: "I'll write the file first." }, { text: "Writing hello.txt." }, { tool: "write_file", input: { path: "notes/hello.txt", content: "hi\nthere" } }],
    [{ tool: "read_file", input: { path: outside, reason: "check something" } }],
    [{ tool: "read_file", input: { path: "../../outside.txt" } }],
    [{ tool: "send_message", input: { to: "user", text: "done" } }],
  );

  await api("POST", "/api/chat", { to: "Coder", text: "make hello" });

  const req = await until(async () => (await api("GET", "/api/state")).body.requests[0]);
  assert.equal(req.kind, "path");
  assert.equal(req.target, fs.realpathSync(outside));
  assert.equal(req.reason, "check something");
  assert.equal((await api("GET", "/api/state")).body.agents[0].status, "waiting");
  assert.equal((await api("POST", `/api/requests/${req.id}`, { choice: "deny" })).status, 200);

  const req2 = await until(async () => (await api("GET", "/api/state")).body.requests[0]);
  assert.equal(req2.target, fs.realpathSync(outside));
  await api("POST", `/api/requests/${req2.id}`, { choice: "always" });

  await until(async () => (await api("GET", "/api/state")).body.agents[0].status === "idle");

  assert.equal(fs.readFileSync(path.join(agent.folder, "notes/hello.txt"), "utf8"), "hi\nthere");

  const live = (await api("GET", `/api/agents/${agent.id}`)).body;
  const types = live.events.map((e) => e.type);
  assert.ok(types.includes("thinking") && types.includes("text"));
  assert.equal(live.events.find((e) => e.type === "thinking").text, "I'll write the file first.");
  const toolsRun = live.events.filter((e) => e.type === "tool").map((e) => e.status);
  assert.deepEqual(toolsRun, ["done", "denied", "done"]);
  const said = live.events.find((e) => e.type === "msg" && e.dir === "out");
  assert.deepEqual([said.to, said.text], ["user", "done"]);
  assert.ok(live.files.includes("notes/hello.txt"));
  assert.deepEqual(live.rules.map((r) => r.kind), ["path"]);

  const { log, file } = (await api("GET", `/api/agents/${agent.id}/log`)).body;
  assert.ok(file.startsWith(home));
  assert.deepEqual(log.map((e) => `${e.kind}:${e.tool || e.answer || e.dir}`), ["msg:in", "tool:write_file", "ask:denied", "tool:read_file", "ask:allowed always", "tool:read_file", "msg:out"]);
  await api("POST", `/api/agents/${agent.id}/clear`);
  assert.equal((await api("GET", `/api/agents/${agent.id}/log`)).body.log.length, 7);

  const chat = (await api("GET", "/api/state")).body.chat;
  assert.deepEqual(chat.map((m) => `${m.from}>${m.to}:${m.text}`), ["user>Coder:make hello", "Coder>user:done"]);

  const calls = mock.seen.filter((s) => s.url.startsWith("/v1/messages"));
  assert.equal(calls.length, 4);
  assert.ok([calls[0].headers["x-api-key"], calls[0].headers.authorization].some((h) => h && h.includes(SECRET)));
  assert.deepEqual(calls[0].body.thinking, { type: "adaptive", display: "summarized" });
  const second = calls[1].body.messages;
  assert.equal(second[1].content[0].type, "thinking");
  assert.equal(second[2].content[0].type, "tool_result");
  const denied = calls[2].body.messages.at(-1).content[0];
  assert.equal(denied.is_error, true);
  assert.match(denied.content, /denied/);
  const allowed = calls[3].body.messages.at(-1).content[0];
  assert.equal(allowed.content, "secret stuff");

  const keys = (await api("GET", "/api/state")).body.keys;
  assert.equal(keys.find((k) => !k.local && !k.fixed).usage.input, 400);
});

test("agents talk to each other without looping forever", async () => {
  const key = (await api("GET", "/api/state")).body.keys.find((k) => !k.local && !k.fixed);
  await api("POST", "/api/agents", { keyId: key.id, name: "Tester", model: "claude-test" });
  for (let i = 0; i < 16; i++) {
    mock.queue.anthropic.push([{ tool: "send_message", input: { to: i % 2 ? "Coder" : "Tester", text: `ping ${i}` } }]);
  }
  await api("POST", "/api/chat", { to: "everyone", text: "talk" });
  await new Promise((r) => setTimeout(r, 1200));
  const state = (await api("GET", "/api/state")).body;
  assert.ok(state.agents.every((a) => a.status === "idle"));
  const hops = state.chat.filter((m) => m.from !== "user").map((m) => m.hop);
  assert.ok(Math.max(...hops) <= 11);
});

test("a new agent leaves the system prompt alone and old thinking gets dropped if it goes stale", async () => {
  mock.queue.anthropic.length = 0;
  const key = (await api("GET", "/api/state")).body.keys.find((k) => !k.local && !k.fixed);
  const solo = (await api("POST", "/api/agents", { keyId: key.id, name: "Solo", model: "claude-test" })).body;
  const calls = () => mock.seen.filter((s) => s.url.startsWith("/v1/messages"));
  const said = async (text) => (await api("GET", `/api/agents/${solo.id}`)).body.events.some((e) => e.type === "msg" && e.dir === "out" && e.text === text);

  mock.queue.anthropic.push([{ thinking: "hm" }, { text: "hi" }]);
  await api("POST", "/api/chat", { to: "Solo", text: "one" });
  await until(() => said("hi"));
  const first = calls().at(-1).body;
  assert.ok(!JSON.stringify(first.system).includes("Coder"));
  assert.ok(JSON.stringify(first.messages).includes("[agents]"));

  await api("POST", "/api/agents", { keyId: key.id, name: "Helper", model: "claude-test" });
  mock.queue.anthropic.push({ fail: "messages.1.content.0: Invalid `signature` in `thinking` block." }, [{ text: "back" }]);
  await api("POST", "/api/chat", { to: "Solo", text: "two" });
  await until(() => said("back"));
  const [bad, good] = calls().slice(-2);
  assert.deepEqual(bad.body.system, first.system);
  assert.ok(JSON.stringify(bad.body.messages).includes("Helper"));
  assert.ok(JSON.stringify(bad.body.messages).includes('"thinking"'));
  assert.ok(!JSON.stringify(good.body.messages).includes('"thinking"'));
  assert.ok(good.body.thinking);
  await until(async () => (await api("GET", "/api/state")).body.agents.find((a) => a.name === "Solo").status === "idle");
});

test("an agent can live in a folder you pick", async () => {
  const key = (await api("GET", "/api/state")).body.keys.find((k) => !k.local && !k.fixed);
  const pick = path.join(home, "picked", "work");
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Picky", model: "claude-test", folder: pick })).body;
  assert.equal(a.folder, fs.realpathSync(pick));
  assert.equal((await api("POST", "/api/agents", { keyId: key.id, name: "Bad", model: "claude-test", folder: "relative/dir" })).status, 400);
  const moved = path.join(home, "picked", "other");
  assert.equal((await api("PATCH", `/api/agents/${a.id}`, { folder: moved })).body.folder, fs.realpathSync(moved));
  await api("DELETE", `/api/agents/${a.id}`);
  assert.ok(fs.existsSync(moved));
});

test("a full access agent goes outside its folder without asking", async () => {
  mock.queue.anthropic.length = 0;
  const key = (await api("GET", "/api/state")).body.keys.find((k) => !k.local && !k.fixed);
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Root", model: "claude-test", full: true })).body;
  assert.equal(a.full, true);
  const outside = path.join(home, "outside.txt");
  mock.queue.anthropic.push([{ tool: "read_file", input: { path: outside } }], [{ tool: "run_command", input: { command: "echo $MUN_HOME", reason: "check" } }], [{ text: "ok" }]);
  await api("POST", "/api/chat", { to: "Root", text: "go" });
  const tools = await until(async () => {
    const ev = (await api("GET", `/api/agents/${a.id}`)).body.events.filter((e) => e.type === "tool");
    return ev.length === 2 && ev.every((e) => e.status === "done") && ev;
  });
  assert.equal(tools[0].output, "secret stuff");
  assert.ok(tools[1].output.includes(home));
  assert.equal((await api("GET", "/api/state")).body.requests.length, 0);
  assert.ok(mock.seen.filter((s) => s.url.startsWith("/v1/messages")).at(-1).body.system[0].text.includes("full access"));
  await api("PATCH", `/api/agents/${a.id}`, { full: false });
  assert.equal((await api("GET", `/api/agents/${a.id}`)).body.agent.full, false);
});

test("the edit sheet saves screen and full access together", async () => {
  const key = (await api("GET", "/api/state")).body.keys.find((k) => !k.local && !k.fixed);
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Editme", model: "claude-test" })).body;
  const res = await api("PATCH", `/api/agents/${a.id}`, { id: a.id, keyId: key.id, model: "claude-test", think: "medium", cap: "", role: "", folder: a.folder, lead: false, screen: true, full: true });
  assert.equal(res.status, 200);
  assert.equal(res.body.screen, true);
  assert.equal(res.body.full, true);
  assert.equal(res.body.lead, false);
  await api("DELETE", `/api/agents/${a.id}`);
});

test("named agents wake on their own, the lead only when it's unclear, the others only for their part", async () => {
  mock.queue.anthropic.length = 0;
  for (const a of (await api("GET", "/api/state")).body.agents) await api("DELETE", `/api/agents/${a.id}`);
  const key = (await api("GET", "/api/state")).body.keys.find((k) => !k.local && !k.fixed);
  const add = async (name, role, lead) => (await api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", role, lead })).body;
  await add("Planner", "plans the work");
  const boss = await add("Boss", "talks to the user", true);
  const builder = await add("Builder", "writes the code");
  const quiet = await add("Quiet", "only does taxes");
  const agents = (await api("GET", "/api/state")).body.agents;
  assert.deepEqual(agents.filter((a) => a.lead).map((a) => a.name), ["Boss"]);

  mock.queue.check = (body) => {
    const text = body.messages[0].content;
    const names = [...text.matchAll(/^- (\w+)/gm)].map((m) => m[1]);
    const from = text.match(/Newest message, from (\w+)/)[1];
    const yes = { user: "Boss", Boss: "Planner", Planner: "Builder" }[from];
    return "Sure.\n" + JSON.stringify({ agents: names.map((name) => ({ name, step_in: name === yes, reason: name === yes ? "their turn" : "not needed" })) });
  };
  mock.queue.by = {
    Boss: [[{ tool: "send_message", input: { to: "everyone", text: "Sure, a todo app. Planner, over to you." } }]],
    Planner: [[{ tool: "send_message", input: { to: "everyone", text: "Plan: index.html with a list." } }]],
    Builder: [[{ tool: "write_file", input: { path: "index.html", content: "<ul></ul>" } }], [{ tool: "send_message", input: { to: "everyone", text: "Built index.html." } }]],
  };
  await api("POST", "/api/chat", { to: "everyone", text: "make a todo project" });
  await until(async () => (await api("GET", "/api/state")).body.chat.some((m) => m.text === "Built index.html."));
  await until(async () => {
    const s = (await api("GET", "/api/state")).body;
    return s.agents.every((a) => a.status === "idle") && (await api("GET", `/api/agents/${quiet.id}/log`)).body.log.length >= 3;
  });
  await new Promise((r) => setTimeout(r, 400));

  const chat = (await api("GET", "/api/state")).body.chat.slice(-4);
  assert.deepEqual(chat.map((m) => `${m.from}>${m.to}`), ["user>everyone", "Boss>everyone", "Planner>everyone", "Builder>everyone"]);
  assert.ok(fs.existsSync(path.join(builder.folder, "index.html")));
  const quietLog = (await api("GET", `/api/agents/${quiet.id}/log`)).body.log;
  assert.ok(quietLog.length >= 3 && quietLog.every((e) => e.kind === "skip"));
  assert.equal((await api("GET", `/api/agents/${quiet.id}`)).body.events.length, 0);
  const bossLog = (await api("GET", `/api/agents/${boss.id}/log`)).body.log.map((e) => e.kind);
  assert.deepEqual(bossLog, ["join", "msg", "msg", "skip", "skip"]);
  const builderIn = (await api("GET", `/api/agents/${builder.id}`)).body.events.filter((e) => e.type === "msg" && e.dir === "in").map((e) => e.from);
  assert.deepEqual(builderIn, ["user", "Boss", "Planner"]);
  assert.deepEqual(Object.values(mock.queue.by).map((q) => q.length), [0, 0, 0]);
  const routes = (await api("GET", "/api/router")).body.log.slice(-3);
  assert.deepEqual(routes.map((r) => r.decisions.filter((d) => d.yes).map((d) => d.name).join()), ["Boss", "Builder", ""]);
  assert.equal(routes[1].model, "claude-test");
  assert.ok(routes[1].decisions.find((d) => d.name === "Quiet").reason === "not needed");
  assert.ok(quietLog.some((e) => e.text === "Router: stays quiet. not needed"));
  mock.queue.by = {};

  const asked = [];
  mock.queue.check = (body) => {
    const text = body.messages[0].content;
    asked.push(text);
    const names = [...text.matchAll(/^- (\w+)/gm)].map((m) => m[1]);
    return JSON.stringify({ agents: names.map((name) => ({ name, step_in: false, reason: "nothing to do" })) });
  };
  const seen = (await api("GET", `/api/agents/${boss.id}`)).body.events.length;
  const count = (await api("GET", "/api/router")).body.log.length;
  await api("POST", "/api/chat", { to: "everyone", text: "thanks all" });
  await until(async () => (await api("GET", "/api/router")).body.log.length > count);
  assert.equal((await api("GET", `/api/agents/${boss.id}`)).body.events.length, seen);
  assert.match(asked[0], /- Boss \(lead\): talks to the user/);
  assert.match(asked[0], /No one stepping in is a fine answer/);
  assert.match(asked[0], /unclear whose part it is, Boss, the lead, steps in/);

  mock.queue.by = { Planner: [[{ tool: "send_message", input: { to: "everyone", text: "hi" } }]] };
  const before = (await api("GET", "/api/router")).body.log.length;
  const bossSeen = (await api("GET", `/api/agents/${boss.id}`)).body.events.length;
  await api("POST", "/api/chat", { to: "everyone", text: "hey planner, say hi" });
  await until(async () => (await api("GET", "/api/state")).body.chat.some((m) => m.from === "Planner" && m.text === "hi"));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await api("GET", "/api/router")).body.log.length, before + 1);
  assert.equal((await api("GET", "/api/router")).body.log.at(-1).from, "Planner");
  assert.equal((await api("GET", `/api/agents/${boss.id}`)).body.events.length, bossSeen);

  mock.queue.by = { Planner: [[{ tool: "send_message", input: { text: "hello back" } }]] };
  const routed = (await api("GET", "/api/router")).body.log.length;
  await api("POST", "/api/chat", { to: "everyone", text: "planner, say hello" });
  const back = await until(async () => (await api("GET", "/api/state")).body.chat.find((m) => m.from === "Planner" && m.text === "hello back"));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(back.to, "user");
  assert.equal(back.room, true);
  assert.equal((await api("GET", "/api/router")).body.log.length, routed);

  mock.queue.check = (body) => {
    const names = [...body.messages[0].content.matchAll(/^- (\w+)/gm)].map((m) => m[1]);
    return JSON.stringify(Object.fromEntries(names.map((n) => [n, { step_in: n === "Builder", reason: n === "Builder" ? "code" : "no" }])));
  };
  mock.queue.by = { Builder: [[{ tool: "send_message", input: { to: "user", text: "on it" } }]], Planner: [[{ tool: "send_message", input: { to: "user", text: "mine" } }]] };
  const job = (await api("POST", "/api/tasks", { title: "fix the build", to: "everyone" })).body;
  await until(async () => (await api("GET", "/api/state")).body.tasks.find((t) => t.id === job.id).to === "Builder");
  const named = (await api("POST", "/api/tasks", { title: "planner, write the plan", to: "everyone" })).body;
  await until(async () => (await api("GET", "/api/state")).body.tasks.find((t) => t.id === named.id).to === "Planner");
  await until(async () => (await api("GET", "/api/state")).body.agents.every((a) => a.status === "idle"));

  mock.queue.by = { Planner: [[{ tool: "add_task", input: { title: "builder, run the tests", to: "everyone" } }], [{ tool: "send_message", input: { to: "user", text: "added" } }]], Builder: [[{ tool: "send_message", input: { to: "user", text: "running them" } }]] };
  await api("POST", "/api/chat", { to: "Planner", text: "add a task for the tests" });
  const made = await until(async () => (await api("GET", "/api/state")).body.tasks.find((t) => t.title === "builder, run the tests"));
  await until(async () => (await api("GET", "/api/state")).body.tasks.find((t) => t.id === made.id).to === "Builder");
  await until(async () => (await api("GET", "/api/state")).body.agents.every((a) => a.status === "idle"));

  let prompt = "";
  mock.queue.by = {
    Boss: [[{ tool: "send_message", input: { to: "everyone", text: "boss pick" } }]],
    Planner: [[{ tool: "send_message", input: { to: "user", text: "planner pick" } }]],
    Builder: [[{ text: "builder pick" }]],
    Quiet: [(msgs) => ((prompt = msgs), [{ tool: "send_message", input: { text: "quiet pick" } }])],
  };
  const routes2 = (await api("GET", "/api/router")).body.log.length;
  const ask = (await api("POST", "/api/chat", { to: "everyone", all: true, text: "which framework?" })).body;
  assert.equal(ask.all, true);
  assert.deepEqual(ask.ask.sort(), ["Boss", "Builder", "Planner", "Quiet"]);
  const picks = await until(async () => {
    const got = (await api("GET", "/api/state")).body.chat.filter((m) => m.re === ask.id);
    return got.length === 4 && got;
  });
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(picks.map((m) => `${m.from}>${m.to}:${m.text}`).sort(), ["Boss>user:boss pick", "Builder>user:builder pick", "Planner>user:planner pick", "Quiet>user:quiet pick"]);
  assert.equal((await api("GET", "/api/router")).body.log.length, routes2);
  assert.match(prompt, /user to you: which framework\?/);
  for (const a of [boss, builder, quiet]) {
    const ins = (await api("GET", `/api/agents/${a.id}`)).body.events.filter((e) => e.type === "msg" && e.dir === "in");
    assert.equal(ins.at(-1).text, "which framework?");
  }

  mock.queue.by = { Planner: [[{ tool: "send_message", input: { text: "plain again" } }]] };
  await api("POST", "/api/chat", { to: "everyone", text: "planner, again" });
  const plain = await until(async () => (await api("GET", "/api/state")).body.chat.find((m) => m.text === "plain again"));
  assert.equal(plain.re, undefined);
  const heard = (await api("GET", `/api/agents/${(await api("GET", "/api/state")).body.agents.find((a) => a.name === "Planner").id}`)).body.events.filter((e) => e.type === "msg" && e.dir === "in").map((e) => e.text);
  assert.ok(!heard.some((t) => /pick$/.test(t)));
  mock.queue.by = {};
});

test("the chat says why an agent stopped", async () => {
  mock.queue.anthropic.length = 0;
  const key = (await api("GET", "/api/state")).body.keys.find((k) => !k.local && !k.fixed);
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Broke", model: "claude-test" })).body;
  mock.queue.anthropic.push({ fail: "something broke" });
  await api("POST", "/api/chat", { to: "Broke", text: "hi" });
  await until(async () => (await api("GET", "/api/state")).body.chat.some((m) => m.from === "mun"));
  const m = (await api("GET", "/api/state")).body.chat.find((m) => m.from === "mun");
  assert.equal(m.to, "user");
  assert.equal(m.room, false);
  assert.match(m.text, /^Broke stopped\. something broke/);
  await api("DELETE", `/api/agents/${a.id}`);
});

test("pause holds an agent at its next step and stop kills a running command", async () => {
  mock.queue.anthropic.length = 0;
  const key = (await api("GET", "/api/state")).body.keys.find((k) => !k.local && !k.fixed);
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Sleepy", model: "claude-test", full: true })).body;
  const status = async () => (await api("GET", `/api/agents/${a.id}`)).body.agent.status;
  mock.queue.anthropic.push([{ tool: "write_file", input: { path: "one.txt", content: "1" } }], [{ tool: "write_file", input: { path: "two.txt", content: "2" } }], [{ text: "done" }]);
  await api("POST", `/api/agents/${a.id}/pause`);
  await api("POST", "/api/chat", { to: "Sleepy", text: "go" });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(await status(), "paused");
  assert.ok(!fs.existsSync(path.join(a.folder, "one.txt")));
  await api("POST", `/api/agents/${a.id}/resume`);
  await until(async () => (await status()) === "idle");
  assert.ok(fs.existsSync(path.join(a.folder, "two.txt")));

  mock.queue.anthropic.push([{ tool: "run_command", input: { command: "sleep 30; echo late > late.txt", reason: "wait" } }], [{ text: "never" }]);
  await api("POST", "/api/chat", { to: "Sleepy", text: "wait" });
  await until(async () => (await api("GET", `/api/agents/${a.id}`)).body.events.some((e) => e.type === "tool" && e.name === "run_command"));
  await new Promise((r) => setTimeout(r, 200));
  const t = Date.now();
  await api("POST", `/api/agents/${a.id}/stop`);
  await until(async () => (await status()) === "idle");
  assert.ok(Date.now() - t < 3000);
  const ev = (await api("GET", `/api/agents/${a.id}`)).body.events;
  assert.equal(ev.at(-1).text, "Stopped.");
  assert.equal(mock.queue.anthropic.length, 1);
  const kinds = (await api("GET", `/api/agents/${a.id}/log`)).body.log.filter((e) => e.kind === "note").map((e) => e.text);
  assert.deepEqual(kinds, ["Paused by the user.", "Resumed by the user.", "Stopped by the user."]);
  mock.queue.anthropic.length = 0;
});

test("tasks move on the board and agents can hand them on", async () => {
  const key = (await api("GET", "/api/state")).body.keys.find((k) => !k.local && !k.fixed);
  await api("POST", "/api/agents", { keyId: key.id, name: "Worker", model: "claude-test" });
  await api("POST", "/api/agents", { keyId: key.id, name: "Helper", model: "claude-test" });
  const id = (text) => text.match(/New task #(\w+)/)[1];
  mock.queue.by.Worker = [
    (text) => [{ tool: "update_task", input: { id: id(text), status: "doing" } }],
    [{ tool: "add_task", input: { title: "Write tests", to: "Helper", notes: "for the **parser**" } }],
    [{ tool: "list_tasks", input: {} }],
    (text) => [{ tool: "update_task", input: { id: id(text), status: "done" } }],
    [{ text: "finished" }],
  ];
  mock.queue.by.Helper = [[{ text: "on it" }]];
  const task = (await api("POST", "/api/tasks", { title: "Build the parser", to: "Worker" })).body;
  assert.equal(task.status, "todo");
  await until(async () => (await api("GET", "/api/state")).body.tasks.find((t) => t.id === task.id)?.status === "done");
  const tasks = (await api("GET", "/api/state")).body.tasks;
  const handed = tasks.find((t) => t.title === "Write tests");
  assert.equal(handed.to, "Helper");
  assert.equal(handed.by, "Worker");
  await until(async () => !mock.queue.by.Helper.length);
  const worker = (await api("GET", "/api/state")).body.agents.find((a) => a.name === "Worker");
  const ev = (await api("GET", `/api/agents/${worker.id}`)).body.events;
  assert.ok(ev.find((e) => e.name === "list_tasks").output.includes("Write tests"));
  const moved = (await api("PATCH", `/api/tasks/${handed.id}`, { status: "doing" })).body;
  assert.equal(moved.status, "doing");
  assert.equal((await api("PATCH", "/api/tasks/nope", { status: "done" })).status, 400);
  await api("DELETE", `/api/tasks/${handed.id}`);
  assert.ok(!(await api("GET", "/api/state")).body.tasks.some((t) => t.id === handed.id));
});

test("a rate limit shows a plain line, waits, then tries again", async () => {
  const key = (await api("GET", "/api/state")).body.keys.find((k) => !k.local && !k.fixed);
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Slow", model: "claude-slow" })).body;
  mock.queue.by.Slow = [{ limit: 1 }, [{ text: "back" }]];
  await api("POST", "/api/chat", { to: "Slow", text: "go" });
  const held = await until(async () => (await api("GET", "/api/state")).body.agents.find((x) => x.id === a.id && x.status === "limit"));
  assert.ok(held.until > Date.now());
  const err = (await api("GET", `/api/agents/${a.id}`)).body.events.find((e) => e.type === "error");
  assert.equal(err.text, "Anthropic rate limit reached for claude-slow.");
  assert.match(err.raw, /rate_limit_error/);
  await until(async () => (await api("GET", `/api/agents/${a.id}`)).body.events.some((e) => e.type === "msg" && e.dir === "out" && e.text === "back"), 5000);
  const after = (await api("GET", "/api/state")).body;
  assert.equal(after.agents.find((x) => x.id === a.id).status, "idle");
  assert.ok(after.keys.find((k) => !k.local && !k.fixed).usage.today > 0);
});

test("provider errors read as one plain line", async () => {
  const { explain } = await import("../src/errors.js");
  const gemini = new Error(`got status: 429 Too Many Requests. ${JSON.stringify({ error: { code: 429, message: "You exceeded your current quota.", status: "RESOURCE_EXHAUSTED", details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests", quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier", quotaDimensions: { model: "gemini-3.6-flash" }, quotaValue: "20" }] }, { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "27576s" }] } })}`);
  gemini.status = 429;
  const g = explain(gemini, { provider: "gemini" }, "gemini-3.6-flash");
  assert.equal(g.line, "Gemini free tier limit reached: 20 requests a day for gemini-3.6-flash.");
  assert.equal(g.fix, "You can also use a paid key or another model.");
  assert.ok(Math.abs(g.until - Date.now() - 27576000) < 2000);
  const auth = Object.assign(new Error("401 invalid x-api-key"), { status: 401 });
  assert.equal(explain(auth, { provider: "anthropic" }, "m").line, "Anthropic didn't accept this API key.");
  const down = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  assert.equal(explain(down, { provider: "ollama", url: "http://localhost:11434" }, "qwen3").line, "Ollama isn't running at http://localhost:11434.");
  const missing = Object.assign(new Error("model 'qwen3:8b' not found"), { status: 404 });
  assert.equal(explain(missing, { provider: "ollama", local: true }, "qwen3:8b").fix, "Download it in Local Models, then send the message again.");
  assert.match(explain(missing, { provider: "ollama", url: "http://localhost:11434" }, "qwen3:8b").fix, /ollama pull qwen3:8b/);
});

test("ollama runs local models with tools, plain chat and downloads", async () => {
  for (const a of (await api("GET", "/api/state")).body.agents) await api("DELETE", `/api/agents/${a.id}`);
  const key = (await api("POST", "/api/keys", { provider: "ollama", url: mock.url })).body;
  const state = (await api("GET", "/api/state")).body;
  const k = state.keys.find((x) => x.id === key.id);
  assert.equal(k.label, "Ollama");
  assert.equal(state.settings.models.length, 6);
  assert.deepEqual((await api("GET", `/api/keys/${key.id}/models`)).body.models, ["qwen3:8b", "tiny:1b"]);

  const coder = (await api("POST", "/api/agents", { keyId: key.id, name: "Local", model: "qwen3:8b" })).body;
  mock.queue.ollama.push(
    [{ thinking: "write it" }, { tool: "write_file", input: { path: "a.txt", content: "local" } }],
    [{ tool: "send_message", input: { to: "user", text: "wrote a.txt" } }],
  );
  await api("POST", "/api/chat", { to: "Local", text: "write a.txt" });
  await until(async () => (await api("GET", "/api/state")).body.chat.some((m) => m.text === "wrote a.txt"));
  assert.equal(fs.readFileSync(path.join(coder.folder, "a.txt"), "utf8"), "local");
  const sent = mock.seen.filter((x) => x.url === "/api/chat").at(-1).body;
  assert.equal(sent.messages.at(-1).role, "tool");
  assert.equal(sent.options.num_ctx, 8192);

  const tiny = (await api("POST", "/api/agents", { keyId: key.id, name: "Tiny", model: "tiny:1b" })).body;
  mock.queue.ollama.push([{ text: "hello there" }]);
  await api("POST", "/api/chat", { to: "Tiny", text: "hi" });
  await until(async () => (await api("GET", "/api/state")).body.chat.some((m) => m.from === "Tiny" && m.to === "user" && m.text === "hello there"));
  const ev = (await api("GET", `/api/agents/${tiny.id}`)).body.events;
  assert.ok(!ev.some((e) => e.type === "note" && e.text.startsWith("tiny:1b can't use tools")));
  const plain = mock.seen.filter((x) => x.url === "/api/chat").at(-1).body;
  assert.ok(!plain.tools);
  assert.match(plain.messages[0].content, /You can use these tools[\s\S]*- write_file\(path, content, reason\?\)/);

  mock.queue.ollama.push([{ text: '{"name": "write_file", "arguments": {"path": "t.txt", "content": "tiny"}}' }], [{ text: "wrote t.txt" }]);
  await api("POST", "/api/chat", { to: "Tiny", text: "write t.txt" });
  const ask = await until(async () => (await api("GET", "/api/state")).body.requests[0]);
  assert.equal(ask.kind, "text");
  await api("POST", `/api/requests/${ask.id}`, { choice: "once" });
  await until(async () => (await api("GET", "/api/state")).body.chat.some((m) => m.from === "Tiny" && m.text === "wrote t.txt"));
  assert.equal(fs.readFileSync(path.join(tiny.folder, "t.txt"), "utf8"), "tiny");
  const back = mock.seen.filter((x) => x.url === "/api/chat").at(-1).body.messages;
  assert.ok(!back.some((m) => m.role === "tool" || m.tool_calls));
  assert.match(back.at(-2).content, /"name":"write_file"/);
  assert.match(back.at(-1).content, /^\[result\] write_file:/);
  assert.equal((await api("GET", "/api/state")).body.keys.find((x) => x.id === key.id).usage.requests, 0);

  mock.queue.pullDrops = 2;
  await api("POST", `/api/keys/${key.id}/pull`, { model: "gemma3:4b" });
  await until(async () => (await api("GET", `/api/keys/${key.id}/models`)).body.models.includes("gemma3:4b"));
  assert.equal(mock.seen.filter((x) => x.url === "/api/pull" && x.body.model === "gemma3:4b").length, 3);

  const down = (await api("POST", "/api/keys", { provider: "ollama", label: "Off", url: "http://127.0.0.1:9" })).body;
  const off = (await api("POST", "/api/agents", { keyId: down.id, name: "Off", model: "qwen3:8b" })).body;
  await api("POST", "/api/chat", { to: "Off", text: "hi" });
  const err = await until(async () => (await api("GET", `/api/agents/${off.id}`)).body.events.find((e) => e.type === "error"));
  assert.equal(err.text, "Ollama isn't running at http://127.0.0.1:9.");
  assert.match(err.fix, /ollama serve/);
});

test("the memory cap keeps big ollama models out", async () => {
  const k = (await api("GET", "/api/state")).body.keys.find((x) => x.provider === "ollama" && x.label === "Ollama");
  mock.queue.tags.push("huge:70b");
  mock.queue.sizes = { "huge:70b": 40e9 };
  assert.equal((await api("PATCH", "/api/settings", { cap: 0 })).status, 400);
  await api("PATCH", "/api/settings", { cap: 10 });
  const big = (await api("POST", "/api/agents", { keyId: k.id, name: "Huge", model: "huge:70b" })).body;
  await api("POST", "/api/chat", { to: "Huge", text: "hi" });
  const err = await until(async () => (await api("GET", `/api/agents/${big.id}`)).body.events.find((e) => e.type === "error"));
  assert.match(err.text, /^huge:70b needs about 50\.0 GB, .* more than fits under your 10\.0 GB memory cap\. Try qwen3:8b, or raise the cap in Settings\.$/);
  const mem = (await api("GET", "/api/memory")).body;
  assert.equal(mem.cap, 10e9);
  assert.ok(mem.mun > 0);
});

test("images go to the model and files land in the agent's folder", async () => {
  const key = (await api("GET", "/api/state")).body.keys.find((k) => !k.local && !k.fixed);
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Viewer", model: "claude-test" })).body;
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const pic = (await api("POST", "/api/uploads", { name: "dot.png", type: "image/png", data: png.toString("base64") })).body;
  const doc = (await api("POST", "/api/uploads", { name: "notes.txt", type: "text/plain", data: Buffer.from("plan").toString("base64") })).body;
  assert.equal(pic.image, true);
  assert.equal(doc.image, false);

  const big = await api("POST", "/api/uploads", { name: "big.png", type: "image/png", data: Buffer.alloc(5.1e6).toString("base64") });
  assert.equal(big.status, 400);
  assert.match(big.body.error, /Images can be up to 5 MB/);

  assert.equal((await fetch(`${base}/api/uploads/${pic.id}`)).status, 401);
  const got = await fetch(`${base}/api/uploads/${pic.id}?token=${token}`);
  assert.equal(got.headers.get("content-type"), "image/png");

  const from = mock.seen.length;
  mock.queue.by.Viewer = [[{ text: "seen" }]];
  await api("POST", "/api/chat", { to: "Viewer", text: "", files: [pic.id, doc.id] });
  await until(async () => (await api("GET", `/api/agents/${a.id}`)).body.events.some((e) => e.type === "msg" && e.dir === "out" && e.text === "seen"));

  assert.equal(fs.readFileSync(path.join(a.folder, "attachments", "notes.txt"), "utf8"), "plan");
  const sent = mock.seen.slice(from).find((s) => s.body?.system?.includes?.("Viewer") || JSON.stringify(s.body?.system || "").includes("Viewer"));
  const user = sent.body.messages.find((m) => m.role === "user");
  assert.ok(user.content.some((c) => c.type === "image" && c.source.data === png.toString("base64")));
  assert.match(JSON.stringify(user.content), /attachments\/notes.txt/);

  const view = (await api("GET", `/api/agents/${a.id}`)).body;
  assert.ok(view.events.find((e) => e.type === "msg" && e.files?.length === 2));
  const lines = fs.readFileSync(path.join(home, "agents", a.id, "log.jsonl"), "utf8");
  assert.match(lines, /"kind":"file","text":"dot.png/);
  assert.match(lines, /"kind":"file","text":"notes.txt/);
});

test("an agent's setup saves as a template", async () => {
  const key = (await api("GET", "/api/state")).body.keys.find((k) => !k.local && !k.fixed);
  const own = fs.mkdtempSync(path.join(os.tmpdir(), "mun-own-"));
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Writer", model: "claude-test", role: "writes docs", full: true })).body;
  const b = (await api("POST", "/api/agents", { keyId: key.id, name: "Mover", model: "claude-test", folder: own })).body;
  const t = (await api("POST", "/api/templates", { agentId: a.id, name: "Docs writer" })).body;
  assert.deepEqual([t.name, t.model, t.role, t.full, t.folder, t.keyId], ["Docs writer", "claude-test", "writes docs", true, "", key.id]);
  assert.equal((await api("POST", "/api/templates", { agentId: b.id })).body.folder, fs.realpathSync(own));
  const state = (await api("GET", "/api/state")).body;
  assert.equal(state.templates.length, 2);
  assert.ok(JSON.parse(fs.readFileSync(path.join(home, "templates.json"), "utf8")).some((x) => x.name === "Mover"));
  await api("DELETE", `/api/templates/${t.id}`);
  assert.equal((await api("GET", "/api/state")).body.templates.length, 1);
});

test("undo puts back file changes one at a time or rolls back to a point", async () => {
  const key = (await api("GET", "/api/state")).body.keys.find((k) => !k.local && !k.fixed);
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Fixer", model: "claude-test", full: true })).body;
  const file = (p) => path.join(a.folder, p);
  fs.writeFileSync(file("keep.txt"), "old");
  mock.queue.by.Fixer = [
    [{ tool: "write_file", input: { path: "plan.txt", content: "one" } }],
    [{ tool: "write_file", input: { path: "keep.txt", content: "new" } }],
    [{ tool: "write_file", input: { path: "plan.txt", content: "two" } }],
    [{ tool: "run_command", input: { command: "mkdir out && echo hi > out/made.txt && rm keep.txt", reason: "test" } }],
    [{ text: "done" }],
  ];
  await api("POST", "/api/chat", { to: "Fixer", text: "go" });
  await until(async () => (await api("GET", `/api/agents/${a.id}`)).body.events.some((e) => e.type === "msg" && e.dir === "out" && e.text === "done"));
  await until(async () => (await api("GET", "/api/state")).body.agents.find((x) => x.id === a.id).status === "idle");

  const { changes } = (await api("GET", `/api/agents/${a.id}/changes`)).body;
  assert.equal(changes.length, 4);
  const cmd = changes[3];
  assert.deepEqual(cmd.files.map((f) => f.show).sort(), ["keep.txt", "out", path.join("out", "made.txt")].sort());

  const early = await api("POST", `/api/agents/${a.id}/undo`, { change: changes[0].id });
  assert.equal(early.status, 400);
  assert.match(early.body.error, /later change touched plan.txt/);

  assert.equal((await api("POST", `/api/agents/${a.id}/undo`, { change: cmd.id })).body.done, 1);
  assert.equal(fs.readFileSync(file("keep.txt"), "utf8"), "new");
  assert.ok(!fs.existsSync(file("out")));

  fs.writeFileSync(file("plan.txt"), "mine");
  const clash = await api("POST", `/api/agents/${a.id}/undo`, { change: changes[1].id, back: true });
  assert.match(clash.body.error, /plan.txt changed since then/);

  fs.writeFileSync(file("plan.txt"), "two");
  assert.equal((await api("POST", `/api/agents/${a.id}/undo`, { change: changes[1].id, back: true })).body.done, 2);
  assert.equal(fs.readFileSync(file("keep.txt"), "utf8"), "old");
  assert.equal(fs.readFileSync(file("plan.txt"), "utf8"), "one");
  assert.equal((await api("POST", `/api/agents/${a.id}/undo`, { change: changes[0].id })).body.done, 1);
  assert.ok(!fs.existsSync(file("plan.txt")));
  assert.ok((await api("GET", `/api/agents/${a.id}/changes`)).body.changes.every((c) => c.undone));

  mock.queue.by.Fixer = [[{ tool: "run_command", input: { command: "sleep 2", reason: "test" } }], [{ text: "ok" }]];
  await api("POST", "/api/chat", { to: "Fixer", text: "wait" });
  await until(async () => (await api("GET", "/api/state")).body.agents.find((x) => x.id === a.id).status === "working");
  const busy = await api("POST", `/api/agents/${a.id}/undo`, { change: changes[0].id });
  assert.match(busy.body.error, /Stop Fixer first/);
  await api("POST", `/api/agents/${a.id}/stop`);
});
