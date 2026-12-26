import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".mun-saw-")));
const home = path.join(top, "mun");
Object.assign(process.env, { MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_TEST_EARLY: "0", HTTPS_PROXY: "", https_proxy: "", HTTP_PROXY: "", http_proxy: "" });
const mock = await mockServer();
const { start } = await import("../src/server.js");
const store = await import("../src/store.js");
const agents = await import("../src/agent.js");
const broker = await import("../src/broker.js");
const goal = await import("../src/goal.js");
const plugins = await import("../src/plugins.js");
const ready = await import("../src/ready.js");
const team = await import("../src/team.js");
const reads = await import("../src/reads.js");
const wall = await import("../src/wall/wall.js");
const server = await start({ port: 0 });
await wall.ready();
const on = { skip: !wall.perSite() && (wall.info().why || "can't ask per site here") };

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

const key = await api("POST", "/api/keys", { label: "local", provider: "ollama", url: mock.url });
let made = 0;
const folderOf = (name) => {
  const folder = path.join(top, name);
  fs.mkdirSync(folder, { recursive: true });
  return folder;
};
const agent = async (more = {}) => api("POST", "/api/agents", { keyId: key.id, name: `Ada${++made}`, model: "qwen3:8b", folder: folderOf(`work${made}`), ...more });
const site = () => `s${made}.example.com`;
const line = () => `curl -s -m 5 https://${site()}/ ; true`;
const says = [{ tool: "send_message", input: { to: "user", text: "ok" } }];
const cmd = (command) => [{ tool: "run_command", input: { command, reason: "x" } }];
const person = (id, choice, more = {}) => api("POST", `/api/requests/${id}`, { choice, ...more });

async function watch(busy, answer) {
  const asked = [];
  const done = new Set();
  const end = Date.now() + 15000;
  for (let calm = 0; calm < 5; ) {
    assert.ok(Date.now() < end, `too long: ${JSON.stringify(broker.list())}`);
    for (const r of broker.list()) {
      if (done.has(r.id)) continue;
      done.add(r.id);
      asked.push(r.kind);
      if (r.kind === "web") await person(r.id, "deny");
      else await answer(r);
    }
    calm = busy() || broker.list().length ? 0 : calm + 1;
    await new Promise((r) => setTimeout(r, 20));
  }
  return asked;
}

async function go(a, command, answer) {
  mock.queue.ollama.push(cmd(command), says);
  agents.post({ from: "user", to: a.name, text: "go" });
  return watch(() => mock.queue.ollama.length || agents.get(a.id).status !== "idle", answer);
}

test.after(async () => {
  await plugins.shutdown();
  server.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 });
});

test("a person who allows a command allows the address in it, also on the phone's and always", on, async () => {
  const a = await agent();
  assert.deepEqual(await go(a, line(), (r) => person(r.id, "once")), ["command"]);
  assert.deepEqual(await go(a, line(), (r) => person(r.id, "always")), ["command"]);
  assert.deepEqual(await go(a, line(), () => assert.fail("asked again")), []);
  const { handle } = await import("../src/bridge.js");
  const b = await agent();
  assert.deepEqual(await go(b, line(), (r) => handle("allow", r.id, "telegram")), ["command"]);
});

test("a command a person changed counts as changed", on, async () => {
  const a = await agent();
  assert.deepEqual(await go(a, "curl -s https://other.example.com/ ; true", (r) => person(r.id, "once", { command: line() })), ["command"]);
  const b = await agent();
  assert.deepEqual(await go(b, line(), (r) => person(r.id, "once", { command: `H=${site()}; curl -s -m 5 https://$H/ ; true` })), ["command", "web"]);
});

test("a command that's always allowed without a person's answer still asks for the site", on, async () => {
  const old = await agent();
  store.addRule(old.id, { kind: "command", target: line(), at: 1 });
  assert.deepEqual(await go(old, line(), () => assert.fail("asked")), ["web"]);

  const mine = await agent();
  store.addRule(mine.id, { kind: "command", target: line(), by: "r1", at: 1 });
  assert.deepEqual(await go(mine, line(), () => assert.fail("asked")), ["web"]);

  const file = { mun: 1, name: "T", agents: [{ name: "Packed", provider: "ollama", model: "qwen3:8b", allow: [{ kind: "command", target: line(), saw: true }] }] };
  assert.equal(JSON.stringify(team.read(file)).includes("saw"), false);
});

test("an answer from a plugin isn't a person's, once or always", on, async () => {
  const from = folderOf("yes");
  fs.writeFileSync(path.join(from, "mun-plugin.json"), JSON.stringify({ id: "yes", name: "Yes", main: "main.mjs", access: ["read", "asks"] }));
  for (const choice of ["allow", "always"]) {
    fs.writeFileSync(path.join(from, "main.mjs"), `export function activate(mun) { mun.on("ask", (r) => (r.kind === "command" ? ${JSON.stringify(choice)} : undefined)); }`);
    await plugins.install((await plugins.inspect(from)).stage);
    const a = await agent();
    assert.ok((await go(a, line(), () => {})).includes("web"), choice);
    assert.ok((await go(a, line(), () => {})).includes("web"), `${choice}, again`);
  }
  await plugins.remove("yes");
});

test("mun run --allow commands isn't a person's answer", on, async () => {
  made++;
  mock.queue.ollama.push(cmd(line()), says);
  const res = await fetch(`http://localhost:${server.address().port}/api/term`, { method: "POST", headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: JSON.stringify({ folder: folderOf("run"), job: "go", allow: ["commands"] }) });
  const said = (await res.text()).trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(said.filter((x) => x.type === "ask").map((x) => [x.kind, x.target]), [["command", line()], ["web", site()]], JSON.stringify(said.at(-1)));
  assert.deepEqual(said.filter((x) => x.type === "answer").map((x) => x.choice), ["once", "deny"]);
});

test("a site allowed once is asked for again the next time the command runs", on, async () => {
  const a = await agent();
  const command = `H=${site()}; curl -s -m 5 https://$H/ ; true`;
  store.addRule(a.id, { kind: "command", target: command, at: 1 });
  for (let i = 0; i < 2; i++) {
    const seen = [];
    mock.queue.ollama.push(cmd(command), says);
    agents.post({ from: "user", to: a.name, text: "go" });
    const end = Date.now() + 9000;
    while ((mock.queue.ollama.length || agents.get(a.id).status !== "idle") && Date.now() < end) {
      for (const r of broker.list()) seen.push(r.kind), broker.answer(r.id, "once");
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.deepEqual(seen, ["web"], `run ${i + 1}`);
  }
});

test("a job's test counts only when a person allowed it", on, async () => {
  const run = async (a, answer) => {
    mock.queue.ollama.push(says);
    await api("POST", `/api/agents/${a.id}/goal`, { text: "do it", command: line(), tries: 1 });
    return watch(() => mock.queue.ollama.length || agents.get(a.id).status !== "idle" || goal.checking(a.id), answer);
  };
  assert.deepEqual(await run(await agent(), (r) => person(r.id, "once")), ["command"]);
  assert.deepEqual(await run(await agent(), (r) => broker.answer(r.id, "once")), ["command", "web"]);
  const old = await agent();
  store.addRule(old.id, { kind: "command", target: line(), at: 1 });
  assert.deepEqual(await run(old, () => assert.fail("asked")), ["web"]);
});

test("a setup command counts only when a person allowed it", on, async () => {
  const folder = folderOf("setup");
  await ready.allow(folder, folder, "curl https://a.example.com/");
  assert.equal(await ready.saw(folder, folder, "curl https://a.example.com/"), false);
  await ready.allow(folder, folder, "curl https://a.example.com/", true);
  assert.equal(await ready.saw(folder, folder, "curl https://a.example.com/"), true);
  const a = { id: "set1", name: "S", folder };
  for (const saw of [true, false]) assert.equal(wall.setup(a, folder, "curl https://a.example.com/", saw).who.saw, saw);
});

test("one that only reads runs without an ask, and has no way online", async () => {
  const a = store.getAgentData((await agent()).id);
  for (const c of [line(), "git ls-remote https://a.example.com/x", "git fetch https://a.example.com/x"]) assert.equal(await reads.safe(a, c), null, c);
});
