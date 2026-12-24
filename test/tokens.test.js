import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-tokens-"));
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const mock = await mockServer();
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const { openai } = await import("../src/providers/openai.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

const steps = () => mock.seen.filter((s) => s.url.startsWith("/v1/messages") && s.body?.stream);

async function settle() {
  let last = -1;
  for (let quiet = 0; quiet < 12; ) {
    await new Promise((r) => setTimeout(r, 100));
    const busy = (await api("GET", "/api/state")).agents.some((a) => a.status === "working");
    const n = steps().length;
    quiet = busy || n !== last ? 0 : quiet + 1;
    last = n;
  }
}

test.after(() => {
  server.close();
  mock.server.close();
});

test("agents that keep naming each other stop at the hop and talk limits", async () => {
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "k", secret: "sk-ant-example-key" });
  await api("POST", "/api/teams", { team: fs.readFileSync(new URL("../teams/2-dev.mun", import.meta.url), "utf8"), keyId: key.id, model: "claude-sonnet-5-5" });
  mock.queue.check = () => JSON.stringify({ Planner: { reason: "plan", step_in: true }, Coder: { reason: "later", step_in: false }, Reviewer: { reason: "later", step_in: false } });
  const say = { Planner: "- **Coder**: build index.html\n- **Reviewer**: check it after", Coder: "Built it. Reviewer, can you check? Planner, done.", Reviewer: "Looks good. Coder, nice work. Planner, it's ready." };
  for (const n of Object.keys(say)) mock.queue.by[n] = Array.from({ length: 80 }, () => [{ tool: "send_message", input: { text: say[n] } }]);
  mock.queue.by.Planner[0] = [{ tool: "send_message", input: { to: "everyone", text: say.Planner } }];
  const before = steps().length;
  await api("POST", "/api/chat", { to: "everyone", text: "make a todo app in index.html" });
  await settle();
  const made = steps().length - before;
  assert.ok(made > 3, `only ${made} calls`);
  assert.ok(made <= 20, `${made} calls for one message`);
  const chat = (await api("GET", "/api/state")).chat.filter((m) => m.from !== "user");
  assert.ok(chat.every((m) => m.hop <= 11), `hop ${Math.max(...chat.map((m) => m.hop))}`);
});

test("a user message still wakes an agent after the limits and clears its queue", async () => {
  const state = await api("GET", "/api/state");
  const coder = state.agents.find((a) => a.name === "Coder");
  mock.queue.by.Coder = [(sent) => {
    assert.ok(sent.includes("go again"));
    return [{ tool: "send_message", input: { to: "user", text: "On it." } }];
  }];
  const before = steps().length;
  await api("POST", "/api/chat", { to: "Coder", text: "go again" });
  await settle();
  assert.equal(steps().length - before, 1);
  assert.equal((await api("GET", "/api/state")).agents.find((a) => a.id === coder.id).queued, 0);
});

test("router picks on a chatgpt plan ask for the least reasoning the model takes", async () => {
  const api2 = openai("", mock.url + "/cg", { token: async () => "at" });
  const done = (text) => [{ type: "response.output_text.delta", delta: text }, { type: "response.completed", response: { id: "r", status: "completed", output: [], usage: { input_tokens: 40, output_tokens: 3 } } }];
  mock.queue.cgNoEffort = ["none"];
  mock.queue.chatgpt.push(done("{}"), done("{}"));
  const before = mock.seen.length;
  assert.equal((await api2.ask({ model: "gpt-6.2-sol", system: "s", text: "t" })).text, "{}");
  assert.equal((await api2.ask({ model: "gpt-6.2-sol", system: "s", text: "t" })).text, "{}");
  const efforts = mock.seen.slice(before).filter((s) => s.url === "/cg/responses").map((s) => s.body.reasoning?.effort);
  assert.deepEqual(efforts, ["none", "minimal", "minimal"]);
  mock.queue.cgNoEffort = [];
});

test("one agent sends a long old result in full only during the turn that made it", async () => {
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "solo", secret: "sk-ant-example-key" });
  const a = await api("POST", "/api/agents", { keyId: key.id, name: "Solo", model: "claude-sonnet-5-5", full: true });
  fs.writeFileSync(path.join(a.folder, "big.txt"), "line of text\n".repeat(2500));
  const sizes = (sent) => JSON.parse(sent).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === "tool_result").map((b) => JSON.stringify(b.content).length);
  const seen = [];
  mock.queue.by.Solo = [
    [{ tool: "read_file", input: { path: "big.txt", to: 2501 } }],
    (sent) => (seen.push(sizes(sent)), [{ tool: "send_message", input: { to: "user", text: "Read it." } }]),
    (sent) => (seen.push(sizes(sent)), [{ tool: "send_message", input: { to: "user", text: "You're welcome." } }]),
  ];
  await api("POST", "/api/chat", { to: "Solo", text: "read big.txt" });
  await settle();
  await api("POST", "/api/chat", { to: "Solo", text: "thanks" });
  await settle();
  assert.ok(seen[0][0] > 30000, `same turn ${seen[0][0]}`);
  assert.ok(Math.max(...seen[1]) < 2000, `next turn ${seen[1]}`);
});

test("long command output keeps its start and its end", async () => {
  const { ends } = await import("../src/output.js");
  const text = Array.from({ length: 20000 }, (_, i) => `line ${i}`).join("\n") + "\nError: the build failed";
  const out = ends(text);
  assert.ok(out.length < 16200);
  assert.ok(out.startsWith("line 0\nline 1\n"));
  assert.ok(out.endsWith("Error: the build failed"));
  assert.match(out, /\[mun cut \d+ characters from the middle of this output\]/);
  assert.equal(ends("short"), "short");
});

test("a cut old result says so first and keeps its start and end", async () => {
  const { shorten } = await import("../src/agent.js");
  const text = Array.from({ length: 600 }, (_, i) => `row ${i}`).join("\n") + "\nError: step 588 failed";
  const h = [{ role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: text }] }];
  shorten(h, 1);
  const out = h[0].content[0].content;
  assert.ok(out.length < 1800, `${out.length}`);
  assert.match(out, /^\[mun cut this old result from \d+ characters/);
  assert.ok(out.includes("row 0\nrow 1\n"));
  assert.ok(out.endsWith("Error: step 588 failed"));
  assert.ok(!out.includes("row 300\n"));
});

test("a note saved mid job and a new message leave the start of the chat as it was", async () => {
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "same", secret: "sk-ant-example-key" });
  const project = (await api("POST", "/api/projects", { name: "alone" })).id;
  const a = await api("POST", "/api/agents", { keyId: key.id, name: "Nota", model: "claude-sonnet-5-5", full: true, project });
  fs.writeFileSync(path.join(a.folder, "mid.txt"), "row of text\n".repeat(500));
  mock.queue.by.Nota = [
    [{ tool: "read_file", input: { path: "mid.txt" } }],
    [{ tool: "remember", input: { note: "The user likes tabs" } }],
    [{ tool: "write_file", input: { path: "b.txt", content: "text to keep\n".repeat(900) } }],
    [{ tool: "send_message", input: { to: "user", text: "Saved." } }],
    [{ tool: "send_message", input: { to: "user", text: "Sure." } }],
  ];
  const before = steps().length;
  await api("POST", "/api/chat", { to: "Nota", text: "read mid.txt and note that I like tabs" });
  await settle();
  await api("POST", "/api/chat", { to: "Nota", text: "thanks" });
  await settle();
  const sent = steps().slice(before).map((s) => s.body);
  assert.equal(sent.length, 5);
  for (const b of sent) {
    assert.deepEqual(b.system, sent[0].system);
    assert.deepEqual(b.tools, sent[0].tools);
  }
  for (let i = 1; i < 4; i++) assert.deepEqual(sent[i].messages.slice(0, sent[i - 1].messages.length), sent[i - 1].messages);
  assert.ok(!sent[0].tools.some((t) => ["list_tasks", "update_task", "show_plan"].includes(t.name)));
  assert.ok(sent[0].tools.some((t) => t.name === "add_task"));
});

test("a new message cuts old results only when that costs less than keeping them", async () => {
  const { pays } = await import("../src/agent.js");
  const turn = (id, text) => [{ role: "assistant", content: [{ type: "tool_use", id, name: "read_file", input: { path: id } }] }, { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: text }] }];
  const chat = (n) => [{ role: "user", content: "hi" }, ...turn("big", "x".repeat(30000)), ...Array.from({ length: n }, (_, i) => turn(`s${i}`, "y".repeat(3000))).flat()];
  const key = { provider: "anthropic" };
  assert.equal(pays(chat(0), key, "claude-sonnet-5-6"), true);
  assert.equal(pays(chat(10), key, "claude-sonnet-5-6"), false);
  assert.equal(pays([{ role: "user", content: "hi" }], key, "claude-sonnet-5-6"), false);
  assert.equal(pays(chat(0), { provider: "chatgpt" }, "gpt-6.2-sol"), true);
});
