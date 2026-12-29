import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-pass-")));
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const mock = await mockServer();
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = server.token;

test.after(() => {
  server.close();
  mock.server.close();
});

const api = async (method, url, data) => (await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined })).json();

async function until(check, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

const asked = (name) => mock.seen.filter((s) => s.url.startsWith("/v1/messages") && s.body?.stream && JSON.stringify(s.body.system).includes(`You are ${name},`)).map((s) => JSON.stringify(s.body.messages));
const idle = async (id) => (await api("GET", "/api/state")).agents.find((a) => a.id === id)?.status === "idle";

const key = await api("POST", "/api/keys", { provider: "anthropic", label: "T", secret: "sk-ant-test-0123456789-secret" });

async function pair(a, b) {
  const one = await api("POST", "/api/agents", { keyId: key.id, name: a, model: "claude-test" });
  const two = await api("POST", "/api/agents", { keyId: key.id, name: b, model: "claude-test" });
  return [one, two];
}

async function done(...list) {
  for (const a of list) await until(() => idle(a.id));
  for (const a of list) await api("DELETE", `/api/agents/${a.id}`);
}

test("an agent can send a file from its folder to another agent", async () => {
  const [writer, editor] = await pair("Writer", "Editor");
  fs.mkdirSync(path.join(writer.folder, "drafts"));
  fs.writeFileSync(path.join(writer.folder, "drafts", "draft.md"), "# Draft\nfirst try");
  mock.queue.by.Writer = [[{ tool: "send_message", input: { to: "Editor", text: "here is the draft", files: ["drafts/draft.md"] } }], [{ text: "ok" }]];
  mock.queue.by.Editor = [[{ text: "got it" }]];
  await api("POST", "/api/chat", { to: "Writer", text: "write it and pass it on" });
  const copy = path.join(editor.folder, "attachments", "draft.md");
  await until(() => fs.existsSync(copy));
  assert.equal(fs.readFileSync(copy, "utf8"), "# Draft\nfirst try");
  const seen = await until(() => asked("Editor").at(-1));
  assert.ok(seen.includes("[chat] Writer to you: here is the draft"));
  assert.ok(seen.includes("[attached] draft.md"));
  assert.ok(seen.includes("saved at attachments/draft.md"));
  assert.ok(!seen.includes(writer.folder));
  assert.equal(fs.readFileSync(path.join(writer.folder, "drafts", "draft.md"), "utf8"), "# Draft\nfirst try");
  const chat = (await api("GET", "/api/state")).chat.find((m) => m.from === "Writer" && m.to === "Editor");
  assert.equal(chat.files[0].name, "draft.md");
  await done(writer, editor);
});

test("an agent can't send a file from outside its folder", async () => {
  const [eve, bob] = await pair("Eve", "Bob");
  const secret = path.join(home, "secret.txt");
  fs.writeFileSync(secret, "keys");
  fs.writeFileSync(path.join(bob.folder, "bob.txt"), "bob's notes");
  mock.queue.by.Eve = [[{ tool: "send_message", input: { to: "Bob", text: "look", files: [secret] } }, { tool: "send_message", input: { to: "Bob", text: "look", files: [path.join(bob.folder, "bob.txt")] } }, { tool: "send_message", input: { to: "Bob", text: "look", files: ["../secret.txt"] } }], [{ text: "ok" }]];
  mock.queue.by.Bob = [[{ text: "ok" }]];
  await api("POST", "/api/chat", { to: "Eve", text: "send it" });
  await until(() => idle(eve.id));
  const last = asked("Eve").at(-1);
  assert.equal(last.split("is outside your folder").length - 1, 3);
  assert.ok(!fs.existsSync(path.join(bob.folder, "attachments")));
  assert.equal((await api("GET", "/api/state")).chat.filter((m) => m.from === "Eve" && m.to === "Bob").length, 0);
  await done(eve, bob);
});

test("a link in the folder can't carry an outside file to another agent", async () => {
  const [eve, bob] = await pair("Eve", "Bob");
  const outside = fs.mkdtempSync(path.join(home, "outside-"));
  fs.writeFileSync(path.join(outside, "x.txt"), "private");
  fs.symlinkSync(path.join(outside, "x.txt"), path.join(eve.folder, "x.txt"));
  fs.symlinkSync(outside, path.join(eve.folder, "out"));
  mock.queue.by.Eve = [[{ tool: "send_message", input: { to: "Bob", text: "look", files: ["x.txt"] } }, { tool: "send_message", input: { to: "Bob", text: "look", files: ["out/x.txt"] } }], [{ text: "ok" }]];
  mock.queue.by.Bob = [[{ text: "ok" }]];
  await api("POST", "/api/chat", { to: "Eve", text: "send it" });
  await until(() => idle(eve.id));
  const last = asked("Eve").at(-1);
  assert.equal(last.split("is outside your folder").length - 1, 2);
  assert.ok(!fs.existsSync(path.join(bob.folder, "attachments")));
  await done(eve, bob);
});

test("a missing file or a folder gets a clear error and nothing is sent", async () => {
  const [eve, bob] = await pair("Eve", "Bob");
  fs.mkdirSync(path.join(eve.folder, "stuff"));
  mock.queue.by.Eve = [[{ tool: "send_message", input: { to: "Bob", text: "look", files: ["nope.md"] } }, { tool: "send_message", input: { to: "Bob", text: "look", files: ["stuff"] } }], [{ text: "ok" }]];
  mock.queue.by.Bob = [[{ text: "ok" }]];
  await api("POST", "/api/chat", { to: "Eve", text: "send it" });
  await until(() => idle(eve.id));
  const last = asked("Eve").at(-1);
  assert.ok(last.includes("There is no nope.md in your folder."));
  assert.ok(last.includes("stuff isn't a file. Your message wasn't sent. Fix files or leave it out, then send it again."));
  assert.equal((await api("GET", "/api/state")).chat.filter((m) => m.from === "Eve" && m.to === "Bob").length, 0);
  await done(eve, bob);
});

test("a file sent to everyone lands in each agent's own folder", async () => {
  const lead = await api("POST", "/api/agents", { keyId: key.id, name: "Lead", model: "claude-test" });
  const [ann, ben] = await pair("Ann", "Ben");
  fs.writeFileSync(path.join(lead.folder, "plan.txt"), "step 1");
  mock.queue.by.Lead = [[{ tool: "send_message", input: { to: "everyone", text: "Ann and Ben, read the plan", files: "[\"plan.txt\"]" } }], [{ text: "ok" }]];
  mock.queue.by.Ann = [[{ text: "ok" }]];
  mock.queue.by.Ben = [[{ text: "ok" }]];
  await api("POST", "/api/chat", { to: "Lead", text: "share the plan" });
  for (const a of [ann, ben]) await until(() => fs.existsSync(path.join(a.folder, "attachments", "plan.txt")));
  assert.ok(!fs.existsSync(path.join(lead.folder, "attachments")));
  await done(lead, ann, ben);
});

test("an image an agent sends is saved in the other folder and shown to it", async () => {
  const [eve, bob] = await pair("Eve", "Bob");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  fs.writeFileSync(path.join(eve.folder, "logo.png"), png);
  mock.queue.by.Eve = [[{ tool: "send_message", input: { to: "Bob", text: "the logo", files: ["logo.png"] } }], [{ text: "ok" }]];
  mock.queue.by.Bob = [[{ text: "ok" }]];
  await api("POST", "/api/chat", { to: "Eve", text: "send the logo" });
  await until(() => fs.existsSync(path.join(bob.folder, "attachments", "logo.png")));
  assert.deepEqual(fs.readFileSync(path.join(bob.folder, "attachments", "logo.png")), png);
  const seen = await until(() => asked("Bob").at(-1));
  assert.ok(seen.includes("\"type\":\"image\""));
  await done(eve, bob);
});

test("send_message carries at most 10 files", async () => {
  const [eve, bob] = await pair("Eve", "Bob");
  const names = Array.from({ length: 11 }, (_, i) => `f${i}.txt`);
  for (const n of names) fs.writeFileSync(path.join(eve.folder, n), n);
  mock.queue.by.Eve = [[{ tool: "send_message", input: { to: "Bob", text: "all", files: names } }], [{ text: "ok" }]];
  mock.queue.by.Bob = [[{ text: "ok" }]];
  await api("POST", "/api/chat", { to: "Eve", text: "send them" });
  await until(() => idle(eve.id));
  assert.ok(asked("Eve").at(-1).includes("up to 10 files"));
  assert.ok(!fs.existsSync(path.join(bob.folder, "attachments")));
  await done(eve, bob);
});
