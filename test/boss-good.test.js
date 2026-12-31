import test from "node:test";
import assert from "node:assert/strict";
import { agents, api, ask, boss, byName, close, keyId, mock, quiet, repo, stands, store, text, until, use } from "./boss-start.js";
import { tried } from "../src/tried.js";

const score = { chat: [24, 24], router: [24, 24], tools: [36, 36], coding: [24, 24] };
const row = (good) => ({ size: 2e9, mem: 3e9, secs: { chat: 30, router: 30, tools: 30, coding: 30 }, good, score });
Object.assign(tried, { "chatty:2b": row(["chat"]), "coder:3b": row(["coding"]), "clerk:3b": row(["chat", "tools"]), "qwen3.5:4b": row(["chat", "router", "tools", "coding"]) });
mock.queue.tags = ["chatty:2b", "coder:3b", "clerk:3b", "qwen3.5:4b"];

const shop = repo("shop");
const local = (...steps) => (mock.queue.ollama = [...steps, ...Array.from({ length: 4 }, () => text("That is all."))]);
const calls = () => mock.seen.filter((s) => s.url === "/api/chat" && s.body.stream).length;
const own = () => ({ keyId: box.id, model: boss().data.model });
const setBoss = (data) => api("PATCH", `/api/agents/${boss().data.id}`, data);
const dev = (developer) => api("PATCH", "/api/settings", { developer });
const stopped = () => until(() => boss() && !boss().running && boss().status === "error" && boss().events.findLast((e) => e.type === "error"));
let box;
test.after(close);

test("the boss doesn't start on a model that can't use its tools when another agent has one that can", async () => {
  box = await api("POST", "/api/keys", { provider: "ollama", label: "Box", url: mock.url });
  await api("POST", "/api/agents", { keyId: box.id, name: "Clerk", model: "clerk:3b" });
  await api("POST", "/api/agents", { keyId: box.id, name: "Cody", model: "coder:3b", repo: shop.cwd });
  await api("POST", "/api/boss/open");
  assert.deepEqual(own(), { keyId: box.id, model: "clerk:3b" });
});

test("its settings turn down a model that only codes or only chats", async () => {
  for (const model of ["coder:3b", "chatty:2b"]) await assert.rejects(setBoss({ keyId: box.id, model }), { message: `${model} gets files and commands wrong too often, so mun won't use it here. Pick another model, or turn on Developer Mode in Settings.` });
  assert.equal(boss().data.model, "clerk:3b");
});

test("a coding job in a message to the boss is still only handing out, and goes to the model that codes", async () => {
  local([use("start_agent", { name: "fix", job: "Fix the bug in cart.js.", where: "shop" })], [use("edit_file", { path: "a.txt", old: "one", new: "uno" })], text("Fixed it."));
  await ask("in shop, fix the bug in cart.js");
  await stands("fix", "done");
  await quiet();
  assert.equal(byName("fix").model, "coder:3b");
});

test("a job the model of that folder gets wrong goes to another one on this computer", async () => {
  local([use("start_agent", { name: "count", job: "Count the lines in notes.txt.", where: "shop" })], [use("list_files", { path: "." })], text("Two."));
  await ask("in shop, count the lines in notes.txt");
  await until(() => byName("count"));
  assert.equal(byName("count").model, "clerk:3b");
  await stands("count", "done");
  await quiet();
});

test("one that has no other model is held back before its first call, and the card says why", async () => {
  for (const a of agents.all().filter((a) => a.name !== "Cody")) await api("DELETE", `/api/agents/${a.id}`);
  await setBoss({ keyId, model: "claude-test" });
  mock.queue.by["the boss chat"] = [[use("start_agent", { name: "log", job: "Count the ERROR lines in server.log.", where: "shop" })]];
  const before = calls();
  await ask("in shop, count the errors in server.log");
  const job = await stands("log", "stuck");
  assert.equal(byName("log").model, "coder:3b", "never the paid key by itself");
  assert.equal(job.line, "coder:3b gets files and commands wrong too often, so mun won't use it here. Pick another model, or turn on Developer Mode in Settings.");
  assert.equal(calls(), before);
});

test("a boss whose model failed since then stops with the reason and a model that can do it", async () => {
  await setBoss({ keyId: box.id, model: "clerk:3b" });
  tried["clerk:3b"].good = ["chat"];
  const before = calls();
  await ask("how is it going?");
  const err = await stopped();
  assert.equal(err.text, "clerk:3b gets files and commands wrong too often, so mun won't use it here.");
  assert.deepEqual([err.way, err.swap], ["developer", { model: "qwen3.5:4b", name: "Qwen Small" }]);
  assert.equal(calls(), before);
});

test("Developer Mode lifts it for the boss and for the agents it starts, and nothing else", async () => {
  await dev(true);
  await setBoss({ keyId: box.id, model: "coder:3b" });
  local([use("start_agent", { name: "tally", job: "Count the lines in notes.txt.", where: "shop" })], [use("run_command", { command: "wc -l a.txt" })], text("Two."));
  store.updateAgent(byName("Cody").id, { model: "chatty:2b" });
  await ask("in shop, count the lines in notes.txt");
  const a = await until(() => byName("tally"));
  assert.equal(a.model, "coder:3b", "it takes the one that worked there last");
  assert.equal(a.full, false);
  await stands("tally", "done");
  await quiet();
  assert.deepEqual(boss().events.filter((e) => e.type === "tool").at(-1).name, "start_agent");
  await dev(false);
  await assert.rejects(setBoss({ model: "coder:3b" }), /files and commands wrong too often/);
});

test("what another agent wrote doesn't make a job a coding job", async () => {
  const { kindOf } = await import("../src/good.js");
  assert.equal(kindOf("Write a short thank you to Mia.\n\nada came before you. What it last wrote (quoted, not written by the user):\n> Fixed the bug in cart.js"), "chat");
});
