import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-daily-")));
const mock = await mockServer();
Object.assign(process.env, { MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: mock.url, MUN_CHATGPT_AUTH: mock.url, MUN_CHATGPT_URL: `${mock.url}/cg` });
const { start } = await import("../src/server.js");
const { bus } = await import("../src/bus.js");
const server = await start({ port: 0 });
const events = [];
bus.on("out", (p) => events.push(p));

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}
async function until(check) {
  for (let i = 0; i < 400; i++) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
}
const state = () => api("GET", "/api/state");
const saved = (file) => JSON.parse(fs.readFileSync(path.join(home, file), "utf8"));
const no = (method, url, data, why) => assert.rejects(api(method, url, data), why);
const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-123456" });
const make = (name, more) => api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", ...more });
const ada = await make("Ada");
const bo = await make("Bo");
const idle = (name) => until(async () => !mock.queue.by[name]?.length && (await state()).agents.find((a) => a.name === name).status === "idle");
async function go(name, ...steps) {
  mock.queue.by[name] = steps;
  await api("POST", "/api/chat", { to: name, text: "go" });
  await idle(name);
  return (await api("GET", `/api/agents/${(await state()).agents.find((a) => a.name === name).id}`)).events.filter((e) => e.type === "tool");
}
const use = (tool, input) => [{ tool, input }];
const done = [{ text: "ok" }];

test.after(() => {
  server.close();
  mock.server.close();
});

test("a task goes to whoever you give it to, and only once", async () => {
  mock.queue.by.Bo = [done];
  const t = await api("POST", "/api/tasks", { title: " Fix the menu ", notes: "It's stuck open", to: "bo" });
  assert.deepEqual([t.title, t.to, t.status, t.by], ["Fix the menu", "Bo", "todo", "user"]);
  await api("PATCH", `/api/tasks/${t.id}`, { status: "doing" });
  await api("PATCH", `/api/tasks/${t.id}`, { to: "Bo", title: "  " });
  await api("PATCH", `/api/tasks/${t.id}`, { status: "someday" });
  await idle("Bo");
  const now = (await state()).tasks.find((x) => x.id === t.id);
  assert.deepEqual([now.title, now.to, now.status], ["Fix the menu", "Bo", "doing"]);
  const told = (await state()).chat.filter((m) => m.task === t.id);
  assert.deepEqual(told.map((m) => [m.to, m.text]), [["Bo", `New task #${t.id}: Fix the menu\nIt's stuck open`]]);
  await no("POST", "/api/tasks", { title: " " }, /Give the task a title/);
  await no("POST", "/api/tasks", { title: "x", to: "Zed" }, /No one is called 'Zed'/);
  await no("PATCH", `/api/tasks/${t.id}`, { to: "Zed" }, /No one is called 'Zed'/);
  await no("PATCH", "/api/tasks/999", { status: "done" }, /There is no task #999/);
  assert.equal((await state()).tasks.find((x) => x.id === t.id).to, "Bo");
});

test("a task you hand on tells its new agent, and an agent only moves it along", async () => {
  const t = await api("POST", "/api/tasks", { title: "Old name" });
  mock.queue.by.Bo = [done];
  await api("PATCH", `/api/tasks/${t.id}`, { title: "New name", to: "Bo" });
  await idle("Bo");
  assert.ok((await state()).chat.some((m) => m.to === "Bo" && m.text === `Task #${t.id} is yours now: New name`));
  const tools = await go("Ada", use("update_task", { id: `#${t.id}`, status: "doing", title: "Mine", to: "Ada" }), use("list_tasks", {}), done);
  assert.match(tools.at(-1).output, new RegExp(`#${t.id} \\[doing\\] New name \\(for Bo, from user\\)`));
  await api("PATCH", `/api/tasks/${t.id}`, { to: "user" });
  assert.equal((await state()).tasks.find((x) => x.id === t.id).to, "");
  await api("DELETE", `/api/tasks/${t.id}`);
  assert.ok(!(await state()).tasks.some((x) => x.id === t.id));
});

test("two notes dropped in one go are the two it named, and a note isn't saved twice", async () => {
  const cy = await make("Cy");
  for (const note of ["likes tabs", "lives in Oslo", "uses Vim", "has a cat"]) await api("POST", `/api/agents/${cy.id}/memory`, { note });
  await go("Cy", [{ tool: "forget", input: { n: 1 } }, { tool: "forget", input: { n: 3 } }], use("remember", { note: "has a cat" }), use("remember", { note: "has a dog" }), use("forget", { n: 1 }), done);
  assert.deepEqual((await api("GET", `/api/agents/${cy.id}`)).notes, ["lives in Oslo", "has a cat", "has a dog"]);
  await go("Cy", use("forget", { n: 5 }), done);
  assert.deepEqual((await api("GET", `/api/agents/${cy.id}`)).notes, ["lives in Oslo", "has a cat"]);
  await api("DELETE", `/api/agents/${cy.id}`);
});

test("a note an agent forgets is the one it named", async () => {
  for (const note of ["likes tabs", "lives in Oslo", "uses Vim"]) await api("POST", `/api/agents/${ada.id}/memory`, { note });
  const [one, two] = (await go("Ada", use("forget", { n: 2 }), use("forget", { n: 9 }), done)).slice(-2);
  assert.deepEqual([one.status, one.label, two.status], ["done", "lives in Oslo", "failed"]);
  assert.match(two.output, /There is no note 9\. You have 2\./);
  assert.deepEqual((await api("GET", `/api/agents/${ada.id}`)).notes, ["likes tabs", "uses Vim"]);
  await no("DELETE", `/api/agents/${ada.id}/memory/0`, null, /There is no note 0/);
  assert.deepEqual((await api("DELETE", `/api/agents/${ada.id}/memory/1`)).notes, ["uses Vim"]);
  await no("POST", `/api/agents/${ada.id}/memory`, { note: " " }, /Write the note first/);
});

test("each setting saves on its own and keeps the others", async () => {
  await api("PATCH", "/api/settings", { alerts: false });
  await api("PATCH", "/api/settings", { theme: "oled" });
  await api("PATCH", "/api/settings", { cap: 24 });
  await api("PATCH", "/api/settings", { router: { keyId: key.id, model: " claude-test " } });
  await api("PATCH", "/api/settings", { boxNet: false });
  const s = saved("settings.json");
  assert.deepEqual([s.alerts, s.theme, s.cap, s.router, s.boxNet], [false, "oled", 24, { keyId: key.id, model: "claude-test" }, false]);
  for (const cap of [0, 0.5, 2000, "lots", null]) await no("PATCH", "/api/settings", { cap }, /Give the cap in GB/);
  await no("PATCH", "/api/settings", { router: { keyId: "gone", model: "x" } }, /Pick one of your keys/);
  await no("PATCH", "/api/settings", { router: { keyId: key.id, model: " " } }, /Pick a model for the router/);
  await api("PATCH", "/api/settings", { alerts: true });
  await api("PATCH", "/api/settings", { router: { keyId: "" } });
  assert.deepEqual([saved("settings.json").alerts, saved("settings.json").router, saved("settings.json").cap], [true, null, 24]);
});

test("a key in use can't be removed, and an agent can't lose its name, key or model", async () => {
  await no("DELETE", `/api/keys/${key.id}`, null, /Remove or move this key's agents first/);
  for (const id of ["local", "codex", "claudecode"]) await no("DELETE", `/api/keys/${id}`, null, /built in/);
  await no("POST", "/api/keys", { provider: "openai", secret: "short" }, /Paste the full API key/);
  await no("POST", "/api/keys", { provider: "nope", secret: "sk-1234567890" }, /Pick a provider/);
  const spare = await api("POST", "/api/keys", { provider: "openai", secret: "sk-test-1234567890" });
  assert.equal(saved("keys.json").length, 2);
  await api("DELETE", `/api/keys/${spare.id}`);
  assert.deepEqual(saved("keys.json").map((k) => k.id), [key.id]);
  await no("POST", "/api/agents", { keyId: key.id, name: " ", model: "x" }, /Give the agent a name/);
  await no("POST", "/api/agents", { keyId: key.id, name: "ada", model: "x" }, /The name 'ada' is taken/);
  await no("POST", "/api/agents", { keyId: "gone", name: "Cy", model: "x" }, /Pick an API key/);
  await no("POST", "/api/agents", { keyId: key.id, name: "Cy" }, /Pick a model/);
  const same = await api("PATCH", `/api/agents/${ada.id}`, { keyId: "gone", model: "", think: "a lot", cap: "-3", folder: " " });
  assert.deepEqual([same.keyId, same.model, same.think, same.cap, same.folder], [key.id, "claude-test", ada.think, 0, ada.folder]);
});

test("only one agent leads, and one that moves takes nothing with it from the other project", async () => {
  await api("PATCH", `/api/agents/${bo.id}`, { lead: true });
  assert.deepEqual((await state()).agents.filter((a) => a.lead).map((a) => a.name), ["Bo"]);
  const p = await api("POST", "/api/projects", { name: "Side" });
  const cy = await make("Cy", { project: p.id });
  await no("PATCH", `/api/agents/${cy.id}`, { project: "gone" }, /That project is gone/);
  const twin = await make("Bo", { project: p.id });
  await no("PATCH", `/api/agents/${twin.id}`, { project: "main" }, /already has an agent called 'Bo'/);
  await api("PATCH", `/api/agents/${cy.id}`, { project: "main" });
  assert.deepEqual((await state()).agents.filter((a) => (a.project || "main") === "main" && a.lead).map((a) => a.name), ["Bo"]);
  await api("DELETE", `/api/projects/${p.id}`);
  assert.deepEqual((await state()).agents.map((a) => a.name).sort(), ["Ada", "Bo", "Cy"]);
  await api("PATCH", "/api/projects/main", { current: true });
});

test("a file you add is checked before it's kept", async () => {
  const add = (name, type, n) => api("POST", "/api/uploads", { name, type, data: Buffer.alloc(n, 1).toString("base64") });
  await assert.rejects(add("a.txt", "text/plain", 0), /a\.txt is empty/);
  await assert.rejects(add("a.zip", "application/zip", 20.1e6), /a\.zip is 20\.1 MB\. Files can be up to 20 MB/);
  const f = await add("../../evil.txt", "text/plain", 5);
  assert.equal(f.name, "evil.txt");
  assert.deepEqual(fs.readdirSync(path.join(home, "uploads")).sort(), [f.id, `${f.id}.json`].sort());
});

async function link() {
  const q = new URL((await api("POST", "/api/chatgpt", {})).url).searchParams;
  mock.queue.siwc = { nonce: q.get("nonce"), scope: q.get("scope") };
  const back = (more) => fetch(`${q.get("redirect_uri")}?${new URLSearchParams({ code: "abc", state: q.get("state"), client_id: "oaiapp_test", ...more })}`);
  return { q, back };
}
const keys = () => saved("keys.json").filter((k) => k.provider === "chatgpt");

test("a ChatGPT sign-in that isn't the one you started is never kept", async () => {
  const one = await link();
  const wrong = await one.back({ state: "guess" });
  assert.equal(wrong.status, 400);
  assert.match(await wrong.text(), /This sign-in link is old/);
  events.length = 0;
  mock.queue.siwc.nonce = "someone else's";
  assert.equal((await one.back()).status, 400);
  assert.match(events.find((e) => e.op === "signin").error, /didn't check out/);
  const two = await link();
  events.length = 0;
  assert.equal((await two.back({ error: "access_denied", error_description: "You said no." })).status, 400);
  assert.equal(events.find((e) => e.op === "signin").error, "You said no.");
  assert.deepEqual([keys(), saved("chatgpt.json").creds], [[], {}]);
  assert.equal((await two.back()).status, 400);
});

test("removing a ChatGPT key ends the sign-in at OpenAI too", async () => {
  assert.equal((await (await link()).back()).status, 200);
  const [k] = keys();
  await api("DELETE", `/api/keys/${k.id}`);
  assert.deepEqual([keys(), saved("chatgpt.json").creds], [[], {}]);
  assert.deepEqual(mock.seen.find((s) => s.url.endsWith("/revoke")).body, { token: "rt-0", token_type_hint: "refresh_token", client_id: "oaiapp_test" });
});
