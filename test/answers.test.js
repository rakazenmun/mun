import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-answers-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

const key = await api("POST", "/api/keys", { provider: "anthropic", label: "k", secret: "sk-ant-test-123456" });
const tell = (to, text) => [{ tool: "send_message", input: { to, text } }];
const say = (text) => [{ text }];

test.after(() => {
  server.close();
  mock.server.close();
});

async function team(title, names) {
  const proj = await api("POST", "/api/projects", { name: title });
  for (const name of names) await api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", project: proj.id });
  return proj.id;
}

async function chat(project, to, text) {
  await api("POST", "/api/chat", { to, text, project });
  let calm = 0;
  for (let i = 0; i < 200 && calm < 6; i++) {
    const s = await api("GET", "/api/state");
    calm = s.agents.every((a) => a.status === "idle" && !a.queued) ? calm + 1 : 0;
    await new Promise((r) => setTimeout(r, 25));
  }
  return (await api("GET", "/api/state")).chat.filter((m) => m.project === project).map((m) => `${m.from}>${m.to}: ${m.text}`);
}

test("a plain answer goes back to the agent that asked and then to the user", async () => {
  const id = await team("Two", ["Ann", "Bob"]);
  mock.queue.by.Ann = [tell("Bob", "What is 2+2?"), say("Bob says 4.")];
  mock.queue.by.Bob = [say("4")];
  assert.deepEqual(await chat(id, "Ann", "ask Bob"), ["user>Ann: ask Bob", "Ann>Bob: What is 2+2?", "Bob>Ann: 4", "Ann>user: Bob says 4."]);
});

test("an answer sent with send_message gets to the user too", async () => {
  const id = await team("Sent", ["Cat", "Dan"]);
  mock.queue.by.Cat = [tell("Dan", "What is 2+2?"), say("Dan says 4.")];
  mock.queue.by.Dan = [tell("Cat", "4")];
  assert.equal((await chat(id, "Cat", "ask Dan")).at(-1), "Cat>user: Dan says 4.");
});

test("an answer climbs back through three agents", async () => {
  const id = await team("Three", ["Eve", "Fay", "Gus"]);
  mock.queue.by.Eve = [tell("Fay", "Get the number."), say("It's 7.")];
  mock.queue.by.Fay = [tell("Gus", "Which number?"), say("Gus says 7.")];
  mock.queue.by.Gus = [say("7")];
  assert.deepEqual((await chat(id, "Eve", "get the number")).slice(3), ["Gus>Fay: 7", "Fay>Eve: Gus says 7.", "Eve>user: It's 7."]);
});

test("thanks after an answer doesn't start another round", async () => {
  const id = await team("Thanks", ["Hal", "Ivy"]);
  mock.queue.by.Hal = [tell("Ivy", "What is 2+2?"), [...tell("user", "It's 4."), ...tell("Ivy", "Thanks!")], say("extra")];
  mock.queue.by.Ivy = [say("4"), say("You're welcome!")];
  const got = await chat(id, "Hal", "ask Ivy");
  assert.equal(got.at(-1), "Hal>Ivy: Thanks!");
  assert.equal(mock.queue.by.Hal.length, 1);
  mock.queue.by.Hal = [];
});

test("a follow-up that led to work is answered", async () => {
  const id = await team("More", ["Jan", "Kim"]);
  mock.queue.by.Jan = [tell("Kim", "What is 2+2?"), tell("Kim", "Save it to a.txt."), say("Kim saved 4 to a.txt.")];
  mock.queue.by.Kim = [say("4"), [{ tool: "write_file", input: { path: "a.txt", content: "4" } }], say("Saved.")];
  assert.deepEqual((await chat(id, "Jan", "ask Kim and save it")).slice(3), ["Jan>Kim: Save it to a.txt.", "Kim>Jan: Saved.", "Jan>user: Kim saved 4 to a.txt."]);
});

test("work handed straight on ends with the user and not with the last agent", async () => {
  const id = await team("Straight", ["Kay", "Lou", "Mia"]);
  mock.queue.by.Kay = [tell("Lou", "Write it and send it to Mia."), say("It's written and checked.")];
  mock.queue.by.Lou = [tell("Mia", "Please check it, then tell Kay.")];
  mock.queue.by.Mia = [tell("Kay", "It's good.")];
  assert.deepEqual((await chat(id, "Kay", "write it")).slice(3), ["Mia>Kay: It's good.", "Kay>user: It's written and checked."]);
});

test("a plain answer to a task from an agent goes back to it and then to the user", async () => {
  const id = await team("Tasked", ["Nia", "Oto"]);
  mock.queue.by.Nia = [[{ tool: "add_task", input: { title: "Count them", to: "Oto" } }], say("Oto counts them."), say("There are 7.")];
  mock.queue.by.Oto = [say("7")];
  const got = await chat(id, "Nia", "how many are there?");
  assert.ok(got.includes("Oto>Nia: 7"));
  assert.equal(got.at(-1), "Nia>user: There are 7.");
});
