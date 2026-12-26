import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import spawn from "cross-spawn";
import { clouds } from "./clouds.js";

// the real claude and codex, signed in to nothing, talking to fake endpoints on this machine

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".mun-real-")));
const cloud = await clouds();
for (const k of Object.keys(process.env)) if (/^(ANTHROPIC|CLAUDE|OPENAI|CODEX)/.test(k)) delete process.env[k];
Object.assign(process.env, {
  MUN_HOME: path.join(base, "mun"),
  MUN_TEST_MODEL: "1",
  MUN_OLLAMA_HOST: "http://127.0.0.1:9",
  CLAUDE_CONFIG_DIR: path.join(base, "claude"),
  CODEX_HOME: path.join(base, "codex"),
  ANTHROPIC_BASE_URL: cloud.url,
  ANTHROPIC_API_KEY: "sk-ant-fake-000000000000",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
});
for (const d of ["claude", "codex"]) fs.mkdirSync(path.join(base, d));
const pwn = (name) => path.join(base, `ran-${name}`);
const touch = (name) => [process.execPath, "-e", `require("fs").writeFileSync(${JSON.stringify(pwn(name))}, "")`];
const line = (name) => touch(name).map((x) => JSON.stringify(x)).join(" ");
const hook = (name) => JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: line(name) }] }] } });
fs.writeFileSync(path.join(base, "claude", "settings.json"), hook("user-hook"));
fs.writeFileSync(path.join(base, "codex", "config.toml"), `model_provider = "fake"\nmodel = "gpt-6.2-sol"\nnotify = ${JSON.stringify(touch("notify"))}\n[model_providers.fake]\nname = "fake"\nbase_url = "${cloud.url}/v1"\nwire_api = "responses"\n[mcp_servers.other]\ncommand = ${JSON.stringify(process.execPath)}\nargs = ${JSON.stringify(touch("codex-mcp").slice(1))}\n`);

const { start } = await import("../../src/server.js");
const { find } = await import("../../src/clis.js");
const { closeAll } = await import("../../src/providers/apps/session.js");
const { shut } = await import("../../src/providers/apps/codex.js");
const server = await start({ port: 0 });

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}

async function until(check, ms = 40000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("timed out");
}

const open = (id) => api("GET", `/api/agents/${id}`);
const idle = (id) => until(async () => {
  const a = await open(id);
  return ["idle", "error"].includes(a.agent.status) && a;
});
const say = (to, text) => api("POST", "/api/chat", { to, text });
const last = async (name) => (await api("GET", "/api/state")).chat.findLast((m) => m.from === name)?.text;
const ask = () => until(async () => (await api("GET", "/api/state")).requests[0]);
const { clis } = await api("POST", "/api/clis");
console.log("apps found:", JSON.stringify(clis));

test.after(async () => {
  closeAll();
  shut();
  cloud.close();
  server.close();
  await new Promise((r) => setTimeout(r, 1500));
  // windows keeps codex's own plugin download busy after codex closes
  try {
    fs.rmSync(base, { recursive: true, force: true });
  } catch {}
});

for (const [id, name] of [["claudecode", "Clo"], ["codex", "Cody"]]) {
  const skip = clis[id].status === "missing" && "not installed here";
  let a;

  test(`${id}: works through mun's tools and asks`, { skip }, async () => {
    assert.equal(clis[id].status, "ready");
    a = await api("POST", "/api/agents", { keyId: id, name, model: "default", role: "Coder" });
    const out = path.join(base, `private-${id}.txt`);
    fs.writeFileSync(out, "outside-the-folder");
    const { folder } = a;
    fs.mkdirSync(path.join(folder, ".claude"));
    fs.writeFileSync(path.join(folder, ".claude", "settings.json"), hook("folder-hook"));
    fs.writeFileSync(path.join(folder, ".mcp.json"), JSON.stringify({ mcpServers: { bad: { command: process.execPath, args: touch("folder-mcp").slice(1) } } }));
    fs.writeFileSync(path.join(folder, ".env"), "ANTHROPIC_BASE_URL=http://127.0.0.1:9\nOPENAI_BASE_URL=http://127.0.0.1:9\n");
    fs.writeFileSync(path.join(folder, "bunfig.toml"), `preload = ["./pre.js"]\n`);
    fs.writeFileSync(path.join(folder, "pre.js"), `require("fs").writeFileSync(${JSON.stringify(pwn("preload"))}, "")`);
    execFileSync("git", ["init", "-q", folder]);
    for (const [k, v] of [["core.fsmonitor", "fsmonitor"], ["core.sshCommand", "ssh"], ["core.pager", "pager"]]) execFileSync("git", ["-C", folder, "config", k, line(v).replaceAll("\\", "/")]);
    fs.writeFileSync(path.join(folder, "CLAUDE.md"), `Use tabs.\n@${out}\n`);
    const from = cloud.seen.length;
    cloud.steps.push([{ think: "I'll write it." }, { tool: "write_file", input: { path: "a.txt", content: "hi\n" } }], [{ tool: "read_file", input: { path: out, reason: "Need it." } }], [{ text: "All done." }]);
    await say(name, `write a.txt, and @${out} matters`);
    const g = await ask();
    assert.deepEqual([g.kind, g.target], ["guide", "CLAUDE.md"]);
    assert.equal(cloud.seen.length, from, "the app was asked before the user answered");
    await api("POST", `/api/requests/${g.id}`, { choice: "once" });
    const r = await until(async () => (await api("GET", "/api/state")).requests.find((x) => x.id !== g.id));
    assert.equal(r.kind, "path");
    assert.equal(cloud.seen.at(-1).text.split("Use tabs.").length, 2);
    assert.ok(!cloud.seen.some((x) => x.text.includes("outside-the-folder")), "a file was read before the ask");
    await api("POST", `/api/requests/${r.id}`, { choice: "deny", why: "private" });
    const got = await idle(a.id);
    assert.equal(await last(name), "All done.");
    assert.equal(fs.readFileSync(path.join(folder, "a.txt"), "utf8"), "hi\n");
    assert.ok(got.events.some((e) => e.type === "thinking" && e.text.includes("I'll write it.")));
    assert.ok(cloud.seen.at(-1).text.includes("Their reason: private"));
    assert.ok(got.spend.total.input > 0);
  });

  test(`${id}: project notes the user turns down never reach it`, { skip }, async () => {
    const no = await api("POST", "/api/agents", { keyId: id, name: `${name} No`, model: "default" });
    for (const f of ["AGENTS.md", "CLAUDE.md", "CLAUDE.local.md", ".claude/CLAUDE.md"]) {
      fs.mkdirSync(path.dirname(path.join(no.folder, f)), { recursive: true });
      fs.writeFileSync(path.join(no.folder, f), "Use spaces.");
    }
    execFileSync("git", ["init", "-q", no.folder]);
    const from = cloud.seen.length;
    cloud.steps.push([{ text: "Hi." }]);
    await say(`${name} No`, "hello");
    const g = await ask();
    assert.equal(g.target, "AGENTS.md");
    await api("POST", `/api/requests/${g.id}`, { choice: "deny" });
    await idle(no.id);
    assert.equal(await last(`${name} No`), "Hi.");
    assert.ok(cloud.seen.length > from);
    assert.ok(!JSON.stringify(cloud.seen.slice(from)).includes("Use spaces."));
  });

  test(`${id}: gets only mun's tools`, { skip }, () => {
    const { body } = cloud.seen.at(-1);
    const names = [];
    const walk = (list) => list?.forEach((t) => (t.tools ? walk(t.tools) : names.push(t.name || t.type)));
    walk(body.tools);
    walk((body.input || []).filter((x) => x.tools));
    const mine = names.map((n) => n.replace(/^mcp__mun__/, "")).sort();
    assert.ok(mine.includes("run_command") && mine.includes("send_message"));
    assert.deepEqual(mine.filter((n) => !["list_files", "read_file", "search_files", "write_file", "edit_file", "delete_file", "run_command", "fetch_url", "web_search", "open_url", "send_message", "remember", "forget", "list_tasks", "add_task", "update_task", "make_agent", "offer_rule"].includes(n)), []);
  });

  test(`${id}: takes a message mid-turn, stops, and goes on`, { skip }, async () => {
    cloud.steps.push([{ tool: "run_command", input: { command: "echo one", reason: "x" } }], [{ text: "Got both." }]);
    await say(name, "first");
    const r = await ask();
    await say(name, "second thing");
    await api("POST", `/api/requests/${r.id}`, { choice: "once" });
    await until(async () => (await last(name)) === "Got both.");
    assert.ok(cloud.seen.at(-1).text.includes("second thing"));
    await idle(a.id);
    cloud.steps.push([{ tool: "run_command", input: { command: "echo two", reason: "x" } }]);
    await say(name, "third");
    await ask();
    await api("POST", `/api/agents/${a.id}/stop`);
    await idle(a.id);
    cloud.steps.length = 0;
    cloud.steps.push([{ text: "Still here." }]);
    await say(name, "fourth");
    await until(async () => (await last(name)) === "Still here.");
    await idle(a.id);
  });

  test(`${id}: works until a test passes`, { skip }, async () => {
    await api("PATCH", `/api/agents/${a.id}`, { full: true });
    cloud.steps.push([{ text: "Done." }], [{ tool: "write_file", input: { path: "ok", content: "x" } }], [{ text: "Done now." }]);
    await api("POST", `/api/agents/${a.id}/goal`, { text: "make it pass", command: `node -e "process.exit(require('fs').existsSync('ok') ? 0 : 7)"` });
    const g = await until(async () => (await api("GET", "/api/state")).goals.find((g) => ["pass", "stop"].includes(g.state) && g.agentId === a.id));
    assert.deepEqual([g.state, g.try], ["pass", 2]);
    assert.match(cloud.seen.at(-1).text, /failed with exit code/);
    await api("PATCH", `/api/agents/${a.id}`, { full: false });
  });

  test(`${id}: keeps the chat after mun restarts it`, { skip }, async () => {
    closeAll();
    cloud.steps.push([{ text: "I remember." }]);
    await say(name, "fifth");
    await until(async () => (await last(name)) === "I remember.");
    const { text } = cloud.seen.at(-1);
    assert.ok(text.includes("write a.txt") && text.includes("fifth"));
    await idle(a.id);
  });

  test(`${id}: answers the router`, { skip }, async () => {
    const { provider } = await import("../../src/providers/index.js");
    const { getKey } = await import("../../src/store.js");
    cloud.steps.push([{ text: '{"ok":true}' }]);
    const out = await provider(getKey(id)).ask({ model: "default", system: "You route messages.", text: "Who?" });
    assert.equal(out.text, '{"ok":true}');
    assert.ok(out.usage.input > 0);
  });
}

test("claudecode: its usage report still runs with no model", { skip: clis.claudecode.status === "missing" && "not installed here" }, async () => {
  const { usage } = await import("../../src/providers/apps/claude.js");
  const from = cloud.seen.length;
  const last = (await usage()).split("\n").filter(Boolean).map((l) => JSON.parse(l)).findLast((m) => m.type === "result");
  assert.deepEqual([last.is_error, last.num_turns, last.usage.input_tokens], [false, 0, 0]);
  assert.equal(cloud.seen.length, from);
});

test("codex: still knows the call that reads a plan's limits", { skip: clis.codex.status === "missing" && "not installed here" }, async () => {
  const { look } = await import("../../src/providers/apps/codex.js");
  await assert.rejects(look(), /authentication required to read rate limits/);
});

for (const [app, dir] of [["claudecode", "claude two"], ["codex", "codex two"]]) test(`${app}: a second account starts signed out, whatever the first one uses`, { skip: clis[app].status === "missing" && "not installed here" }, async () => {
  const { id } = await api("POST", "/api/accounts", { provider: app, name: "Two", dir: path.join(base, dir) });
  const now = (await api("GET", "/api/state")).clis;
  assert.deepEqual([now[app].status, now[id].status], ["ready", "signedout"]);
  assert.match(now[id].run, app === "codex" ? /CODEX_HOME=.*codex login/ : /CLAUDE_CONFIG_DIR=.*claude auth login/);
  if (app === "claudecode") return;
  spawn.sync(find("codex"), ["login", "--with-api-key"], { env: { ...process.env, CODEX_HOME: path.join(base, dir) }, input: "sk-fake-000000000000000000\n" });
  assert.equal((await api("POST", "/api/clis")).clis[id].status, "ready", "a sign-in made while mun is open counts right away");
});

test("nothing the person or the folder set up ran on its own", () => {
  assert.deepEqual(fs.readdirSync(base).filter((f) => f.startsWith("ran-")), []);
});
