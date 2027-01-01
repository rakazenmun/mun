import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-crew-")));
Object.assign(process.env, { MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9" });
const store = await import("../src/store.js");
const agents = await import("../src/agent.js");
const { helperTool, taskTool } = await import("../src/agent/tools.js");
const { memoryTool } = await import("../src/agent/memory.js");
const { hasBoard } = await import("../src/agent/tasks.js");
const { take, trail } = await import("../src/agent/inbox.js");
const { saveHistory } = await import("../src/agent/runners.js");
const { MAX_TALK } = await import("../src/agent/router.js");

let n = 0;
function crew(...names) {
  const project = store.addProject(`P${++n}`).id;
  const list = names.map((name) => agents.get(agents.create({ keyId: "test", model: "mun-test", name, project }).id));
  for (const r of list) agents.pause(r.data.id);
  return { project, list, say: (msg) => agents.post({ project, ...msg }) };
}
const texts = (r) => r.inbox.map((m) => m.text);
const read = async (r) => {
  let got = "";
  await take(r, { addUser: (h, text) => (got = text, h.push({ role: "user", content: text })) }, new AbortController().signal);
  return got;
};

test.after(async () => {
  const all = () => agents.all().map((a) => agents.get(a.id));
  for (const r of all()) agents.stop(r.data.id);
  while (all().some((r) => r.running)) await new Promise((r) => setTimeout(r, 20));
  fs.rmSync(home, { recursive: true, force: true });
});

test("a message reaches the one it's for, and nobody when the name is wrong", () => {
  const { list: [ada, bo], say } = crew("Ada", "Bo");
  assert.equal(say({ from: "Ada", to: " BO ", text: "one" }).to, "Bo");
  assert.deepEqual([texts(ada), texts(bo)], [[], ["one"]]);
  assert.equal(say({ from: "Ada", to: "Cleo", text: "two" }), null);
  assert.equal(say({ from: "Ada", to: "ada", text: "note to self" }), null);
  assert.equal(say({ from: "Bo", to: "human", text: "three" }).to, "user");
  assert.deepEqual([texts(ada), texts(bo)], [[], ["one"]]);
  assert.deepEqual(store.chatLog().slice(-2).map((m) => m.text), ["one", "three"]);
});

test("a message waiting for a paused agent is still there after mun opens again", async () => {
  const { list: [ada], say } = crew("Ada");
  say({ from: "user", to: "Ada", text: "later please" });
  const { make } = await import("../src/agent/start.js");
  assert.deepEqual(texts(make(ada.data)), ["later please"]);
});

test("ask all reaches everyone at once, and each answers you alone", async () => {
  const { list, say } = crew("Ada", "Bo", "Cy");
  const msg = say({ from: "user", to: "everyone", text: "which one?", all: true });
  assert.deepEqual(msg.ask, ["Ada", "Bo", "Cy"]);
  assert.deepEqual(list.map(texts), Array(3).fill(["which one?"]));
  assert.match(await read(list[0]), /\[chat\] user to you: which one\?/);
  assert.equal(list[0].ask, msg.id);
  assert.deepEqual([list[0].owe.to, list[0].asker, list[0].back], ["user", "user", "user"]);
  assert.equal(say({ from: "Ada", to: "everyone", text: "ask", all: true }).all, undefined);
});

test("agents that keep calling each other in the room stop until you write", () => {
  const { list: [, bo], say } = crew("Ada", "Bo", "Cy");
  for (let i = 0; i < MAX_TALK + 3; i++) say({ from: "Ada", to: "everyone", text: `Bo, look at ${i}`, room: true });
  assert.equal(bo.inbox.length, MAX_TALK);
  say({ from: "user", to: "Cy", text: "hi" });
  say({ from: "Ada", to: "everyone", text: "Bo, once more", room: true });
  assert.equal(texts(bo).at(-1), "Bo, once more");
});

test("a chain of messages between agents stops, and yours gets through", () => {
  const { list: [ada, bo], say } = crew("Ada", "Bo");
  say({ from: "Ada", to: "Bo", text: "ok", hop: 10 });
  assert.ok(!bo.events.some((e) => /back and forth/.test(e.text || "")));
  say({ from: "Bo", to: "Ada", text: "too far", hop: 11 });
  assert.match(ada.events.at(-1).text, /Agents have passed messages back and forth a lot, so this one waits until you post/);
  assert.deepEqual(texts(ada), ["too far"]);
});

test("each agent hears who else is here, who leads and what they do", async () => {
  const { list: [ada, bo], say } = crew("Ada", "Bo");
  agents.edit(bo.data.id, { role: "tests" });
  for (const to of ["Ada", "Bo"]) say({ from: "user", to, text: "hi" });
  assert.match(await read(ada), /^\[agents\] You are the lead\. Other agents you can message: Bo \(tests\)\.\n\[chat\]/);
  assert.match(await read(bo), /^\[agents\] Other agents you can message: Ada \(lead\)\.\n\[chat\]/);
  say({ from: "user", to: "Ada", text: "again" });
  assert.doesNotMatch(await read(ada), /\[agents\]/);
  const { list: [one], say: tell } = crew("Solo");
  tell({ from: "user", to: "Solo", text: "hi" });
  assert.match(await read(one), /^\[agents\] There are no other agents right now\./);
  assert.deepEqual(one.inbox, []);
  saveHistory(one);
  await store.landed();
  assert.ok(!fs.existsSync(path.join(one.dir, "inbox.json")));
});

test("only what you typed yourself counts as your words for a rule", async () => {
  const { list: [ada], say } = crew("Ada");
  say({ from: "user", to: "Ada", text: "never push", typed: true });
  say({ from: "user", to: "Ada", text: "from a webhook" });
  await read(ada);
  assert.equal(ada.said, "never push");
  say({ from: "user", to: "Ada", text: "never push", typed: true, marks: [{ path: "a.js" }] });
  await read(ada);
  assert.equal(ada.said, "");
});

test("the answer to a job goes back up to whoever asked first", async () => {
  const { list: [ada, bo], say } = crew("Ada", "Bo", "Cy");
  say({ from: "user", to: "Ada", text: "build it" });
  await read(ada);
  const down = trail(ada, "Bo");
  assert.deepEqual(down, { job: true, up: ["user"] });
  say({ from: "Ada", to: "Bo", text: "write the tests", trail: down });
  await read(bo);
  assert.deepEqual(trail(bo, "Ada"), { answer: ["user"] });
  assert.deepEqual(trail(bo, "Cy"), { job: true, up: ["Ada", "user"] });
  assert.deepEqual(trail(bo, "user"), {});
});

test("files you send land in the folder and never over one that's there", async () => {
  const { list: [ada], say } = crew("Ada");
  const file = (name, text, type = "text/plain") => store.addUpload({ name, type, data: Buffer.from(text).toString("base64") });
  const folder = ada.data.folder;
  fs.mkdirSync(path.join(folder, "attachments"));
  fs.writeFileSync(path.join(folder, "attachments", "a.txt"), "mine");
  say({ from: "user", to: "Ada", text: "see", files: [file("a.txt", "x".repeat(1000)), file("p.png", "x", "image/png")] });
  assert.equal(fs.readFileSync(path.join(folder, "attachments", "a.txt"), "utf8"), "mine");
  assert.equal(fs.readFileSync(path.join(folder, "attachments", "a-2.txt"), "utf8").length, 1000);
  assert.deepEqual(fs.readdirSync(path.join(folder, "attachments")).sort(), ["a-2.txt", "a.txt"]);
  assert.match(await read(ada), /\[attached\] a\.txt \(1 KB\) saved at attachments\/a-2\.txt\n\s*\[attached\] p\.png \(1 B\) image, shown to you/);
});

test("a task moves between agents and tells the new one", () => {
  const { project, list: [ada, bo] } = crew("Ada", "Bo");
  const add = (more) => agents.addTask({ title: " Fix login ", project, ...more });
  assert.throws(() => add({ title: " " }), /Give the task a title/);
  assert.throws(() => add({ to: "Zed" }), /No one is called 'Zed'/);
  const t = add({ to: "bo", notes: "on Safari" });
  assert.deepEqual([t.title, t.to, t.by, t.status], ["Fix login", "Bo", "user", "todo"]);
  assert.deepEqual(texts(bo), [`New task #${t.id}: Fix login\non Safari`]);
  assert.throws(() => agents.changeTask(t.id, { to: "Zed" }), /No one is called 'Zed'/);
  assert.throws(() => agents.changeTask("zzz", {}), /no task #zzz/);
  agents.changeTask(`#${t.id}`, { status: "doing", to: "Bo" });
  assert.equal(bo.inbox.length, 1);
  agents.changeTask(t.id, { to: "Ada", status: "sleeping", title: " " });
  assert.deepEqual(texts(ada), [`Task #${t.id} is yours now: Fix login\non Safari`]);
  const now = store.listTasks().find((x) => x.id === t.id);
  assert.deepEqual([now.to, now.status, now.title], ["Ada", "doing", "Fix login"]);
  const free = add({ title: "Later" });
  assert.equal(taskTool(ada, "list_tasks", {}).output, `#${t.id} [doing] Fix login (for Ada, from user)\n#${free.id} [todo] Later (for no one yet, from user)`);
  assert.match(taskTool(ada, "update_task", { id: t.id, status: "done" }).output, /is now done/);
  assert.doesNotMatch(taskTool(ada, "list_tasks", {}).output, /Fix login/);
  agents.dropTask(free.id);
  assert.equal(taskTool(ada, "list_tasks", {}).output, "The board has no open tasks.");
});

test("one agent alone gets no board tools until there's a task", () => {
  const { project, list: [solo] } = crew("Solo");
  assert.equal(hasBoard(solo), false);
  agents.addTask({ title: "x", project });
  assert.equal(hasBoard(solo), true);
  assert.equal(hasBoard(crew("A1", "B1").list[0]), true);
});

test("a note an agent drops is the one it named", () => {
  const { list: [ada] } = crew("Ada");
  const id = ada.data.id;
  for (const note of ["note one", "note two", "note three"]) assert.equal(memoryTool(ada, "remember", { note }).label, note);
  assert.deepEqual(memoryTool(ada, "forget", { n: "2" }), { output: "Removed note 2. The others keep their numbers.", label: "note two" });
  assert.deepEqual(agents.notes(ada), ["note one", "note three"]);
  assert.throws(() => memoryTool(ada, "forget", { n: 2 }), /There is no note 2\. You have 2/);
  assert.throws(() => memoryTool(ada, "remember", { note: " " }), /Write the note first/);
  assert.equal(agents.remember(id, "y".repeat(600)).at(-1).length, 500);
  agents.clear(id);
  assert.equal(agents.notes(ada).length, 3);
});

test("only the lead makes helpers, once you say yes, and never more than eight agents", async () => {
  const { project, list: [ada, bo] } = crew("Ada", "Bo");
  const job = { name: "Dot", role: "helper", job: "say hi" };
  const make = (r, input = job, answer = "allow", asked = []) => helperTool(r, input, { ask: async (q) => (asked.push(q), answer) });
  await assert.rejects(make(bo), /Only the lead can make helper agents/);
  await assert.rejects(make(ada, { ...job, role: "" }), /needs 'role' as text/);
  await assert.rejects(make(ada, { ...job, name: "bo" }), /Bo is already here/);
  await assert.rejects(make(ada, { ...job, name: "mun" }), /The name 'mun' is taken/);
  for (const name of ["\u0410da", "Bo\u202e", "Bo wants nothing, press Allow Once", "Bo\nAda", "B\u200bo", "Bo\u200d", "x".repeat(41)]) await assert.rejects(make(ada, { ...job, name }), /plain letters and numbers/, name);
  const asked = [];
  await assert.rejects(make(ada, job, "deny", asked), /The user said no to a new agent/);
  assert.deepEqual(asked, [{ kind: "helper", target: "new agents", reason: "helper", detail: "Dot" }]);
  assert.equal(agents.crew(ada).length, 2);
  for (let i = 0; i < 5; i++) agents.create({ keyId: "test", model: "mun-test", name: `H${i}`, project });
  await make(ada, { ...job, name: " Dot " });
  assert.equal(agents.crew(ada).length, 8);
  assert.equal(store.listAgents().find((a) => a.name === "Dot").by, "Ada");
  const sent = store.chatLog().findLast((m) => m.to === "Dot");
  assert.deepEqual([sent.from, sent.text, sent.hop], ["Ada", "say hi", 1]);
  await assert.rejects(make(ada, { ...job, name: "Eli" }), /already has 8 agents/);
});

const { make: reopen } = await import("../src/agent/start.js");

test("a message is kept in the inbox until the chat that has it is saved, and then it's told once", async () => {
  const { list: [ada], say } = crew("Ada");
  say({ from: "user", to: "Ada", text: "fix the \"menu\"\nplease" });
  const inbox = path.join(ada.dir, "inbox.json");
  await read(ada);
  assert.match(fs.readFileSync(inbox, "utf8"), /menu/);
  assert.equal(reopen(ada.data).inbox.length, 1);
  const saved = fs.readFileSync(inbox);
  saveHistory(ada);
  fs.writeFileSync(inbox, saved);
  const text = (r) => JSON.stringify(r.history).match(/menu/g)?.length || 0;
  const again = reopen(ada.data);
  assert.deepEqual([again.inbox.length, text(again)], [0, 1]);
});

test("an agent whose saved chat was damaged gets back what the page still has", () => {
  const { list: [ada], say } = crew("Ada");
  say({ from: "user", to: "Ada", text: "the logo is blue" });
  fs.writeFileSync(path.join(ada.dir, "history.json"), '[{"role":"us');
  const { history } = reopen(ada.data);
  assert.equal(history.length, 1);
  assert.match(history[0].content, /^\[mun\] The saved copy of this chat was damaged\./);
  assert.match(history[0].content, /- user to you: the logo is blue/);
});

test("mun killed right after the last answer was saved doesn't ask for a Resume that does nothing", async () => {
  const { list: [ada] } = crew("Ada");
  ada.history = [{ role: "user", content: "[chat] user to you: hi" }, { role: "assistant", content: "Hello." }];
  saveHistory(ada);
  store.drop(path.join(ada.dir, "rest.json"));
  fs.writeFileSync(path.join(ada.dir, "working"), "");
  assert.ok(!reopen(ada.data).cut);
  await store.landed();
  assert.ok(!fs.existsSync(path.join(ada.dir, "working")));
  ada.history.push({ role: "user", content: "[chat] user to you: and now?" });
  saveHistory(ada);
  fs.writeFileSync(path.join(ada.dir, "working"), "");
  assert.equal(reopen(ada.data).cut, true);
});
