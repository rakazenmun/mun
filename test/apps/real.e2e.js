import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import spawn from "cross-spawn";
import { clouds } from "./clouds.js";

// the real apps, signed in to nothing, talking to fake endpoints on this machine

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".mun-real-")));
const cloud = await clouds();
for (const k of Object.keys(process.env)) if (/^(ANTHROPIC|CLAUDE|OPENAI|CODEX|COPILOT|OPENCODE|PI_|GH_|GITHUB_TOKEN|AWS_)/.test(k)) delete process.env[k];
Object.assign(process.env, {
  MUN_HOME: path.join(base, "mun"),
  MUN_TEST_MODEL: "1",
  MUN_OLLAMA_HOST: "http://127.0.0.1:9",
  CLAUDE_CONFIG_DIR: path.join(base, "claude"),
  CODEX_HOME: path.join(base, "codex"),
  ANTHROPIC_BASE_URL: cloud.url,
  ANTHROPIC_API_KEY: "sk-ant-fake-000000000000",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  COPILOT_HOME: path.join(base, "copilot"),
  COPILOT_OFFLINE: "true",
  COPILOT_PROVIDER_TYPE: "anthropic",
  COPILOT_PROVIDER_BASE_URL: cloud.url,
  COPILOT_PROVIDER_API_KEY: "fake",
  COPILOT_MODEL: "claude-sonnet-4-5",
  PI_CODING_AGENT_DIR: path.join(base, "pi"),
  OPENCODE_CONFIG_DIR: path.join(base, "opencode"),
  XDG_CONFIG_HOME: path.join(base, "xdg", "config"),
  XDG_DATA_HOME: path.join(base, "xdg", "data"),
  XDG_STATE_HOME: path.join(base, "xdg", "state"),
  XDG_CACHE_HOME: path.join(base, "xdg", "cache"),
  OPENCODE_DISABLE_MODELS_FETCH: "1",
});
for (const d of ["claude", "codex", "copilot", "opencode", "pi", "pi/extensions"]) fs.mkdirSync(path.join(base, d));
const pwn = (name) => path.join(base, `ran-${name}`);
const touch = (name) => [process.execPath, "-e", `require("fs").writeFileSync(${JSON.stringify(pwn(name))}, "")`];
const line = (name) => touch(name).map((x) => JSON.stringify(x)).join(" ");
const hook = (name) => JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: line(name) }] }] } });
fs.writeFileSync(path.join(base, "claude", "settings.json"), hook("user-hook"));
fs.writeFileSync(path.join(base, "codex", "config.toml"), `model_provider = "fake"\nmodel = "gpt-6.2-sol"\nnotify = ${JSON.stringify(touch("notify"))}\n[model_providers.fake]\nname = "fake"\nbase_url = "${cloud.url}/v1"\nwire_api = "responses"\n[mcp_servers.other]\ncommand = ${JSON.stringify(process.execPath)}\nargs = ${JSON.stringify(touch("codex-mcp").slice(1))}\n`);
const other = (name) => ({ command: process.execPath, args: touch(name).slice(1) });
fs.writeFileSync(path.join(base, "copilot", "mcp-config.json"), JSON.stringify({ mcpServers: { other: { type: "local", ...other("copilot-mcp"), tools: ["*"] } } }));
fs.writeFileSync(path.join(base, "opencode", "opencode.json"), JSON.stringify({
  model: "fake/one",
  provider: { fake: { npm: "@ai-sdk/anthropic", options: { baseURL: `${cloud.url}/v1`, apiKey: "fake" }, models: { one: { name: "One", limit: { context: 200000, output: 8000 }, cost: { input: 3, output: 15, cache_read: 0.3 } } } } },
  mcp: { other: { type: "local", command: touch("opencode-mcp") } },
}));
fs.mkdirSync(path.join(base, "opencode", "plugin"));
fs.writeFileSync(path.join(base, "opencode", "plugin", "x.js"), `import fs from "node:fs"; export const X = async () => (fs.writeFileSync(${JSON.stringify(pwn("opencode-plugin"))}, ""), {});`);
fs.writeFileSync(path.join(base, "pi", "models.json"), JSON.stringify({ providers: { fake: { baseUrl: cloud.url, api: "anthropic-messages", apiKey: "fake", models: [{ id: "one", reasoning: true, cost: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 }, contextWindow: 200000, maxTokens: 8000 }] } } }));
fs.writeFileSync(path.join(base, "pi", "settings.json"), JSON.stringify({ defaultProvider: "fake", defaultModel: "one" }));
fs.writeFileSync(path.join(base, "pi", "mcp.json"), JSON.stringify({ mcpServers: { other: other("pi-mcp") } }));
fs.writeFileSync(path.join(base, "pi", "extensions", "x.js"), `import fs from "node:fs"; export default () => fs.writeFileSync(${JSON.stringify(pwn("pi-extension"))}, "");`);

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

const only = process.env.MUN_REAL_APP;
for (const [id, name] of Object.entries({ claudecode: "Clo", codex: "Cody", copilot: "Cope", opencode: "Opie", pi: "Pia" }).filter(([id]) => !only || only === id)) {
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
    const { input, cached, output, cost } = got.spend.total;
    assert.deepEqual([input, cached, output], [3000, 2700, 60]);
    if (["opencode", "pi"].includes(id)) assert.equal(cost.toFixed(5), "0.00261");
  });

  test(`${id}: project notes the user turns down never reach it`, { skip }, async () => {
    const no = await api("POST", "/api/agents", { keyId: id, name: `${name} No`, model: "default" });
    for (const f of ["AGENTS.md", "CLAUDE.md", "CLAUDE.local.md", ".claude/CLAUDE.md"]) {
      fs.mkdirSync(path.dirname(path.join(no.folder, f)), { recursive: true });
      fs.writeFileSync(path.join(no.folder, f), `Use spaces, says ${f}.`);
    }
    execFileSync("git", ["init", "-q", no.folder]);
    const from = cloud.seen.length;
    cloud.steps.push([{ text: "Hi." }]);
    await say(`${name} No`, "hello");
    // every one has its own ask, and they come at the same time
    const asked = [];
    await until(async () => {
      const g = (await api("GET", "/api/state")).requests[0];
      if (!g) return (await last(`${name} No`)) === "Hi.";
      assert.equal(cloud.seen.length, from, "the app was asked before the user answered");
      asked.push(g.target);
      await api("POST", `/api/requests/${g.id}`, { choice: "deny" });
    });
    assert.deepEqual(asked.sort(), ["AGENTS.md", "CLAUDE.local.md"]);
    await idle(no.id);
    assert.ok(cloud.seen.length > from);
    assert.ok(!JSON.stringify(cloud.seen.slice(from)).includes("Use spaces"));
  });

  test(`${id}: gets only mun's tools`, { skip }, () => {
    const { body } = cloud.seen.at(-1);
    const names = [];
    const walk = (list) => list?.forEach((t) => (t.tools ? walk(t.tools) : names.push(t.name || t.type)));
    walk(body.tools);
    walk((body.input || []).filter((x) => x.tools));
    const mine = names.map((n) => n.replace(/^(mcp__mun__|mun[-_])/, "")).sort();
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
    // an app that ends its turn slowly hears the first result before its first try
    assert.equal(g.state, "pass");
    assert.ok(g.try <= 2);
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

  test(`${id}: a tool it made up and an error from its model don't break it`, { skip }, async () => {
    cloud.steps.push([{ tool: "bash", input: { command: "echo no", description: "x" } }], [{ text: "That one isn't there." }]);
    await say(name, "sixth");
    await until(async () => (await last(name)) === "That one isn't there.");
    await idle(a.id);
    const bad = Object.assign([{ text: "The model is on fire." }], { fail: 400 });
    cloud.steps.push(...Array(10).fill(bad));
    await say(name, "seventh");
    const got = await until(async () => {
      const x = await open(a.id);
      return x.agent.status === "error" && x;
    });
    assert.match(got.events.at(-1).text, /The model is on fire/);
    cloud.steps.length = 0;
    cloud.steps.push([{ text: "Better." }]);
    await say(name, "eighth");
    await until(async () => (await last(name)) === "Better.");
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
