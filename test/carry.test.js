import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-carry-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
}

const key = await api("POST", "/api/keys", { provider: "anthropic", label: "k", secret: "sk-ant-test-123456" });
const tell = (to, text) => ({ tool: "send_message", input: { to, text } });
const say = (text) => [{ text }];
let n = 0;

async function team(...names) {
  const { id } = await api("POST", "/api/projects", { name: `P${++n}` });
  const list = [];
  for (const name of names) list.push(await api("POST", "/api/agents", { keyId: key.id, name, model: `claude-test-${n}`, project: id }));
  return { id, ids: list.map((a) => a.id) };
}

const post = (project, to, text) => api("POST", "/api/chat", { project, to, text });
const chat = async (project) => (await api("GET", "/api/state")).chat.filter((m) => m.project === project).map((m) => `${m.from}>${m.to}: ${m.text}`);
const calm = (...ids) => until(() => ids.every((id) => agents.get(id).status === "idle" && !agents.get(id).running));
const asked = () => JSON.stringify(mock.seen.findLast((s) => s.url.startsWith("/v1/messages")).body.messages);

test.after(() => {
  server.close();
  mock.server.close();
});

test("a plain answer after a limit reaches the user when mun was reopened in between", async () => {
  const { id, ids: [a] } = await team("Ann");
  mock.queue.by.Ann = [{ limit: 1 }, say("Four.")];
  await post(id, "Ann", "2+2?");
  await until(() => agents.get(a).status === "limit");
  agents.boot();
  assert.equal(agents.get(a).cut, true);
  await api("POST", `/api/agents/${a}/resume`);
  await until(async () => (await chat(id)).includes("Ann>user: Four."));
});

test("everyone still sees an answer that came after a limit", async () => {
  const { id, ids: [, b] } = await team("Bea", "Cal");
  mock.queue.by.Bea = [{ limit: 1 }, say("It's Tuesday.")];
  await post(id, "everyone", "Bea, what day is it?");
  await until(async () => (await chat(id)).includes("Bea>user: It's Tuesday."));
  assert.deepEqual(agents.get(b).heard.map((m) => m.text), ["Bea, what day is it?", "It's Tuesday."]);
});

test("what an agent overheard is still there after mun is reopened", async () => {
  const { id, ids: [d, e] } = await team("Dee", "Eli");
  mock.queue.by.Dee = [say("Blue.")];
  await post(id, "everyone", "Dee, pick a color");
  await calm(d);
  agents.boot();
  mock.queue.by.Eli = [say("Nice.")];
  await post(id, "everyone", "Eli, do you like it?");
  await calm(e);
  assert.match(asked(), /Dee, pick a color[\s\S]*Blue\.[\s\S]*Eli, do you like it/);
  agents.boot();
  assert.deepEqual(agents.get(e).heard, []);
});

test("Clear lets an agent learn who else is there again", async () => {
  const { id, ids: [f] } = await team("Fay", "Gus");
  mock.queue.by.Fay = [say("Hi."), say("Hi again.")];
  await post(id, "Fay", "hi");
  await calm(f);
  assert.match(asked(), /\[agents\][^"]*Gus/);
  await api("POST", `/api/agents/${f}/clear`);
  await post(id, "Fay", "hi again");
  await calm(f);
  assert.match(asked(), /\[agents\][^"]*Gus/);
});

test("editing a message keeps the older runs in Replay", async () => {
  const { id, ids: [a] } = await team("Hal");
  const r = agents.get(a);
  for (let i = 0; i < 700; i++) agents.addEvent(r, { type: i % 100 ? "note" : "msg", dir: "in", from: "user", to: "Hal", text: `old ${i}` });
  mock.queue.by.Hal = [say("One."), say("Two.")];
  await post(id, "Hal", "first try");
  await calm(a);
  const runs = agents.runs(a).length;
  const n = r.events.find((e) => e.text === "first try").n;
  await api("POST", `/api/agents/${a}/rewind`, { n, text: "second try" });
  await calm(a);
  assert.equal(agents.runs(a).length, runs);
  assert.equal(agents.runs(a)[0].events[0].text, "old 0");
  assert.doesNotMatch(JSON.stringify(agents.runs(a)), /first try|One\./);
});

test("an exported chat has its start", async () => {
  const { ids: [a] } = await team("Kit");
  const r = agents.get(a);
  for (let i = 0; i < 700; i++) agents.addEvent(r, { type: "note", text: `line ${i}` });
  agents.addEvent(r, { type: "text", text: "still going" }, true);
  assert.match(agents.exportChat(a).text, /\*line 0\*[\s\S]*\*line 699\*\n\nstill going\n$/);
});

test("a message sent right after a failed one can still be edited, and so can the one before it", async () => {
  const { id, ids: [a] } = await team("Ivy");
  const r = agents.get(a);
  mock.queue.by.Ivy = [{ fail: "no" }, { fail: "no" }, { fail: "no" }, { fail: "no" }, say("Fine.")];
  for (const text of ["one", "two", "three"]) {
    await post(id, "Ivy", text);
    await until(() => r.status === "error" && !r.running);
  }
  const edit = (was, text) => api("POST", `/api/agents/${a}/rewind`, { n: r.events.find((e) => e.text === was).n, text });
  assert.deepEqual(await edit("three", "3"), {});
  await until(() => r.status === "error" && !r.running);
  assert.deepEqual(await edit("two", "2"), {});
  await calm(a);
  const last = JSON.parse(asked()).at(-1).content.map((c) => c.text).join("\n");
  assert.match(last, /one[\s\S]*user to you: 2$/);
  assert.doesNotMatch(last, /two|three|3/);
});

test("a message the agent never read can be edited", async () => {
  const { id, ids: [a] } = await team("Jan");
  const r = agents.get(a);
  await api("POST", `/api/agents/${a}/pause`);
  await post(id, "Jan", "read this");
  await post(id, "Jan", "and tihs");
  mock.queue.by.Jan = [say("Done.")];
  assert.deepEqual(await api("POST", `/api/agents/${a}/rewind`, { n: r.events.find((e) => e.text === "and tihs").n, text: "and this" }), {});
  await until(async () => (await chat(id)).includes("Jan>user: Done."));
  assert.match(asked(), /read this[\s\S]*and this/);
  assert.doesNotMatch(asked(), /tihs/);
});

test("a deleted agent's cost still counts toward the project's cap", async () => {
  const { id, ids: [a] } = await team("Lea", "Max");
  await api("PATCH", `/api/projects/${id}`, { cap: 0.2 });
  await api("PATCH", `/api/agents/${a}`, { model: "claude-sonnet-5-5" });
  mock.queue.by.Lea = [Object.assign(say("Done."), { usage: { input_tokens: 150000, output_tokens: 0 } })];
  await post(id, "Lea", "go");
  await until(async () => (await chat(id)).includes("Lea>user: Done."));
  const spent = agents.projectSpent(id);
  assert.ok(spent > 0.2);
  await api("DELETE", `/api/agents/${a}`);
  assert.equal(agents.projectSpent(id), spent);
  await post(id, "Max", "hi");
  await until(async () => (await api("GET", "/api/state")).agents.find((x) => x.name === "Max").status === "budget");
});

test("Pause All holds an agent that waits for its limit", async () => {
  const { id, ids: [a] } = await team("Nia");
  mock.queue.by.Nia = [{ limit: 1 }, say("Late.")];
  await post(id, "Nia", "go");
  await until(() => agents.get(a).status === "limit");
  await api("POST", `/api/projects/${id}/pause`);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(agents.get(a).status, "paused");
  assert.equal(mock.queue.by.Nia.length, 1);
  await api("POST", `/api/projects/${id}/resume`);
  await until(async () => (await chat(id)).includes("Nia>user: Late."));
});

test("the answer after an \"on it\" message reaches the user", async () => {
  const { id, ids: [a] } = await team("Oli");
  mock.queue.by.Oli = [[tell("user", "On it."), { tool: "list_files", input: {} }], say("The folder is empty.")];
  await post(id, "Oli", "what's in your folder?");
  await calm(a);
  assert.deepEqual((await chat(id)).slice(1), ["Oli>user: On it.", "Oli>user: The folder is empty."]);
  mock.queue.by.Oli = [[{ tool: "list_files", input: {} }, tell("user", "Still empty.")], say("All done.")];
  await post(id, "Oli", "and now?");
  await calm(a);
  assert.equal((await chat(id)).at(-1), "Oli>user: Still empty.");
});

test("an agent that runs out of steps on a failed tool says so", async () => {
  const { id, ids: [a] } = await team("Pam");
  mock.queue.by.Pam = [...Array(39).fill([{ tool: "read_file", input: { path: "gone.txt" } }]), [{ thinking: "hm" }]];
  await post(id, "Pam", "go");
  await calm(a);
  assert.match(agents.get(a).events.at(-1).text, /Paused after 40 steps/);
});

test("on a slow disk a message is still in the agent's memory for good before it leaves the inbox", { skip: process.platform === "win32" }, async () => {
  const { id, ids: [a] } = await team("Tia");
  const { rmSync } = fs;
  const { open } = fs.promises;
  const dir = path.join("agents", a);
  let flushed = "";
  let left = "";
  fs.promises.open = async (p, how) => {
    const fd = await open(p, how);
    const sync = fd.sync.bind(fd);
    fd.sync = async () => {
      const text = String(p).includes(path.join(dir, "history.json")) ? fs.readFileSync(p, "utf8") : "";
      await new Promise((r) => setTimeout(r, 70));
      await sync();
      flushed = text || flushed;
    };
    return fd;
  };
  fs.rmSync = (p, how) => {
    if (String(p).endsWith(path.join(dir, "inbox.json")) && !String(p).includes("good")) left ||= flushed || "nothing";
    return rmSync(p, how);
  };
  try {
    mock.queue.by.Tia = [...Array(8).fill([{ tool: "list_files", input: {} }]), say("One done.")];
    await post(id, "Tia", "job one");
    await calm(a);
    await (await import("../src/files.js")).landed();
    assert.match(left, /job one/);
    mock.queue.by.Tia = [say("Two done.")];
    left = "";
    await post(id, "Tia", "job two");
    await until(() => left);
    assert.match(left, /job two/);
    await calm(a);
  } finally {
    fs.rmSync = rmSync;
    fs.promises.open = open;
  }
});

test("a cheap model doesn't think when thinking is off", async () => {
  const { id, ids: [a] } = await team("Quy");
  await api("PATCH", `/api/agents/${a}`, { cheap: "claude-cheap", think: "off" });
  mock.queue.by.Quy = [[{ tool: "list_files", input: {} }], say("Nothing there.")];
  await post(id, "Quy", "look");
  await calm(a);
  const last = mock.seen.findLast((s) => s.url.startsWith("/v1/messages")).body;
  assert.equal(last.model, "claude-cheap");
  assert.equal(last.thinking.type, "disabled");
});

test("a tool call with broken JSON says so for every tool", async () => {
  const { id, ids: [a] } = await team("Rae", "Sam");
  const r = agents.get(a);
  await api("PATCH", `/api/agents/${a}`, { plan: true });
  mock.queue.by.Rae = [["remember", "show_plan", "add_task", "make_agent"].map((tool) => ({ tool, input: null })), say("Sorry.")];
  await post(id, "Rae", "go");
  await calm(a);
  const out = r.events.filter((e) => e.type === "tool").map((e) => e.output);
  assert.deepEqual(out, Array(4).fill("The tool input was not valid JSON."));
});

test("an answer with nothing in it doesn't break the chat for good", async () => {
  const { id, ids: [a] } = await team("Tia");
  const bad = (body) => body.messages.slice(0, -1).some((m) => !m.content.length || (Array.isArray(m.content) && m.content.some((b) => b.type === "text" && !b.text)));
  mock.queue.fail.anthropic = (body) => (body.stream && bad(body) ? { status: 400, message: "messages.1: all messages must have non-empty content except for the optional final assistant message" } : null);
  mock.queue.by.Tia = [[], say("Here I am."), [{ empty: true }, { tool: "list_files", input: {} }], say("Still here.")];
  await post(id, "Tia", "hello?");
  await until(async () => (await chat(id)).includes("Tia>user: Here I am."));
  await post(id, "Tia", "and now?");
  await until(async () => (await chat(id)).includes("Tia>user: Still here."));
  mock.queue.fail.anthropic = null;
  assert.equal(agents.get(a).status, "idle");
});
