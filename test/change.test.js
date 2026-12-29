import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-change-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const { start } = await import("../src/server.js");
const broker = await import("../src/broker.js");
const share = await import("../src/share.js");
const store = await import("../src/store.js");
const rules = await import("../src/rules.js");
const { bus } = await import("../src/bus.js");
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
  fs.rmSync(home, { recursive: true, force: true });
});

const saved = "not-a-real-key";
await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: saved });
const key = await api("POST", "/api/keys", { label: "local", provider: "ollama", url: mock.url });
const ada = await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "qwen3:8b" });
const state = () => api("GET", "/api/state");
const bye = [{ tool: "send_message", input: { to: "user", text: "ok" } }];
const file = (p) => path.join(ada.folder, p);
const run = (command) => ({ tool: "run_command", input: { command, reason: "try" } });
const waits = () => until(async () => (await state()).requests[0]);
const idle = () => until(async () => !mock.queue.ollama.length && (await state()).agents[0].status === "idle");
const last = async () => (await api("GET", `/api/agents/${ada.id}`)).events.filter((e) => e.type === "tool").at(-1);

async function go(...calls) {
  mock.queue.ollama.push(...calls.map((c) => [c]), bye);
  await api("POST", "/api/chat", { to: "Ada", text: "go" });
}

test("the changed command runs, and the agent, the log and a shared run say so", async () => {
  await go(run("echo one > one.txt"));
  const sent = [];
  const hear = (p) => p.op === "answered" && sent.push(p);
  bus.on("out", hear);
  const req = await waits();
  await api("POST", `/api/requests/${req.id}`, { choice: "once", command: `echo two > two.txt` });
  await idle();
  bus.off("out", hear);
  assert.ok(!fs.existsSync(file("one.txt")));
  assert.equal(fs.readFileSync(file("two.txt"), "utf8").trim(), "two");
  assert.equal(sent[0].command, "echo two > two.txt");
  const step = await last();
  assert.deepEqual([step.label, step.was, step.status], ["echo two > two.txt", "echo one > one.txt", "done"]);
  assert.match(step.output, /^\[host\]\n\[The user changed your command, so this ran instead: echo two > two\.txt\]\nexit code 0/);
  const { log } = await api("GET", `/api/agents/${ada.id}/log`);
  const ask = log.findLast((e) => e.kind === "ask");
  assert.deepEqual([ask.target, ask.was, ask.answer], ["echo two > two.txt", "echo one > one.txt", "allowed once"]);
  const { runs } = await api("GET", `/api/agents/${ada.id}/runs`);
  const { html } = share.page(ada, runs.at(-1).events);
  assert.ok(html.includes("You changed it from: echo one &gt; one.txt"));
});

test("Allow Always keeps the changed command and not the first one", async () => {
  await go(run("echo a > a.txt"), run("echo b > b.txt"), run("echo a > a.txt"));
  await api("POST", `/api/requests/${(await waits()).id}`, { choice: "always", command: "echo b > b.txt" });
  const again = await waits();
  assert.equal(again.target, "echo a > a.txt");
  assert.ok(fs.existsSync(file("b.txt")) && !fs.existsSync(file("a.txt")));
  await api("POST", `/api/requests/${again.id}`, { choice: "deny", command: "echo c > c.txt" });
  await idle();
  assert.deepEqual(store.rulesFor(ada.id).map((r) => r.target), ["echo b > b.txt"]);
  assert.ok(!fs.existsSync(file("a.txt")) && !fs.existsSync(file("c.txt")));
  assert.equal((await last()).label, "echo a > a.txt");
});

test("the next ask doesn't get the last one's change", async () => {
  await go(run("echo d > d.txt"), run("echo e > e.txt"));
  await api("POST", `/api/requests/${(await waits()).id}`, { choice: "once", command: "echo D > D2.txt" });
  const next = await until(async () => (await state()).requests.find((r) => r.target === "echo e > e.txt"));
  await api("POST", `/api/requests/${next.id}`, { choice: "once" });
  await idle();
  assert.ok(fs.existsSync(file("D2.txt")) && fs.existsSync(file("e.txt")) && !fs.existsSync(file("d.txt")));
  assert.doesNotMatch((await last()).output, /changed your command/);
});

test("a change that's empty, hidden, against a rule or not for a command is turned down and the ask stays", async () => {
  rules.add({ how: "never", text: "Push", agentId: ada.id, kind: "command", target: "git push" });
  const got = [];
  const wait = (r) => broker.ask(store.getAgentData(ada.id), r).then((x) => got.push(x));
  wait({ kind: "command", target: `echo ${saved}` });
  const { id } = broker.list()[0];
  for (const [command, error] of [["  ", /Write a command first/], ["echo a\u202eb", /hidden characters/], ["echo a\u0000", /hidden characters/], ["git push -f", /Your rule stops this: Push/], ["echo [key hidden] > x", /change it in the app/]]) {
    assert.match((await api("POST", `/api/requests/${id}`, { choice: "once", command })).error, error);
    assert.equal(broker.list().length, 1);
  }
  await api("POST", `/api/requests/${id}`, { choice: "once", command: `echo ${saved}` });
  assert.deepEqual(got.at(-1), { choice: "once", why: "", saw: true });
  for (const r of [{ kind: "command", target: "npm test", test: true }, { kind: "path", target: "/x", act: "read" }, { kind: "web", target: "example.com" }, { kind: "rule", target: "ls", rule: "Ask" }, { kind: "plan", target: "1", detail: "1" }]) {
    wait(r);
    const now = broker.list()[0].id;
    assert.match((await api("POST", `/api/requests/${now}`, { choice: "once", command: "rm x" })).error, /Only a command can be changed/);
    await api("POST", `/api/requests/${now}`, { choice: "deny" });
  }
  assert.equal(broker.list().length, 0);
});
