import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const user = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-asks-")));
process.env.HOME = process.env.USERPROFILE = user;
process.env.MUN_HOME = path.join(user, ".mun");
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const secret = "sk-ant-test-asks-112233445566";
const mock = await mockServer();
const { start } = await import("../src/server.js");
const { join } = await import("../src/asks.js");
const share = await import("../src/share.js");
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
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

test.after(() => {
  server.close();
  mock.server.close();
});

const stuff = path.join(user, "Tax Papers");
fs.mkdirSync(stuff);
fs.writeFileSync(path.join(stuff, "my rent.txt"), "1200");
fs.writeFileSync(path.join(stuff, "list.txt"), "milk");

await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret });
const key = await api("POST", "/api/keys", { label: "local", provider: "ollama", url: mock.url });
const ada = await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "qwen3:8b" });
const dir = path.join(process.env.MUN_HOME, "agents", ada.id);
const bye = [{ tool: "send_message", input: { to: "user", text: "ok" } }];
const runs = async () => (await api("GET", `/api/agents/${ada.id}/runs`)).runs;
const kinds = (run) => run.events.map((e) => (e.type === "ask" ? `${e.kind}:${e.answer}` : e.name || e.type));

async function go(calls, answers, end = [bye]) {
  mock.queue.ollama.push(...calls.map((c) => [c]), ...end);
  await api("POST", "/api/chat", { to: "Ada", text: "go" });
  for (const body of answers) {
    const req = await until(async () => (await api("GET", "/api/state")).requests[0]);
    await api("POST", `/api/requests/${req.id}`, body);
  }
  await until(async () => !mock.queue.ollama.length && (await api("GET", "/api/state")).agents[0].status === "idle");
}

test("each ask comes right before the step it was for", async () => {
  const rent = path.join(stuff, "my rent.txt");
  await go(
    [
      { tool: "read_file", input: { path: rent, reason: `Add up ${rent} with ${secret}` } },
      { tool: "read_file", input: { path: path.join(stuff, "list.txt"), reason: "Read the list" } },
      { tool: "read_file", input: { path: path.join(stuff, "list.txt"), reason: "Read it again" } },
      { tool: "run_command", input: { command: `rm -rf "${stuff}"`, reason: "Clean up <b>now</b>" } },
    ],
    [{ choice: "once" }, { choice: "always" }, { choice: "deny", why: `keep ~/Tax\\ Papers and ${rent}, <img src=x> ${secret}` }],
  );
  const run = (await runs()).at(-1);
  assert.deepEqual(kinds(run).filter((k) => k !== "thinking"), ["msg", "path:allowed once", "read_file", "path:allowed always", "read_file", "read_file", "command:denied", "run_command", "msg"]);
  const [once] = run.events.filter((e) => e.type === "ask");
  assert.equal(once.target, rent);
  assert.equal(once.detail, "read this file");
  assert.ok(run.events.every((e, i, all) => !i || all[i - 1].at <= e.at));
});

test("a shared run shows the asks and hides what's private in them", async () => {
  const run = (await runs()).length - 1;
  const { html, hidden } = await api("POST", `/api/agents/${ada.id}/share`, { run });
  assert.equal(html.match(/class="ev-ask/g).length, 3);
  assert.ok(html.indexOf("wants to read this file outside its folder") < html.indexOf(`class="ev-tool`));
  for (const s of ["Allowed once", "Allowed always", "Denied", "wants to run a command", "rm -rf &quot;[path hidden]&quot;", "Reason: Add up [path hidden] with [key hidden]", "Reason: Clean up &lt;b&gt;now&lt;/b&gt;", "Denied because: keep [path hidden] and [path hidden], ", "&lt;img src=x&gt;"]) assert.ok(html.includes(s), s);
  const reel = await api("POST", `/api/agents/${ada.id}/reel`, { run });
  const asks = reel.items.filter((i) => i.k === "ask");
  assert.deepEqual(asks.map((a) => [a.answer, a.no]), [["Allowed once", false], ["Allowed always", false], ["Denied", true]]);
  assert.equal(asks[0].what, "[path hidden]");
  for (const s of ["<b>now", "<img src=x"]) assert.ok(!html.includes(s), s);
  for (const s of [secret, user, "Papers", "my rent", "rent.txt"]) assert.ok(!html.includes(s) && !JSON.stringify(reel).includes(s), s);
});

test("your reason for a deny goes when tool output is left out", async () => {
  const run = (await runs()).length - 1;
  const { html } = await api("POST", `/api/agents/${ada.id}/share`, { run, output: false });
  assert.ok(html.includes("Denied</span>"));
  assert.ok(!html.includes("Denied because"));
  const reel = await api("POST", `/api/agents/${ada.id}/reel`, { run, output: false });
  assert.ok(!JSON.stringify(reel).includes("Denied because"));
});

test("a plan and a tool call written as text show their asks", async () => {
  await api("PATCH", `/api/agents/${ada.id}`, { plan: true });
  await go([{ tool: "show_plan", input: { plan: `1. Read "${stuff}"\n2. Write a.txt` } }, { tool: "show_plan", input: { plan: "1. Write b.txt" } }], [{ choice: "deny", why: "write b.txt" }, { choice: "once" }]);
  await api("PATCH", `/api/agents/${ada.id}`, { plan: false });
  let run = (await runs()).at(-1);
  assert.deepEqual(kinds(run).filter((k) => k !== "thinking"), ["msg", "plan:not yet", "show_plan", "plan:go ahead", "show_plan", "msg"]);
  const { html } = share.page(ada, run.events);
  for (const s of ["has a plan for you to check", "Not yet", "Go ahead", "Change: write b.txt", "Write <code>b.txt</code>"]) assert.ok(html.includes(s), s);
  assert.ok(!html.includes("Papers"));

  await go([{ text: 'I would send {"name": "send_message", "arguments": {"to": "user", "text": "private hello"}}' }], [{ choice: "once" }], []);
  run = (await runs()).at(-1);
  const at = run.events.findIndex((e) => e.type === "ask");
  assert.equal(run.events[at].answer, "allowed once");
  assert.equal(run.events[at + 1].type, "msg");
  assert.ok(!JSON.stringify(run.events[at]).includes("private hello"));
});

test("an ask you never answered says stopped", async () => {
  mock.queue.ollama.push([{ tool: "run_command", input: { command: "ls > x", reason: "look" } }]);
  await api("POST", "/api/chat", { to: "Ada", text: "go" });
  await until(async () => (await api("GET", "/api/state")).requests[0]);
  await api("POST", `/api/agents/${ada.id}/stop`);
  await until(async () => (await api("GET", "/api/state")).agents[0].status === "idle");
  assert.deepEqual(kinds((await runs()).at(-1)).slice(1, 3), ["command:stopped", "run_command"]);
});

test("runs from before still open, with only the asks they saved", async () => {
  const file = path.join(dir, "log.jsonl");
  const log = fs.readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const events = (await runs())[0].events.filter((e) => e.type !== "ask");
  const old = log.filter((e) => e.what !== "plan").map(({ n, detail, ...e }) => e);
  const now = join(events, old);
  assert.deepEqual(now.filter((e) => e.type === "ask").map((e) => e.answer), ["allowed once", "denied"]);
  assert.equal(now[now.findIndex((e) => e.answer === "denied") + 1].name, "run_command");
  assert.ok(share.page(ada, now).html.includes("wants to read this file outside its folder"));
  assert.deepEqual(join(events, old.filter((e) => e.kind !== "ask")), events);
  assert.ok(!share.page(ada, events).html.includes(`class="ev-ask`));
});

test("asks from before a clear stay out of the next run", async () => {
  await api("POST", `/api/agents/${ada.id}/clear`);
  await go([], []);
  const all = await runs();
  assert.equal(all.length, 1);
  assert.ok(!all[0].events.some((e) => e.type === "ask"));
});
