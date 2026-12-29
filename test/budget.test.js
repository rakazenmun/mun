import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-budget-"));
process.env.MUN_TEST_MODEL = "1";
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const mock = await mockServer();
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const { closeAll } = await import("../src/providers/apps/session.js");
const { shut } = await import("../src/providers/apps/codex.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = server.token;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return { status: res.status, body: await res.json() };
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

test.after(() => {
  closeAll();
  shut();
  server.close();
  mock.server.close();
});

const calls = () => mock.seen.filter((s) => s.url.startsWith("/v1/messages")).length;
const live = async (id) => (await api("GET", `/api/agents/${id}`)).body;
const notes = async (id) => (await live(id)).events.filter((e) => e.type === "note").map((e) => e.text);

test("a budget stops the agent, warns near the cap and lets it go on when raised", async () => {
  const key = (await api("POST", "/api/keys", { provider: "anthropic", label: "Work", secret: "sk-ant-budget-0123456789" })).body;
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-sonnet-5-5", cap: 0.25 })).body;
  assert.equal(a.cap, 0.25);

  mock.queue.by.Ada = [
    Object.assign([{ tool: "list_files", input: { path: "." } }], { usage: { input_tokens: 150000, output_tokens: 0 } }),
    Object.assign([{ tool: "send_message", input: { to: "user", text: "Done." } }], { usage: { input_tokens: 1000, output_tokens: 0 } }),
  ];
  await api("POST", "/api/chat", { to: "Ada", text: "look around" });
  await until(async () => (await live(a.id)).agent.status === "budget");
  assert.equal(calls(), 1);
  assert.ok((await notes(a.id)).some((t) => t.startsWith("Stopped: Ada has spent $0.30 of its $0.25 budget.")));

  await api("POST", "/api/chat", { to: "Ada", text: "still there?" });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(calls(), 1);
  assert.equal((await live(a.id)).agent.status, "budget");

  await api("PATCH", `/api/agents/${a.id}`, { cap: 0.35 });
  await until(async () => (await api("GET", "/api/state")).body.chat.some((m) => m.from === "Ada" && m.text === "Done."));
  assert.equal(calls(), 2);
  assert.ok((await notes(a.id)).some((t) => t.includes("of its $0.35 budget. It stops when it reaches the cap.")));
  await until(async () => (await live(a.id)).agent.status === "idle");

  await api("PATCH", "/api/projects/main", { cap: 0.2 });
  await api("POST", "/api/chat", { to: "Ada", text: "one more" });
  await until(async () => (await live(a.id)).agent.status === "budget");
  assert.ok((await notes(a.id)).some((t) => t.startsWith("Stopped: The Main project has spent")));
  assert.equal(calls(), 2);

  mock.queue.by.Ada.push(Object.assign([{ tool: "send_message", input: { to: "user", text: "Back." } }], { usage: { input_tokens: 10, output_tokens: 0 } }));
  await api("PATCH", "/api/projects/main", { cap: 0 });
  await until(async () => (await api("GET", "/api/state")).body.chat.some((m) => m.text === "Back."));
});

test("free models never hit a budget", async () => {
  const t = (await api("POST", "/api/agents", { keyId: "test", name: "Tess", model: "mun-test", cap: 0.01 })).body;
  await api("POST", "/api/chat", { to: "Tess", text: "hello" });
  await until(async () => (await api("GET", "/api/state")).body.chat.some((m) => m.from === "Tess"));
  const s = await live(t.id);
  assert.equal(s.spend.total.cost, 0);
  assert.notEqual(s.agent.status, "budget");
});

const say = (text, usage) => Object.assign([{ tool: "send_message", input: { to: "user", text } }], { usage });
const look = (usage) => Object.assign([{ tool: "list_files", input: { path: "." } }], { usage });
const addKey = async (label) => (await api("POST", "/api/keys", { provider: "anthropic", label, secret: `sk-ant-${label}-0123456789` })).body;
const project = async (name, cap) => {
  const p = (await api("POST", "/api/projects", { name })).body;
  await api("PATCH", `/api/projects/${p.id}`, { cap });
  return p;
};
const stopped = (id) => until(async () => (await live(id)).agent.status === "budget");

test("a model with no price still stops at its agent's cap", async () => {
  const key = await addKey("new");
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Nova", model: "claude-nova-9", cap: 1 })).body;
  mock.queue.by.Nova = [look({ input_tokens: 150000, output_tokens: 0 }), say("Too far.", { input_tokens: 10, output_tokens: 0 })];
  await api("POST", "/api/chat", { to: "Nova", text: "go" });
  await stopped(a.id);
  assert.equal(mock.queue.by.Nova.length, 1);
  const s = await live(a.id);
  assert.equal(s.spend.total.priced, false);
  assert.ok((await notes(a.id)).some((t) => t.startsWith("Stopped: Nova has spent ~$1.50 of its $1.00 budget.")));
  const k = (await api("GET", "/api/state")).body.keys.find((x) => x.id === key.id);
  assert.equal(k.usage.cost, s.spend.total.cost);
  assert.equal(k.usage.priced, false);
});

test("a model with no price counts toward its project's cap, cached tokens too", async () => {
  const key = await addKey("proj");
  const p = await project("Orbit", 1);
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Orb", model: "claude-nova-9", project: p.id })).body;
  mock.queue.by.Orb = [look({ input_tokens: 0, cache_read_input_tokens: 600000, cache_creation_input_tokens: 40000, output_tokens: 0 }), say("Too far.", { input_tokens: 10, output_tokens: 0 })];
  await api("POST", "/api/chat", { to: "Orb", text: "go", project: p.id });
  await stopped(a.id);
  assert.equal(mock.queue.by.Orb.length, 1);
  assert.ok((await notes(a.id)).some((t) => t.startsWith("Stopped: The Orbit project has spent ~$1.10")));
});

test("many agents at once stop within one call of the project's cap", async () => {
  const key = await addKey("many");
  const p = await project("Crowd", 0.5);
  const names = ["Ash", "Bay", "Cob", "Dew", "Elm", "Fir"];
  const list = [];
  for (const name of names) {
    list.push((await api("POST", "/api/agents", { keyId: key.id, name, model: "claude-nova-9", project: p.id })).body);
    mock.queue.by[name] = Array.from({ length: 6 }, () => look({ input_tokens: 9000, output_tokens: 0 }));
  }
  await Promise.all(names.map((to) => api("POST", "/api/chat", { to, text: "go", project: p.id })));
  for (const a of list) await stopped(a.id);
  let total = 0;
  for (const a of list) total += (await live(a.id)).spend.total.cost;
  assert.ok(total >= 0.5 && total < 0.5 + 0.0911, `spent ${total}`);
});

test("a helper keeps its maker's cap", async () => {
  const key = await addKey("help");
  const p = await project("Helpers", 0);
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Max", model: "claude-nova-9", cap: 2, full: true, project: p.id })).body;
  mock.queue.by.Max = [[{ tool: "make_agent", input: { name: "Kit", role: "Helps.", job: "Say hi." } }], say("Made it.", { input_tokens: 10, output_tokens: 0 })];
  mock.queue.by.Kit = [say("hi", { input_tokens: 10, output_tokens: 0 })];
  mock.queue.anthropic = Array.from({ length: 4 }, () => [{ text: "ok" }]);
  await api("POST", "/api/chat", { to: "Max", text: "get help", project: p.id });
  const kit = await until(async () => (await api("GET", "/api/state")).body.agents.find((x) => x.name === "Kit"));
  assert.equal(kit.cap, 2);
  await until(async () => (await live(a.id)).agent.status === "idle" && (await live(kit.id)).agent.status === "idle");
  mock.queue.anthropic = [];
});

test("a stopped agent that waits for its turn stops at once", async () => {
  const key = await addKey("wait");
  const p = await project("Queue", 0.01);
  const [one, two] = await Promise.all(["Hal", "Ivy"].map(async (name) => (await api("POST", "/api/agents", { keyId: key.id, name, model: "claude-nova-9", project: p.id })).body));
  mock.queue.fail.anthropic = { hang: true };
  const before = calls() + 1;
  await api("POST", "/api/chat", { to: "Hal", text: "go", project: p.id });
  await until(() => calls() === before);
  await api("POST", "/api/chat", { to: "Ivy", text: "go", project: p.id });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(calls(), before);
  assert.equal((await live(two.id)).agent.status, "working");
  await api("POST", `/api/agents/${two.id}/stop`);
  await until(async () => (await live(two.id)).agent.status === "idle");
  await api("POST", `/api/agents/${one.id}/stop`);
  await until(async () => (await live(one.id)).agent.status === "idle");
  delete mock.queue.fail.anthropic;
});

test("calls cut off halfway count, so retries reach the cap", async () => {
  const key = await addKey("cut");
  const p = await project("Cut", 0);
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Cutter", model: "claude-nova-9", cap: 0.1, project: p.id })).body;
  mock.queue.fail.anthropic = { cut: true };
  await api("POST", "/api/chat", { to: "Cutter", text: "go", project: p.id });
  let tries = 0;
  await until(async () => {
    const { status } = (await live(a.id)).agent;
    if (status === "error" && ++tries) await api("POST", `/api/agents/${a.id}/retry`);
    return status === "budget";
  });
  delete mock.queue.fail.anthropic;
  assert.ok(tries > 0);
  assert.ok((await live(a.id)).spend.total.cost >= 0.1);
});

test("the router's calls count on the lead and stop at its cap", async () => {
  const key = await addKey("route");
  const p = await project("Route", 0);
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Lou", model: "claude-nova-9", cap: 0.0005, project: p.id })).body;
  await api("POST", "/api/agents", { keyId: key.id, name: "Mia", model: "claude-nova-9", project: p.id });
  mock.queue.check = () => '{"Lou":{"reason":"no","step_in":false},"Mia":{"reason":"no","step_in":false}}';
  await api("POST", "/api/chat", { to: "everyone", text: "nice work", project: p.id });
  await until(async () => (await live(a.id)).spend.total.cost > 0);
  const before = calls();
  await api("POST", "/api/chat", { to: "everyone", text: "nice again", project: p.id });
  await until(async () => (await api("GET", "/api/state")).body.chat.some((m) => m.text === "No one answered. The budget is used up, so no one stepped in."));
  assert.equal(calls(), before);
});

test("a budget stops an agent on a plan too, at what a key would cost", async () => {
  const { fakeApps } = await import("./apps/setup.js");
  const fake = fakeApps();
  const pr = await project("Plans", 0);
  await api("POST", "/api/clis");
  const list = [{ tool: "list_files", input: {} }];
  // each step is 100 fresh, 900 cached and 50 written tokens and 20 out on sonnet 5.6, about $0.0006
  for (const [app, file, cap] of [["claudecode", "claude", 0.0012], ["codex", "codex", 0.0015]]) {
    fake.set(file, [list, list, list, list, list, [{ text: "Never." }]]);
    const a = (await api("POST", "/api/agents", { keyId: app, name: `Plan ${app}`, model: "default", cap, project: pr.id })).body;
    await api("POST", "/api/chat", { to: a.name, text: "look around" });
    await until(async () => (await live(a.id)).agent.status === "budget");
    const { agent, events, spend } = await live(a.id);
    assert.equal(spend.total.cost, 0, "a plan costs nothing a token");
    assert.ok(agent.spent.worth >= cap && agent.spent.worth < cap * 2.5, `${app} ${agent.spent.worth}`);
    assert.ok(events.filter((e) => e.type === "tool").length < 5);
    assert.match(events.at(-1).text, new RegExp(`^Stopped: Plan ${app} has spent ~\\$0\\.00 of its \\$0\\.00 budget\\. On a plan, that's what the tokens would cost with an API key\\. Raise the budget to keep going\\.$`));
    assert.ok(events.some((e) => e.type === "note" && /It stops when it reaches the cap/.test(e.text)) || agent.spent.worth > cap);
    fake.set(file, [[{ text: "Went on." }]]);
    await api("PATCH", `/api/agents/${a.id}`, { cap: 5 });
    await until(async () => (await live(a.id)).agent.status === "idle");
    await until(async () => (await api("GET", "/api/state")).body.chat.some((m) => m.from === a.name));
    await api("PATCH", `/api/projects/${pr.id}`, { cap: 0.0001 });
    await api("POST", "/api/chat", { to: a.name, text: "more" });
    await until(async () => (await live(a.id)).agent.status === "budget");
    await api("PATCH", `/api/projects/${pr.id}`, { cap: 0 });
    await api("DELETE", `/api/agents/${a.id}`);
  }
  const { projects } = (await api("GET", "/api/state")).body;
  assert.ok(projects.find((p) => p.id === pr.id).past.worth > 0, "a removed agent's plan use stays in the project's budget");
});

test("a ChatGPT sign-in counts toward a budget too", async () => {
  const { count } = await import("../src/agent/spend.js");
  const agents = await import("../src/agent.js");
  const a = (await api("POST", "/api/agents", { keyId: "test", name: "Chatty", model: "gpt-6.2-sol" })).body;
  count({ id: "x", provider: "chatgpt" }, "gpt-6.2-sol", { input: 1e6, cached: 0, output: 1e5 }, agents.get(a.id), "", "step", { chat: 1 }, 1);
  const { total } = agents.get(a.id).spend;
  assert.deepEqual([total.cost, total.worth > 1], [0, true]);
});
