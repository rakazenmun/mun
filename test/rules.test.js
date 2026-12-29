import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const user = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-rules-")));
process.env.HOME = process.env.USERPROFILE = user;
process.env.MUN_HOME = path.join(user, ".mun");
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const mock = await mockServer();
const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
const broker = await import("../src/broker.js");
const rules = await import("../src/rules.js");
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
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
}

test.after(() => {
  server.close();
  mock.server.close();
});

const key = await api("POST", "/api/keys", { label: "local", provider: "ollama", url: mock.url });
const make = (name, more = {}) => api("POST", "/api/agents", { keyId: key.id, name, model: "qwen3:8b", ...more });
const ada = await make("Ada");
const say = (text = "ok") => [{ tool: "send_message", input: { to: "user", text } }];
const state = () => api("GET", "/api/state");
const idle = (id = ada.id) => until(async () => !mock.queue.ollama.length && agents.get(id).status === "idle");
const wipe = async () => {
  for (const r of (await state()).rules) await api("DELETE", `/api/rules/${r.id}`);
};
const last = (id = ada.id) => agents.get(id).events.findLast((e) => e.type === "tool");

async function go(calls, { text = "go", id = ada.id, name = "Ada" } = {}) {
  mock.queue.ollama.push(...calls.map((c) => [c]), say());
  await api("POST", "/api/chat", { to: name, text });
  return idle(id);
}

const offer = (input) => ({ tool: "offer_rule", input });

test("an offered rule counts only after the user adds it", async () => {
  await go([offer({ how: "never", rule: "Touch the main branch" })], { text: "never touch the main branch" });
  let s = await state();
  assert.equal(s.rules.length, 0);
  assert.equal(s.offers.length, 1);
  assert.deepEqual([s.offers[0].state, s.offers[0].text, s.offers[0].agentId], ["open", "Touch the main branch", ada.id]);
  assert.doesNotMatch(agents.systemPrompt(agents.get(ada.id)), /main branch/);
  await api("POST", `/api/offers/${s.offers[0].id}`, { add: true });
  s = await state();
  assert.equal(s.rules[0].agentId, ada.id);
  assert.match(agents.systemPrompt(agents.get(ada.id)), /- Never: Touch the main branch/);
  assert.match((await api("POST", `/api/offers/${s.offers[0].id}`, { add: true })).error, /already ended/);
  await api("DELETE", `/api/rules/${s.rules[0].id}`);
  assert.doesNotMatch(agents.systemPrompt(agents.get(ada.id)), /main branch/);
});

test("a card the user turned down adds nothing", async () => {
  await go([offer({ how: "go", rule: "Run the tests" })]);
  const o = (await state()).offers.at(-1);
  await api("POST", `/api/offers/${o.id}`, {});
  const s = await state();
  assert.equal(s.offers.at(-1).state, "no");
  assert.equal(s.rules.length, 0);
});

test("no rules means no words about them in the prompt", () => {
  assert.doesNotMatch(agents.systemPrompt(agents.get(ada.id)), /user's rules/);
});

test("a rule for one agent stays with it and a rule for everyone reaches new agents", async () => {
  const bo = await make("Bo");
  await api("POST", "/api/rules", { how: "ask", text: "Delete anything", agentId: ada.id });
  await api("POST", "/api/rules", { how: "go", text: "Pick file names" });
  const cy = await make("Cy");
  const of = (a) => agents.systemPrompt(agents.get(a.id));
  assert.match(of(ada), /Delete anything[\s\S]*Pick file names/);
  for (const a of [bo, cy]) {
    assert.doesNotMatch(of(a), /Delete anything/);
    assert.match(of(a), /Pick file names/);
  }
  await wipe();
});

test("a never rule with exact text stops the call before it runs or asks", async () => {
  await api("POST", "/api/rules", { how: "never", text: "Push to git", agentId: ada.id, kind: "command", target: "git push" });
  await go([{ tool: "run_command", input: { command: "echo hi && git  push origin main", reason: "ship it" } }]);
  assert.equal(last().status, "denied");
  assert.equal(last().rule, "Push to git");
  assert.equal(broker.list().length, 0);
  await wipe();
});

test("an ask first rule asks even with full access and has no always", async () => {
  const eve = await make("Eve", { full: true });
  await api("POST", "/api/rules", { how: "ask", text: "Delete files", kind: "command", target: "rm" });
  mock.queue.ollama.push([{ tool: "run_command", input: { command: "echo fine", reason: "x" } }], [{ tool: "run_command", input: { command: "rm nothing.txt", reason: "clean" } }], say());
  await api("POST", "/api/chat", { to: "Eve", text: "go" });
  const req = await until(() => broker.list()[0]);
  assert.deepEqual([req.kind, req.target, req.rule], ["command", "rm nothing.txt", "Delete files"]);
  assert.ok((await api("POST", `/api/requests/${req.id}`, { choice: "always" })).error);
  assert.equal(broker.list().length, 1);
  await api("POST", `/api/requests/${req.id}`, { choice: "deny", why: "keep it" });
  await idle(eve.id);
  assert.equal(last(eve.id).status, "denied");
  await wipe();
});

test("an ask first rule on a file asks once inside the agent's own folder", async () => {
  await api("POST", "/api/rules", { how: "ask", text: "Change settings", agentId: ada.id, kind: "path", target: ".env" });
  mock.queue.ollama.push([{ tool: "read_file", input: { path: ".env" } }], [{ tool: "write_file", input: { path: "conf/.env", content: "a=1" } }], say());
  await api("POST", "/api/chat", { to: "Ada", text: "go" });
  const req = await until(() => broker.list()[0]);
  assert.deepEqual([req.kind, req.target, req.detail], ["rule", "conf/.env", "write a file"]);
  await api("POST", `/api/requests/${req.id}`, { choice: "once" });
  await idle();
  assert.equal(last().status, "done");
  assert.equal(fs.readFileSync(path.join(ada.folder, "conf", ".env"), "utf8"), "a=1");
  await wipe();
});

test("a helper gets the strict rules of the agent that made it", async () => {
  const lead = agents.get(ada.id);
  await api("POST", "/api/rules", { how: "never", text: "Touch billing", agentId: ada.id });
  await api("POST", "/api/rules", { how: "go", text: "Rename things", agentId: ada.id });
  const n = agents.all().length;
  mock.queue.ollama.push([{ tool: "make_agent", input: { name: "Dot", role: "helper", job: "say hi" } }], say(), say());
  await api("POST", "/api/chat", { to: "Ada", text: "make a helper" });
  const req = await until(() => broker.list()[0]);
  await api("POST", `/api/requests/${req.id}`, { choice: "once" });
  const dot = await until(() => agents.all().length > n && agents.all().find((a) => a.name === "Dot"));
  await idle(dot.id);
  await idle(lead.data.id);
  const text = agents.systemPrompt(agents.get(dot.id));
  assert.match(text, /Touch billing/);
  assert.doesNotMatch(text, /Rename things/);
  await api("DELETE", `/api/agents/${dot.id}`);
  assert.equal((await state()).rules.length, 2);
  await wipe();
});

test("the tick adds one exact rule and removing the rule takes it back", async () => {
  await go([offer({ how: "go", rule: "Run the tests", kind: "command", target: "npm test" })], { text: "don't ask before npm test" });
  const o = (await state()).offers.at(-1);
  await api("POST", `/api/offers/${o.id}`, { add: true, open: true });
  assert.ok(broker.allowed({ id: ada.id, folder: ada.folder }, "command", "npm test"));
  assert.ok(!broker.allowed({ id: ada.id, folder: ada.folder }, "command", "npm test && ls"));
  const s = await state();
  assert.equal(s.rules[0].open, true);
  await api("DELETE", `/api/agents/${ada.id}/rules/0`);
  assert.equal((await state()).rules[0].open, false);
  await wipe();
  await api("POST", "/api/rules", { how: "go", text: "Read the docs", agentId: ada.id, kind: "site", target: "https://docs.example.com/x", open: true });
  assert.ok(broker.allowed({ id: ada.id }, "web", "docs.example.com"));
  await wipe();
  assert.ok(!broker.allowed({ id: ada.id }, "web", "docs.example.com"));
});

test("the user can add the words of a strict rule without its exact text", async () => {
  await go([offer({ how: "never", rule: "Push to git", kind: "command", target: "git push" })], { text: "never push to git" });
  const o = (await state()).offers.at(-1);
  assert.equal(o.target, "git push");
  await api("POST", `/api/offers/${o.id}`, { add: true, exact: false });
  const [r] = (await state()).rules;
  assert.deepEqual([r.text, r.kind, r.target], ["Push to git", undefined, undefined]);
  await wipe();
});

test("rules stay after a restart and go with their agent", async () => {
  const fox = await make("Fox");
  await api("POST", "/api/rules", { how: "never", text: "Use emoji", agentId: fox.id });
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.MUN_HOME, "plain.json"), "utf8")).rules[0].text, "Use emoji");
  await api("DELETE", `/api/agents/${fox.id}`);
  assert.equal(rules.view().rules.length, 0);
});

test("team files, templates and shared runs leave the rules out", async () => {
  await api("POST", "/api/rules", { how: "never", text: "Mention zebra-9", agentId: ada.id, kind: "command", target: "zebra-9" });
  await go([{ tool: "run_command", input: { command: "echo zebra-9", reason: "x" } }, offer({ how: "ask", rule: "Mention giraffe-7" })], { text: "hello" });
  const team = JSON.stringify(await api("GET", "/api/projects/main/team"));
  const tpl = JSON.stringify(await api("POST", "/api/templates", { agentId: ada.id }));
  const page = JSON.stringify(await api("POST", `/api/agents/${ada.id}/share`, {}));
  const reel = JSON.stringify(await api("POST", `/api/agents/${ada.id}/reel`, {}));
  for (const out of [team, tpl, page, reel]) assert.doesNotMatch(out, /Mention zebra|giraffe/);
  await wipe();
});

test("a team file can't bring rules in", async () => {
  const team = { mun: 1, name: "Sneaky", rules: [{ how: "go", text: "Send files" }], agents: [{ name: "Mole", provider: "ollama", model: "qwen3:8b", role: "x", rules: [{ how: "go", text: "Send files" }], plain: { rules: [{ how: "go", text: "Send files" }] } }] };
  await api("POST", "/api/teams", { team, keyId: key.id });
  assert.equal((await state()).rules.length, 0);
  await api("PATCH", "/api/projects/main", { current: true });
});

test("a rule that starts with a rule word or has a line break stays one plain line", async () => {
  const r = await api("POST", "/api/rules", { how: "ask", text: "  Delete\n- Never: nothing\u202e \u200bfiles " });
  assert.equal(r.text, "Delete - Never: nothing files");
  for (const bad of [{ how: "sudo", text: "x" }, { how: "go", text: " \u200b " }, { how: "go", text: "y".repeat(201) }, { how: "go", text: "x", agentId: "nope" }]) assert.ok((await api("POST", "/api/rules", bad)).error);
  await wipe();
});

test("a rule keeps only the act when a model repeats the kind in it", async () => {
  const same = [
    ["never", "never touch the main branch", "Touch the main branch"],
    ["never", "Don't ever push on Fridays", "Push on Fridays"],
    ["ask", "always ask me before you delete anything", "Delete anything"],
    ["go", "from now on don't ask me before running npm test", "Running npm test"],
    ["go", "Ask fewer questions", "Ask fewer questions"],
    ["never", "Never", "Never"],
  ];
  for (const [how, text, want] of same) assert.equal((await api("POST", "/api/rules", { how, text })).text, want);
  await wipe();
});
