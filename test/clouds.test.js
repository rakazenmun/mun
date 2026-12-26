import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakeClouds, told } from "./fakes.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-clouds-"));
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const fake = await fakeClouds();
process.env.MUN_OPENAI_URL = fake.openaiUrl;
process.env.MUN_GEMINI_URL = fake.geminiUrl;
const { start } = await import("../src/server.js");
const { price, cost } = await import("../src/prices.js");
await (await import("../src/wall/wall.js")).ready();
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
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

test.after(() => {
  server.close();
  fake.server.close();
});

const live = (id) => api("GET", `/api/agents/${id}`);
const finished = (id, runs = 1) => until(async () => {
  const d = await live(id);
  return d.spend.runs.length >= runs && d.spend.runs.at(-1).end && d.agent.status === "idle" && d;
});
const sent = (name) => fake.seen.filter((s) => s.method === "POST" && JSON.stringify(told(s.body) || s.body?.systemInstruction || "").includes(`You are ${name},`)).map((s) => s.body);
const errors = (d) => d.events.filter((e) => e.type === "error" || (e.type === "note" && /failed|error|went wrong/i.test(e.text))).map((e) => e.text);

const keys = {};
test("openai and gemini keys get added and list their models", async () => {
  keys.openai = await api("POST", "/api/keys", { provider: "openai", label: "oa", secret: fake.oaKey });
  keys.gemini = await api("POST", "/api/keys", { provider: "gemini", label: "gm", secret: fake.gKey });
  assert.ok(keys.openai.id && keys.gemini.id, JSON.stringify(keys));
  const oa = await api("GET", `/api/keys/${keys.openai.id}/models`);
  const gm = await api("GET", `/api/keys/${keys.gemini.id}/models`);
  assert.ok(JSON.stringify(oa).includes("gpt-6.2-sol") && !JSON.stringify(oa).includes("dall-e"), JSON.stringify(oa));
  assert.ok(JSON.stringify(gm).includes("gemini-3.8-flash") && !JSON.stringify(gm).includes("embedding"), JSON.stringify(gm));
});

for (const [provider, model] of [["openai", "gpt-6.2-sol"], ["openai", "gpt-6.1-sol"], ["gemini", "gemini-3.8-flash"], ["gemini", "gemini-3.1-pro-preview"], ["gemini", "gemini-2.5-flash-lite"]]) {
  test(`one ${model} agent does tool work with parallel calls and thinking`, async () => {
    const name = "W" + model.replace(/[^a-z0-9]/gi, "");
    const a = await api("POST", "/api/agents", { keyId: keys[provider].id, name, model });
    fake.scripts[name] = [
      [{ think: "I need two files." }, { text: "Writing both." }, { tool: "write_file", input: { path: "a.txt", content: "alpha" } }, { tool: "write_file", input: { path: "b.txt", content: "beta" } }],
      [{ think: "Check one." }, { tool: "read_file", input: { path: "a.txt" } }],
      [{ tool: "send_message", input: { to: "user", text: "Wrote a.txt and b.txt." } }],
    ];
    await api("POST", "/api/chat", { to: name, text: "write two files" });
    const d = await finished(a.id);
    assert.deepEqual(errors(d), []);
    assert.equal(fs.readFileSync(path.join(a.folder, "a.txt"), "utf8"), "alpha");
    assert.equal(fs.readFileSync(path.join(a.folder, "b.txt"), "utf8"), "beta");
    assert.ok(d.events.some((e) => e.type === "thinking" && e.text.includes("I need two files.")), "thinking shows");
    assert.ok(d.events.some((e) => e.type === "msg" && e.dir === "out" && e.text === "Wrote a.txt and b.txt."));
    assert.equal(d.events.filter((e) => e.type === "tool" && e.status === "done").length, 3);
    assert.equal(sent(name).length, 3);

    const { calls } = await api("GET", `/api/agents/${a.id}/calls`);
    assert.equal(calls.length, 3);
    const p = price(provider, model);
    assert.ok(p, `${model} has a price`);
    let total = 0;
    for (const c of calls) {
      assert.equal(c.kind, "step");
      const ins = ["system", "tools", "chat", "results", "shots", "past"].reduce((n, k) => n + c.parts[k], 0);
      assert.ok(Math.abs(ins - c.input) <= 6, `parts add up to input ${ins} vs ${c.input}`);
      assert.equal(c.parts.think + c.parts.reply, c.output);
      const want = ((c.input - c.cached) * p[0] + c.cached * p[1] + c.output * p[2]) / 1e6;
      assert.ok(Math.abs(c.cost - want) < 1e-12, `cost ${c.cost} vs ${want}`);
      const split = Object.values(c.costs).reduce((x, y) => x + y, 0);
      assert.ok(Math.abs(split - c.cost) < 1e-9, `the cost box adds up ${split} vs ${c.cost}`);
      total += c.cost;
    }
    if (!model.includes("pro")) assert.ok(calls.at(-1).cached > 0, "the later calls hit the cache");
    assert.ok(Math.abs(d.spend.total.cost - total) < 1e-12);
    assert.equal(d.spend.total.input, calls.reduce((n, c) => n + c.input, 0));
  });
}

test("the router picks agents on an openai key and on a gemini key", async () => {
  for (const [provider, model, project] of [["openai", "gpt-6.2-sol", "r-oa"], ["gemini", "gemini-3.8-flash", "r-gm"]]) {
    const p = await api("POST", "/api/projects", { name: project });
    const one = await api("POST", "/api/agents", { keyId: keys[provider].id, name: `Lead${provider}`, model, role: "Answers general questions.", project: p.id });
    const two = await api("POST", "/api/agents", { keyId: keys[provider].id, name: `Fixer${provider}`, model, role: "Fixes bugs.", project: p.id });
    fake.router = (names) => names.filter((n) => n.startsWith("Fixer"));
    fake.scripts[`Fixer${provider}`] = [[{ tool: "send_message", input: { to: "user", text: "On it." } }]];
    const before = fake.seen.length;
    await api("POST", "/api/chat", { to: "everyone", text: "there's a bug in the login page", project: p.id });
    const d = await finished(two.id);
    assert.deepEqual(errors(d), []);
    const ask = fake.seen.slice(before).find((s) => JSON.stringify(s.body).includes("You route messages"));
    assert.ok(ask, "the router asked the model");
    assert.equal((await live(one.id)).spend.runs.length, 0, "the lead stayed quiet");
    const calls = (await api("GET", `/api/agents/${one.id}/calls`)).calls;
    assert.ok(calls.some((c) => c.kind === "router" && c.cost > 0), "the router call is counted on the lead");
    fake.router = null;
  }
});

test("a model that turns down an effort level steps down once and remembers it", async () => {
  const p = await api("POST", "/api/projects", { name: "efforts" });
  const one = await api("POST", "/api/agents", { keyId: keys.openai.id, name: "Sol61", model: "gpt-6.1-sol", role: "Answers.", project: p.id, think: "off" });
  await api("POST", "/api/agents", { keyId: keys.openai.id, name: "Sol61b", model: "gpt-6.1-sol", role: "Fixes.", project: p.id });
  const before = fake.seen.length;
  const efforts = () => fake.seen.slice(before).filter((s) => s.body?.model === "gpt-6.1-sol").map((s) => `${s.body.stream ? "step" : "route"}:${s.body.reasoning?.effort || "-"}`);
  fake.scripts.Sol61 = [[{ tool: "send_message", input: { to: "user", text: "one" } }], [{ tool: "send_message", input: { to: "user", text: "two" } }]];
  await api("POST", "/api/chat", { to: "everyone", text: "hello there", project: p.id });
  await finished(one.id);
  await api("POST", "/api/chat", { to: "everyone", text: "and again", project: p.id });
  await finished(one.id, 2);
  assert.deepEqual(efforts(), ["route:minimal", "route:low", "step:none", "step:minimal", "step:low", "route:low", "step:low"]);
});

test("a Dev Team on an openai key hands work along and stays priced", async () => {
  const { teams } = await api("GET", "/api/state");
  const dev = teams.find((t) => t.name === "Dev Team");
  const made = await api("POST", "/api/teams", { team: dev, keyId: keys.openai.id, model: "gpt-6.2-sol" });
  assert.ok(made.agents, JSON.stringify(made));
  fake.scripts.Planner = [
    [{ think: "Small job." }, { tool: "send_message", input: { to: "Coder", text: "Write add.js with an add function." } }],
    [{ tool: "send_message", input: { to: "user", text: "Done: add.js is written and reviewed." } }],
  ];
  fake.scripts.Coder = [
    [{ tool: "write_file", input: { path: "add.js", content: "export const add = (a, b) => a + b;\n" } }],
    [{ tool: "send_message", input: { to: "Reviewer", text: "add.js is ready." } }],
  ];
  fake.scripts.Reviewer = [[{ think: "Looks right." }, { tool: "send_message", input: { to: "Planner", text: "add.js is good." } }]];
  await api("POST", "/api/chat", { to: "Planner", text: "make an add function", project: made.project });
  await until(async () => (await api("GET", "/api/state")).chat.some((m) => m.from === "Planner" && m.text.startsWith("Done: add.js")), 15000);
  const { agents } = await api("GET", "/api/state");
  const mine = agents.filter((a) => a.project === made.project);
  for (const a of mine) {
    const d = await finished(a.id);
    assert.deepEqual(errors(d), [], a.name);
    assert.ok(d.spend.total.priced && d.spend.total.cost > 0, `${a.name} is priced`);
  }
  assert.ok(fs.existsSync(path.join(mine.find((a) => a.name === "Coder").folder, "add.js")));
});

test("a Research Team on a gemini key keeps its own model and stays priced", async () => {
  const { teams } = await api("GET", "/api/state");
  const team = teams.find((t) => t.name === "Research Team");
  const made = await api("POST", "/api/teams", { team, keyId: keys.gemini.id });
  assert.ok(made.agents, JSON.stringify(made));
  const names = made.agents.map((a) => a.name);
  fake.scripts[names[0]] = [[{ tool: "write_file", input: { path: "notes.md", content: "notes" } }], [{ tool: "send_message", input: { to: names[1], text: "Notes are in notes.md." } }]];
  fake.scripts[names[1]] = [[{ tool: "send_message", input: { to: "user", text: "Write-up done." } }]];
  await api("POST", "/api/chat", { to: names[0], text: "look into tide pools", project: made.project });
  await until(async () => (await api("GET", "/api/state")).chat.some((m) => m.text === "Write-up done."), 15000);
  for (const a of made.agents.slice(0, 2)) {
    const d = await finished(a.id);
    assert.deepEqual(errors(d), [], a.name);
    assert.ok(d.spend.total.priced, `${a.name} on ${a.model} has a price`);
  }
});

test("easy steps go to a cheap model on openai and on gemini", async () => {
  for (const [provider, main, cheap] of [["openai", "gpt-6.2-astra", "gpt-6.1-terra"], ["gemini", "gemini-3.1-pro-preview", "gemini-3.1-flash-lite"]]) {
    const name = `Cheap${provider}`;
    const a = await api("POST", "/api/agents", { keyId: keys[provider].id, name, model: main, cheap });
    fake.scripts[name] = [
      [{ think: "Start." }, { tool: "write_file", input: { path: "a.txt", content: "a" } }],
      [{ tool: "read_file", input: { path: "a.txt" } }],
      [{ tool: "send_message", input: { to: "user", text: "Done." } }],
    ];
    await api("POST", "/api/chat", { to: name, text: "go" });
    const d = await finished(a.id);
    assert.deepEqual(errors(d), [], provider);
    assert.deepEqual(sent(name).map((b) => b.model || ""), provider === "openai" ? [main, cheap, cheap] : ["", "", ""]);
    if (provider === "gemini") assert.deepEqual(fake.seen.filter((s) => s.url.includes(":streamGenerateContent") && JSON.stringify(s.body.systemInstruction).includes(`You are ${name},`)).map((s) => /models\/([^:]+)/.exec(s.url)[1]), [main, cheap, cheap]);
    assert.equal(d.spend.total.cheap, 2);
    assert.ok(d.spend.total.saved > 0, provider);
    assert.ok(!d.events.some((e) => e.type === "note" && e.text.includes("cheap model")), "the cheap model didn't fail");
  }
});

test("a budget stops openai and gemini agents at the cap", async () => {
  for (const provider of ["openai", "gemini"]) {
    const name = `Capped${provider}`;
    const a = await api("POST", "/api/agents", { keyId: keys[provider].id, name, model: provider === "openai" ? "gpt-6.3-astra" : "gemini-3.1-pro-preview", cap: 0.001 });
    fake.scripts[name] = [[{ tool: "list_files", input: { path: "." } }], [{ tool: "send_message", input: { to: "user", text: "Done." } }]];
    await api("POST", "/api/chat", { to: name, text: "look around" });
    await until(async () => (await live(a.id)).agent.status === "budget");
    assert.equal(sent(name).length, 1);
    assert.ok((await live(a.id)).events.some((e) => e.type === "note" && e.text.startsWith(`Stopped: ${name} has spent`)));
  }
});

test("old long tool output gets cut on the next message and the history stays valid", async () => {
  for (const [provider, model] of [["openai", "gpt-6.2-sol"], ["gemini", "gemini-3.8-flash"]]) {
    const name = `Long${provider}`;
    const a = await api("POST", "/api/agents", { keyId: keys[provider].id, name, model });
    fs.writeFileSync(path.join(a.folder, "big.txt"), "line of text\n".repeat(2500));
    const size = (body) => Math.max(0, ...JSON.stringify(body.input || body.contents).match(/line of text(\\n|\n)line[^"]*/g)?.map((s) => s.length) || [0]);
    const seen = [];
    fake.scripts[name] = [
      [{ tool: "read_file", input: { path: "big.txt", to: 2501 } }],
      (body) => (seen.push(size(body)), [{ tool: "send_message", input: { to: "user", text: "Read it." } }]),
      (body) => (seen.push(size(body)), [{ tool: "send_message", input: { to: "user", text: "You're welcome." } }]),
    ];
    await api("POST", "/api/chat", { to: name, text: "read big.txt" });
    await finished(a.id);
    await api("POST", "/api/chat", { to: name, text: "thanks" });
    const d = await finished(a.id, 2);
    assert.deepEqual(errors(d), [], provider);
    assert.equal(seen.length, 2);
    assert.ok(seen[0] > 20000, `${provider} same turn ${seen[0]}`);
    assert.ok(seen[1] < 2000, `${provider} next turn ${seen[1]}`);
    assert.ok(d.events.some((e) => e.type === "msg" && e.text === "You're welcome."));
  }
});

test("every step of a bug fix starts with all of the step before it, so the cache holds", async () => {
  for (const [provider, model] of [["openai", "gpt-6.2-sol"], ["gemini", "gemini-3.8-flash"]]) {
    const name = `Fix${provider}`;
    const project = (await api("POST", "/api/projects", { name })).id;
    const a = await api("POST", "/api/agents", { keyId: keys[provider].id, name, model, project });
    fs.writeFileSync(path.join(a.folder, "sum.js"), `${"// filler line\n".repeat(3000)}const sum = (a, b) => a - b;\n`);
    fake.scripts[name] = [
      [{ tool: "search_files", input: { query: "const sum" } }],
      [{ tool: "read_file", input: { path: "sum.js", from: 2990 } }],
      [{ tool: "remember", input: { note: "sum lives in sum.js" } }],
      [{ tool: "edit_file", input: { path: "sum.js", old: "a - b", new: "a + b" } }],
      [{ tool: "send_message", input: { to: "user", text: "Fixed." } }],
    ];
    await api("POST", "/api/chat", { to: name, text: "sum takes away, fix it" });
    const d = await finished(a.id);
    assert.deepEqual(errors(d), [], provider);
    assert.match(fs.readFileSync(path.join(a.folder, "sum.js"), "utf8"), /a \+ b;\n$/);
    const all = sent(name).map((b) => ({ start: JSON.stringify([told(b) || b.systemInstruction, b.tools]), chat: b.input?.slice(1) || b.contents }));
    assert.equal(all.length, 5);
    for (let i = 1; i < all.length; i++) {
      assert.equal(all[i].start, all[0].start, provider);
      assert.deepEqual(all[i].chat.slice(0, all[i - 1].chat.length), all[i - 1].chat, provider);
    }
    const { calls } = await api("GET", `/api/agents/${a.id}/calls`);
    assert.ok(Math.max(...calls.map((c) => c.input)) < 5000, `${provider} ${calls.map((c) => c.input)}`);
  }
});

test("gemini 3.8 flash moves to its 2027 price on New Year's Day", () => {
  const now = Date.now;
  Date.now = () => Date.parse("2026-12-31T23:59:00Z");
  assert.deepEqual(price("gemini", "gemini-3.8-flash"), [0.75, 0.075, 3.75]);
  Date.now = () => Date.parse("2027-01-01T00:00:00Z");
  assert.deepEqual(price("gemini", "gemini-3.6-flash"), [1.5, 0.15, 7.5]);
  assert.deepEqual(price("gemini", "gemini-3.8-flash"), [1.5, 0.15, 7.5]);
  Date.now = now;
  assert.deepEqual(price("gemini", "gemini-3.5-flash-lite"), [0.3, 0.03, 2.5]);
  assert.deepEqual(price("openai", "gpt-6-luna"), [0.1, 0.01, 0.5]);
  assert.equal(cost("openai", "gpt-6.1-terra", { input: 2e5, cached: 1e5, output: 1e5 }), 0.605);
});
