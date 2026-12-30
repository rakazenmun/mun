import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-said-"));
process.env.MUN_HOME = home;
const mock = await mockServer();
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
const { runners } = await import("../src/agent/runners.js");
const server = await start({ port: 0, quiet: true });
const call = async (method, url, body) => {
  const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const say = (text) => [{ text }];
const key = (await call("POST", "/api/keys", { provider: "anthropic", secret: "made-up-key-1" })).body.id;
for (const name of ["Ada", "Bo", "Cy"]) await call("POST", "/api/agents", { keyId: key, name, model: "claude-test" });
const by = Object.fromEntries(agents.all().map((a) => [a.name, runners.get(a.id)]));
const chat = async () => (await call("GET", "/api/state")).body.chat.map((m) => `${m.from}>${m.to}: ${m.text}`);
const last = async (text) => (await call("GET", "/api/state")).body.chat.findLast((m) => m.text === text).id;
async function rest() {
  for (const end = Date.now() + 20000; Date.now() < end; await new Promise((r) => setTimeout(r, 30))) {
    const { body } = await call("GET", "/api/state");
    if (!body.waiting.length && body.agents.every((a) => a.status === "idle")) return;
  }
  throw new Error("still busy");
}
const post = async (to, text, more) => {
  await call("POST", "/api/chat", { to, text, ...more });
  await rest();
};

test.after(() => {
  server.closeAllConnections();
  server.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

test("editing a message to one agent takes back what it said since, and leaves the others", async () => {
  mock.queue.by.Ada = [say("A blue one."), say("Bigger now.")];
  mock.queue.by.Bo = [say("Tests pass.")];
  await post("Ada", "make a buton");
  await post("Bo", "run the tests");
  await post("Ada", "bigger");
  mock.queue.by.Ada = [say("A green one.")];
  const id = await last("make a buton");
  assert.equal((await call("POST", `/api/chat/${id}`, { text: "make a green button" })).status, 200);
  await rest();
  assert.deepEqual(await chat(), ["user>Bo: run the tests", "Bo>user: Tests pass.", "user>Ada: make a green button", "Ada>user: A green one."]);
  const sent = JSON.stringify(mock.seen.at(-1).body.messages);
  assert.ok(sent.includes("make a green button"));
  assert.ok(!sent.includes("buton") && !sent.includes("bigger"));
  assert.equal((await call("POST", `/api/chat/${id}`, { text: "x" })).body.error, "That message is gone.");
});

test("the agent's own Edit leaves one message in the team chat too", async () => {
  const ada = by.Ada;
  mock.queue.by.Ada = [say("A red one.")];
  const ev = ada.events.find((e) => e.text === "make a green button");
  await call("POST", `/api/agents/${ada.data.id}/rewind`, { n: ev.n, text: "make a red button" });
  await rest();
  assert.deepEqual((await chat()).filter((t) => /button|one\./.test(t)), ["user>Ada: make a red button", "Ada>user: A red one."]);
});

test("a message to each agent is asked again of each", async () => {
  Object.assign(mock.queue.by, { Ada: [say("one")], Bo: [say("two")], Cy: [say("three")] });
  await post("everyone", "wich color", { all: true });
  Object.assign(mock.queue.by, { Ada: [say("red")], Bo: [say("blue")], Cy: [say("pink")] });
  assert.equal((await call("POST", `/api/chat/${await last("wich color")}`, { text: "which color" })).status, 200);
  await rest();
  const now = await chat();
  assert.ok(!now.some((t) => /wich|: (one|two|three)$/.test(t)), now.join("\n"));
  assert.deepEqual(now.slice(-4).map((t) => t.split(": ")[1]).sort(), ["blue", "pink", "red", "which color"]);
});

test("a message to everyone goes back only for who answered it, and nobody else hears the old words", async () => {
  mock.queue.by.Bo = [say("Bo here.")];
  await post("everyone", "Bo, fix teh login");
  assert.ok(by.Cy.heard.some((m) => m.text === "Bo, fix teh login"));
  const cy = by.Cy.history.length;
  mock.queue.by.Bo = [say("Login fixed.")];
  assert.equal((await call("POST", `/api/chat/${await last("Bo, fix teh login")}`, { text: "Bo, fix the login" })).status, 200);
  await rest();
  assert.deepEqual((await chat()).slice(-2), ["user>everyone: Bo, fix the login", "Bo>user: Login fixed."]);
  assert.equal(by.Cy.history.length, cy);
  assert.deepEqual(by.Cy.heard.filter((m) => m.from === "user").map((m) => m.text), ["Bo, fix the login"]);
});

test("only your own messages can be edited, and not into nothing", async () => {
  const { chat: all } = (await call("GET", "/api/state")).body;
  assert.equal((await call("POST", `/api/chat/${all.at(-1).id}`, { text: "x" })).body.error, "That message can't be edited.");
  assert.equal((await call("POST", `/api/chat/${all.at(-2).id}`, { text: "  " })).body.error, "Write a message first.");
  assert.equal((await call("GET", "/api/state")).body.chat.length, all.length);
});

test("the edited chat is what's there after a crash", async () => {
  mock.queue.by.Ada = [say("first"), say("second"), say("third")];
  for (const text of ["one", "two"]) {
    await call("POST", "/api/chat", { to: "Ada", text });
    await rest();
  }
  const gone = await last("two");
  assert.equal((await call("POST", `/api/chat/${gone}`, { text: "two again" })).status, 200);
  await rest();
  const now = (await call("GET", "/api/state")).body.chat.map((m) => m.id);
  assert.ok(!now.includes(gone));
  const copy = path.join(home, "crashed");
  fs.mkdirSync(copy);
  for (const f of ["chat.json", "chat-new.jsonl", "projects.json"]) if (fs.existsSync(path.join(home, f))) fs.copyFileSync(path.join(home, f), path.join(copy, f));
  const look = `import(${JSON.stringify(new URL("../src/store.js", import.meta.url).href)}).then((s) => console.log(JSON.stringify(s.chatLog().map((m) => m.id))))`;
  const out = execFileSync(process.execPath, ["-e", look], { env: { ...process.env, MUN_HOME: copy }, encoding: "utf8" });
  assert.deepEqual(JSON.parse(out), now);
});
