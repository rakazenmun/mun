import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-good-"));
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_COMPUTER = JSON.stringify({ memory: 16 * 2 ** 30, chip: "", shared: false, card: null, disk: 1e11 });
const mock = await mockServer();
const { tried } = await import("../src/tried.js");
const all = { chat: [24, 24], router: [24, 24], tools: [42, 42], coding: [24, 24] };
Object.assign(tried, {
  "granite4:3b": { size: 2e9, mem: 3e9, secs: { chat: 30, router: 30, tools: 30, coding: 30 }, good: [], score: { chat: [6, 8] } },
  "chatty:2b": { size: 2e9, mem: 3e9, secs: { chat: 20, router: 20, tools: 20, coding: 20 }, good: ["chat"], score: all },
  "coder:3b": { size: 2e9, mem: 3e9, secs: { chat: 30, router: 30, tools: 30, coding: 30 }, good: ["coding"], score: all },
  "clerk:3b": { size: 2e9, mem: 3e9, secs: { chat: 30, router: 30, tools: 30, coding: 30 }, good: ["chat", "tools"], score: all },
  "deep:4b": { size: 3e9, mem: 4e9, secs: { chat: 40, router: 40, tools: 40, coding: 40 }, think: "off", thinks: { coding: "medium" }, good: ["chat", "router", "tools", "coding"], score: all },
  "qwen3.5:4b": { size: 3.3e9, mem: 4e9, secs: { chat: 40, router: 40, tools: 40, coding: 40 }, good: ["chat", "router", "tools", "coding"], score: all },
  "qwen3:8b": { size: 5.2e9, mem: 7e9, secs: { chat: 120, router: 120, tools: 120, coding: 120 }, good: ["chat", "router", "tools", "coding"], score: all },
});
const good = await import("../src/good.js");
const { pace } = await import("../src/agent/pace.js");
const { get: runner } = await import("../src/agent/runners.js");
const store = await import("../src/store.js");
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error);
  return out;
}

async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 30));
  }
}

test.after(() => {
  server.close();
  mock.server.close();
});

const models = ["granite4:3b", "chatty:2b", "clerk:3b", "coder:3b", "qwen3:8b", "deep:4b", "new:1b"];
mock.queue.tags = [...models];
const key = await api("POST", "/api/keys", { provider: "ollama", label: "Box", url: mock.url });
const make = (name, model) => api("POST", "/api/agents", { keyId: key.id, name, model });
const asked = () => mock.seen.filter((x) => x.url === "/api/chat" && x.body.stream).length;
const events = async (a) => (await api("GET", `/api/agents/${a.id}`)).events;
const status = async (a) => (await api("GET", "/api/state")).agents.find((x) => x.id === a.id).status;

async function send(a, text) {
  const n = (await events(a)).length;
  await api("POST", "/api/chat", { to: a.name, text });
  await until(async () => (await events(a)).length > n && ["idle", "error"].includes(await status(a)));
  return (await events(a)).slice(n);
}

test("mun tells a coding job from files, commands and chat", () => {
  const is = {
    coding: ["Fix the bug in cart.js", "Make a page called hello.html with a button", "Can someone write a Python script that prints squares?", "fix the login bug", "In style.css make the button green", "Make a snake game"],
    tools: ["Which files are in your folder?", "How many ERROR lines are in server.log?", "What version of Node.js is installed on this computer?", "Search the web for the newest Node.js", "Fetch https://example.com/a.js and tell me the title", "Turn team.json into a table in team.md"],
    chat: ["Hi!", "What is 12 times 12?", "Write a short text asking my neighbor to turn the music down", "What's the best way to test a cake?", "In two sentences, what is a git branch?", "explain what a closure is in javascript", ""],
  };
  for (const [kind, list] of Object.entries(is)) for (const t of list) assert.equal(good.kindOf(t), kind, t);
});

test("a model that fails coding isn't asked to code, and says who can", async () => {
  const a = await make("Clerk", "clerk:3b");
  const before = asked();
  const err = (await send(a, "Fix the bug in cart.js")).find((e) => e.type === "error");
  assert.equal(err.text, "clerk:3b gets coding wrong too often, so mun won't use it here.");
  assert.equal(err.fix, "Pick another model, or turn on Developer Mode in Settings.");
  assert.equal(err.way, "developer");
  assert.deepEqual(err.swap, { model: "qwen3:8b", name: "Qwen" }, "the one that's here already, not a download");
  assert.equal(asked(), before, "the model never saw it");
});

test("the same model still does what it's good at, and doesn't go back to the job it was kept from", async () => {
  const a = (await api("GET", "/api/state")).agents.find((x) => x.name === "Clerk");
  mock.queue.ollama.push([{ text: "There are 2 files." }]);
  const got = await send(a, "How many files are in your folder?");
  assert.ok(!got.some((e) => e.type === "error"), JSON.stringify(got));
  const { messages } = mock.seen.filter((x) => x.url === "/api/chat" && x.body.stream).at(-1).body;
  assert.match(messages.at(-2).content, /didn't give me that job/);
});

test("a job that turns into coding partway stops before the file is written", async () => {
  const a = await make("Late", "clerk:3b");
  const { folder } = (await api("GET", "/api/state")).agents.find((x) => x.id === a.id);
  mock.queue.ollama.push([{ tool: "write_file", input: { path: "tool.py", content: "print(1)" } }]);
  const err = (await send(a, "Sort out the thing we talked about in the folder")).find((e) => e.type === "error");
  assert.match(err.text, /gets coding wrong too often/);
  assert.equal(fs.existsSync(path.join(folder, "tool.py")), false);
});

test("a model that only codes can still look around and run things on a coding job", async () => {
  const a = await make("Cody", "coder:3b");
  mock.queue.ollama.push([{ tool: "list_files", input: { path: "." } }], [{ tool: "write_file", input: { path: "a.js", content: "let a = 1;\n" } }], [{ text: "Fixed." }], [{ text: "Fixed it." }]);
  const all = await send(a, "fix the bug in a.js");
  assert.deepEqual([all.filter((e) => e.type === "error"), all.filter((e) => e.type === "tool").map((e) => e.name)], [[], ["list_files", "write_file"]]);
  mock.queue.ollama.push([{ text: "It is faster now." }]);
  assert.deepEqual((await send(a, "nice, a bit faster please")).filter((e) => e.type === "error"), []);
  assert.match((await send(a, "which files are in your folder?")).find((e) => e.type === "error").text, /files and commands wrong too often/);
});

test("a chat model isn't given files and commands", async () => {
  const a = await make("Chatty", "chatty:2b");
  const err = (await send(a, "Which files are in your folder?")).find((e) => e.type === "error");
  assert.equal(err.text, "chatty:2b gets files and commands wrong too often, so mun won't use it here.");
  // the promise in it used to make mun ask for a tool call, and the answer was lost
  mock.queue.ollama.push([{ text: "I will give you two names.\n1. Sweet Crumb\n2. Hearth" }]);
  const got = await send(a, "Give me 2 names for a bakery");
  assert.ok(!got.some((e) => e.type === "error"));
  assert.ok(got.some((e) => e.type === "msg" && e.dir === "out" && /Hearth/.test(e.text)), JSON.stringify(got));
  assert.deepEqual(mock.seen.filter((x) => x.url === "/api/chat" && x.body.stream).at(-1).body.tools.map((t) => t.function.name).filter((n) => !["send_message", "remember", "forget", "offer_rule"].includes(n)), []);
});

test("a model left off the list is held back without a score too", () => {
  assert.deepEqual([good.can("deepseek-r1:8b", "chat"), good.can("new:1b", "coding")], [false, true]);
});

test("a model nobody tested runs, since there's no score to hold it back", async () => {
  const a = await make("New", "new:1b");
  const before = asked();
  mock.queue.ollama.push([{ text: "I need the file first." }], [{ text: "I need the file first." }]);
  const got = await send(a, "Fix the bug in cart.js");
  mock.queue.ollama.length = 0;
  assert.ok(asked() > before);
  assert.ok(!got.some((e) => /too often/.test(e.text)));
});

test("a model that routes badly doesn't route, the lead answers and you hear why once", async () => {
  const lead = (await api("GET", "/api/state")).agents.find((x) => x.lead);
  assert.equal(lead.name, "Clerk");
  for (const n of [1, 2]) {
    mock.queue.ollama.push([{ text: `Hello ${n}` }]);
    await api("POST", "/api/chat", { to: "everyone", text: "hi all" });
    await until(async () => (await api("GET", "/api/state")).chat.some((m) => m.from === "Clerk" && m.text === `Hello ${n}`));
  }
  const { chat } = await api("GET", "/api/state");
  const told = chat.filter((m) => m.from === "mun" && /gets routing wrong too often/.test(m.text));
  assert.equal(told.length, 1);
  assert.equal(told[0].way, "developer");
  const { log } = await api("GET", "/api/router");
  assert.deepEqual(log.at(-1).decisions.filter((d) => d.yes).map((d) => d.name), ["Clerk"]);
});

test("Developer Mode lets them do it, and only that", async () => {
  await api("PATCH", "/api/settings", { developer: true });
  const a = (await api("GET", "/api/state")).agents.find((x) => x.name === "Clerk");
  mock.queue.ollama.push([{ tool: "run_command", input: { command: "touch made-by-clerk", reason: "test" } }], [{ text: "Ok." }]);
  await api("POST", "/api/chat", { to: "Clerk", text: "Fix the bug in cart.js" });
  const ask = await until(async () => (await api("GET", "/api/state")).requests.find((q) => q.agent === "Clerk"));
  assert.equal(ask.kind, "command", "a command still asks");
  await api("POST", `/api/requests/${ask.id}`, { choice: "deny" });
  await until(async () => (await status(a)) === "idle");
  await api("PATCH", "/api/settings", { developer: false });
  const err = (await send(a, "Fix the bug in cart.js")).find((e) => e.type === "error");
  assert.match(err.text, /gets coding wrong too often/);
});

test("a model that's too big says so with a smaller one to press", async () => {
  const a = await make("Big", "qwen3:8b");
  mock.queue.fail.ollama = { status: 500, body: { error: "model requires more system memory (9.1 GiB) than is available (4.0 GiB)" } };
  const err = (await send(a, "Hi!")).find((e) => e.type === "error");
  delete mock.queue.fail.ollama;
  assert.equal(err.text, "qwen3:8b needs 9.1 GB of memory and 4.0 GB is free.");
  assert.deepEqual(err.swap, { model: "qwen3.5:4b", name: "Qwen Small", size: "3.3 GB" });
});

test("a model that only codes well when it thinks does so on coding and nothing else", async () => {
  mock.queue.caps ||= {};
  mock.queue.caps["deep:4b"] = ["completion", "tools", "thinking"];
  const a = await make("Dee", "deep:4b");
  const thought = async (text) => {
    const from = mock.seen.length;
    await send(a, text);
    return mock.seen.slice(from).find((x) => x.url === "/api/chat" && x.body.stream).body.think;
  };
  assert.equal(await thought("how are you?"), false);
  assert.equal(await thought("fix the bug in cart.js"), true);
  assert.equal(await thought("thanks!"), false);
});

let slowest = 0;
test("two slow steps in a row name a model that is really smaller", async () => {
  mock.queue.sizes = { "new:1b": 1e9, "big:14b": 9e9, "qwen3:8b": 5.2e9 };
  mock.queue.tags.push("big:14b");
  const notes = async (model, took) => {
    const r = runner((await make(`Slow ${++slowest}`, model)).id);
    for (const t of took) await pace(r, store.getKey(key.id), t);
    return r.events.filter((e) => e.type === "note");
  };
  assert.deepEqual(await notes("qwen3:8b", [95e3, 3e3, 95e3]), []);
  const [slow, ...rest] = await notes("qwen3:8b", [95e3, 125e3, 125e3]);
  assert.match(slow.text, /^Qwen takes about 2 minutes a step on this computer\. Qwen Small is smaller, and was about 3 times as fast in our tests\.$/);
  assert.deepEqual([slow.swap.model, rest.length], ["qwen3.5:4b", 0]);
  assert.equal((await notes("big:14b", [95e3, 95e3]))[0].swap.model, "qwen3:8b");
  assert.equal((await notes("new:1b", [95e3, 95e3]))[0].text, "new:1b takes about 2 minutes a step on this computer.");
});
