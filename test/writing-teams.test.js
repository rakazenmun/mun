import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-writing-")));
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

async function until(check, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

const draft = "# Bake sale\n\nCome to the gym on Friday at 3. Every cookie is a dollar.";
const final = "# Bake sale\n\nCome to the gym Friday at 3. Cookies are a dollar.";
const shipped = async (name) => (await api("GET", "/api/state")).teams.find((t) => t.name === name);
const chat = async () => (await api("GET", "/api/state")).chat;

async function clear() {
  for (const a of (await api("GET", "/api/state")).agents) await api("DELETE", `/api/agents/${a.id}`);
}

test("the writing teams tell the writer to attach the draft and the editor to read it", async () => {
  for (const name of ["Writing Team", "Local Writing Team"]) {
    const team = await shipped(name);
    const writer = team.agents.find((a) => a.name === "Writer");
    const editor = team.agents.find((a) => a.name === "Editor");
    assert.match(writer.role, /attach draft\.md to your send_message to Editor/);
    assert.doesNotMatch(writer.role, /whole draft in your send_message/);
    assert.match(editor.role, /draft file\. Then read it with read_file/);
  }
});

test("the writing team passes the draft to the editor as a file", async () => {
  await clear();
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "T", secret: "sk-ant-test-0123456789-secret" });
  const made = await api("POST", "/api/teams", { team: await shipped("Writing Team"), keyId: key.id });
  const [outliner, writer, editor] = made.agents;
  assert.deepEqual(made.agents.map((a) => a.name), ["Outliner", "Writer", "Editor"]);
  mock.queue.by.Outliner = [[{ tool: "send_message", input: { to: "Writer", text: "For parents. One line: gym, Friday 3, cookies a dollar." } }], [{ text: "ok" }]];
  mock.queue.by.Writer = [
    [{ tool: "write_file", input: { path: "draft.md", content: draft } }],
    [{ tool: "send_message", input: { to: "Editor", text: "Draft attached.", files: ["draft.md"] } }],
    [{ text: "ok" }],
  ];
  mock.queue.by.Editor = [
    [{ tool: "read_file", input: { path: "attachments/draft.md" } }],
    [{ tool: "write_file", input: { path: "final.md", content: final } }],
    [{ tool: "send_message", input: { to: "user", text: final } }],
    [{ text: "ok" }],
  ];
  await api("POST", "/api/chat", { to: "Outliner", text: "write a bake sale note" });
  await until(async () => (await chat()).some((m) => m.from === "Editor" && m.to === "user"));

  const handoff = (await chat()).find((m) => m.from === "Writer" && m.to === "Editor");
  assert.equal(handoff.text, "Draft attached.");
  assert.deepEqual(handoff.files.map((f) => f.name), ["draft.md"]);
  assert.equal(fs.readFileSync(path.join(editor.folder, "attachments", "draft.md"), "utf8"), draft);
  assert.equal(fs.readFileSync(path.join(writer.folder, "draft.md"), "utf8"), draft);
  assert.equal(fs.readFileSync(path.join(editor.folder, "final.md"), "utf8"), final);
  assert.ok(!fs.existsSync(path.join(outliner.folder, "attachments")));

  const ev = (await api("GET", `/api/agents/${editor.id}`)).events;
  assert.ok(ev.find((e) => e.type === "tool" && e.name === "read_file").output.includes("Every cookie is a dollar."));
  for (const a of made.agents) await until(async () => (await api("GET", "/api/state")).agents.find((x) => x.id === a.id).status === "idle");
});

test("the local writing team passes the draft to the editor as a file", async () => {
  await clear();
  const key = await api("POST", "/api/keys", { provider: "ollama", url: mock.url });
  const made = await api("POST", "/api/teams", { team: await shipped("Local Writing Team"), keyId: key.id });
  const [writer, editor] = made.agents;
  mock.queue.ollama.push(
    [{ tool: "write_file", input: { path: "draft.md", content: draft } }],
    [{ tool: "send_message", input: { to: "Editor", text: "Draft attached.", files: ["draft.md"] } }],
    [{ tool: "read_file", input: { path: "attachments/draft.md" } }],
    [{ tool: "write_file", input: { path: "final.md", content: final } }],
    [{ tool: "send_message", input: { to: "user", text: final } }],
  );
  const before = (await chat()).length;
  await api("POST", "/api/chat", { to: "Writer", text: "write a bake sale note" });
  await until(async () => (await chat()).slice(before).some((m) => m.from === "Editor" && m.to === "user" && m.text === final));

  const handoff = (await chat()).slice(before).find((m) => m.from === "Writer" && m.to === "Editor");
  assert.deepEqual(handoff.files.map((f) => f.name), ["draft.md"]);
  assert.equal(fs.readFileSync(path.join(editor.folder, "attachments", "draft.md"), "utf8"), draft);
  assert.equal(fs.readFileSync(path.join(editor.folder, "final.md"), "utf8"), final);
  const read = mock.seen.filter((s) => s.url === "/api/chat" && s.body?.stream !== false && JSON.stringify(s.body.messages).includes("[attached] draft.md"));
  assert.ok(read.length);
  assert.ok(JSON.stringify(read[0].body.messages).includes("saved at attachments/draft.md"));
  assert.ok(!JSON.stringify(read[0].body.messages).includes(writer.folder));
});
