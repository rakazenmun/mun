import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-saved-"));
process.env.MUN_HOME = home;
const store = await import("../src/store.js");
process.setMaxListeners(40);
let n = 0;
const reopen = () => import(`../src/store.js?${++n}`);
const file = (name) => fs.readFileSync(path.join(home, name), "utf8");
const agent = (name) => store.addAgent({ keyId: "local", name, model: "qwen3:8b" });

test.after(() => fs.rmSync(home, { recursive: true, force: true }));

test("a key you remove is gone from the disk, and the others stay", async () => {
  const gone = store.addKey({ provider: "openai", label: "Work", secret: "sk-remove-me-1234" });
  const kept = store.addKey({ provider: "gemini", secret: "  AIza-keep-me-5678\n" });
  assert.deepEqual((await reopen()).listKeys().filter((k) => [gone, kept].includes(k.id)).map((k) => [k.label, k.hint]), [["Work", "…1234"], ["gemini", "…5678"]]);
  store.removeKey(gone);
  for (const name of ["keys.json", "good/keys.json"]) assert.doesNotMatch(file(name), /remove-me/);
  const again = await reopen();
  assert.equal(again.getKey(gone), undefined);
  assert.equal(again.getKey(kept).secret, "AIza-keep-me-5678");
});

test("a short key shows none of its letters", () => {
  const id = store.addKey({ provider: "openai", secret: "short-key" });
  assert.equal(store.listKeys().find((k) => k.id === id).hint, "…");
  store.removeKey(id);
});

test("signing in again to the same account doesn't add a second key", async () => {
  const one = store.putKey({ provider: "chatgpt", account: "a@x.com", label: "ChatGPT" });
  store.putKey({ provider: "chatgpt", account: "b@x.com", label: "ChatGPT" });
  const again = store.putKey({ provider: "chatgpt", account: "a@x.com", label: "ChatGPT Plus" });
  assert.equal(again.id, one.id);
  const list = (await reopen()).listKeys().filter((k) => k.provider === "chatgpt");
  assert.deepEqual(list.map((k) => [k.account, k.label]), [["a@x.com", "ChatGPT Plus"], ["b@x.com", "ChatGPT"]]);
});

test("settings, tasks and templates are still there when mun opens again", async () => {
  store.setSettings({ theme: "oled", cap: 7 });
  const task = store.addTask({ title: "Fix the login", by: "user", project: "main" });
  const other = store.addTask({ title: "Drop me", by: "user", project: "main" });
  store.updateTask(task.id, { status: "doing" });
  store.removeTask(other.id);
  const a = agent("Ada");
  const mine = store.addTemplate(a, "Coder");
  store.removeTemplate(store.addTemplate(a, "Old").id);
  const again = await reopen();
  assert.deepEqual([again.settings().theme, again.settings().cap], ["oled", 7]);
  assert.deepEqual(again.listTasks().map((t) => [t.title, t.status]), [["Fix the login", "doing"]]);
  assert.deepEqual(again.listTemplates().map((t) => [t.id, t.name]), [[mine.id, "Coder"]]);
});

test("spending adds up and survives a restart", async () => {
  store.addUsage("local", { input: 100, output: 20, cached: 5, cost: 0.5 });
  store.addUsage("local", { input: 10, cost: 0.25 });
  store.addUsage("local", { input: 1, output: 2, cost: 0 }, false);
  const used = (await reopen()).listKeys()[0].usage;
  assert.deepEqual(used, { input: 111, cached: 5, output: 22, cost: 0.75, priced: true, requests: 2, today: 2 });
  store.addUsage("local", { input: 1, cost: 0, guess: true });
  assert.equal((await reopen()).listKeys()[0].usage.priced, false);
});

test("a key used on another day starts its count for today at zero", async () => {
  const usage = JSON.parse(file("usage.json"));
  usage.local.day = "Mon Jan 01 2001";
  fs.writeFileSync(path.join(home, "usage.json"), JSON.stringify(usage));
  const again = await reopen();
  assert.equal(again.listKeys()[0].usage.today, 0);
  assert.equal(again.addUsage("local", { cost: 0 }).today, 1);
});

test("removing an agent takes its schedules, triggers and permissions with it", async () => {
  const [a, b] = [agent("Bo"), agent("Cy")];
  store.saveSchedules([a, b].map((x) => ({ id: `s${x.name}`, agentId: x.id, text: "go" })));
  store.saveTriggers([a, b].map((x) => ({ id: `t${x.name}`, agentId: x.id, token: `ghp_${x.name}` })));
  for (const x of [a, b]) store.addRule(x.id, { kind: "command", target: "ls" });
  store.removeAgent(a.id);
  const again = await reopen();
  assert.equal(again.getAgentData(a.id), undefined);
  assert.deepEqual(again.listSchedules().map((s) => s.id), ["sCy"]);
  assert.deepEqual(again.listTriggers().map((s) => s.id), ["tCy"]);
  assert.deepEqual(again.rulesFor(a.id), []);
  assert.equal(again.rulesFor(b.id).length, 1);
  assert.doesNotMatch(file("triggers.json"), /ghp_Bo/);
});

test("a permission you take back stays taken back", async () => {
  const a = agent("Di");
  for (const target of ["ls", "pwd", "date"]) store.addRule(a.id, { kind: "command", target });
  store.addRule(a.id, { kind: "command", target: "ls" });
  assert.equal(store.rulesFor(a.id).length, 3);
  store.removeRule(a.id, 1);
  assert.deepEqual((await reopen()).rulesFor(a.id).map((r) => r.target), ["ls", "date"]);
  store.dropRules(a.id, (r) => r.target === "ls");
  assert.deepEqual((await reopen()).rulesFor(a.id).map((r) => r.target), ["date"]);
});

test("removing a project takes its chat and tasks, and nobody else's", async () => {
  const p = store.addProject("Side");
  store.setProject(p.id, { name: "Side job" });
  assert.equal((await reopen()).getProject(p.id).name, "Side job");
  store.setSettings({ project: p.id });
  assert.equal(store.current(), p.id);
  for (const project of ["main", p.id]) {
    store.pushChat({ id: `c-${project}`, at: Date.now(), text: "hi", project });
    store.addTask({ title: `t-${project}`, by: "user", project });
  }
  store.removeProject(p.id);
  const again = await reopen();
  assert.deepEqual(again.listProjects().map((x) => x.id), ["main"]);
  assert.equal(again.current(), "main");
  assert.deepEqual(again.chatLog().map((m) => m.id), ["c-main"]);
  assert.deepEqual(again.listTasks().map((t) => t.title), ["Fix the login", "t-main"]);
});

test("messages a crash left out of the main file come back once and in order", async () => {
  const at = (id, n) => ({ id, at: n, text: id, project: "main" });
  fs.writeFileSync(path.join(home, "chat.json"), JSON.stringify([at("a", 10), at("c", 30)]));
  fs.writeFileSync(path.join(home, "chat-new.jsonl"), ["", at("d", 40), at("c", 30), at("b", 20)].map((m) => m && JSON.stringify(m)).join("\n"));
  const again = await reopen();
  assert.deepEqual(again.chatLog().map((m) => m.id), ["a", "b", "c", "d"]);
  assert.deepEqual(JSON.parse(file("chat.json")).map((m) => m.id), ["a", "b", "c", "d"]);
  await store.landed();
  assert.ok(!fs.existsSync(path.join(home, "chat-new.jsonl")));
});

test("a long chat keeps its newest 2,000 messages and every other project's", async () => {
  const list = Array.from({ length: 2000 }, (_, i) => ({ id: `m${i}`, at: i, text: "x", project: i % 1000 ? "main" : "p2" }));
  list.push(...Array.from({ length: 2 }, (_, i) => ({ id: `n${i}`, at: 3000 + i, text: "x", project: "main" })));
  fs.writeFileSync(path.join(home, "chat.json"), JSON.stringify(list));
  const again = await reopen();
  again.pushChat({ id: "last", at: 4000, text: "x", project: "main" });
  const ids = again.chatLog().map((m) => m.id);
  assert.equal(ids.length, 2002);
  assert.deepEqual(ids.slice(0, 3), ["m0", "m2", "m3"]);
  assert.equal(ids.at(-1), "last");
});

test("a full disk keeps the old file whole, and the new one goes in once there's room", () => {
  store.setSettings({ theme: "candy" });
  const { renameSync } = fs;
  fs.renameSync = () => {
    throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
  };
  try {
    store.setSettings({ theme: "sunset" });
    assert.equal(JSON.parse(file("settings.json")).theme, "candy");
  } finally {
    fs.renameSync = renameSync;
  }
  store.setSettings({ sound: false });
  assert.equal(JSON.parse(file("settings.json")).theme, "sunset");
  assert.ok(!fs.readdirSync(home).some((f) => f.endsWith(".tmp")));
});

test("keys and chats can't be read by other users of the computer", { skip: process.platform === "win32" }, () => {
  store.pushChat({ id: "p", at: Date.now(), text: "secret", project: "main" });
  const up = store.addUpload({ name: "a.png", type: "image/png", data: Buffer.from("x").toString("base64") });
  const mode = (f) => (fs.statSync(path.join(home, f)).mode & 0o777).toString(8);
  assert.equal(mode("."), "700");
  for (const f of ["keys.json", "settings.json", "chat-new.jsonl", `uploads/${up.id}`, `uploads/${up.id}.json`]) assert.equal(mode(f), "600", f);
});

test("a file that's too big or empty says so instead of being cut", () => {
  const up = (type, size) => () => store.addUpload({ name: "../../a.png", type, data: Buffer.alloc(size, 1).toString("base64") });
  assert.throws(up("image/png", 0), /a\.png is empty/);
  assert.throws(up("image/png", 5e6 + 1), /a\.png is 5\.0 MB\. Images can be up to 5 MB/);
  assert.throws(up("text/plain", 20e6 + 1), /Files can be up to 20 MB/);
  const ok = up("text/plain", 6e6)();
  assert.equal(ok.name, "a.png");
  assert.equal(store.getUpload(ok.id).size, 6e6);
  assert.equal(store.getUpload("../keys"), null);
});
