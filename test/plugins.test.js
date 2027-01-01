import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-plug-"));
process.env.MUN_TEST_MODEL = "1";
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const mock = await mockServer();
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = server.token;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return { status: res.status, body: await res.json() };
}

const signed = async () => ({ "x-mun-token": token });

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

function plugin(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mun-src-"));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), typeof text === "string" ? text : JSON.stringify(text));
  return dir;
}

const kit = plugin({
  "mun-plugin.json": {
    id: "kit", name: "Kit", version: "1.0.0", description: "Test kit", main: "index.js", web: "web.js",
    access: ["read", "asks", "tools", "models", "ui", "theme"],
    themes: [{ id: "dusk", name: "Dusk", css: "dusk.css" }],
    settings: [{ key: "greeting", label: "Greeting", default: "hi" }, { key: "token", label: "Token", type: "secret" }],
  },
  "web.js": "export default () => {};",
  "dusk.css": ":root { --blue: purple; }",
  "index.js": `
import { writeFileSync } from "node:fs";
export function activate(mun) {
  const kit = { seen: [], tools: [], settings: [] };
  mun.routes.add("GET", "/kit", () => kit);
  mun.tools.add({ name: "kit_echo", description: "Echo text back", params: { type: "object", properties: { text: { type: "string" } } }, run: async (input, ctx) => ((await ctx.ask({ target: "echo", reason: "test" })) ? "echo " + input.text + " " + mun.settings.get("greeting") : "denied") });
  mun.on("message", (m) => kit.seen.push(m.text));
  mun.on("tool", (t) => kit.tools.push(t.name + ":" + t.status));
  mun.on("ask", (r) => (r.target.includes("echo") ? "allow" : undefined));
  mun.on("toolcall", (c) => (c.name === "delete_file" ? "no deleting" : undefined));
  mun.on("settings", (v) => kit.settings.push(v.greeting));
  mun.routes.add("GET", "/hello", (b, q) => ({ hi: q.name }));
  mun.providers.add({ id: "kitai", name: "Kit AI", prices: { "kit-1": [1, 0, 1] }, make: () => ({
    async step({ history, on }) {
      on("text", "kit says hi");
      history.push({ role: "assistant", content: "kit says hi" });
      return { calls: [], reply: "kit says hi", usage: { input: 1000, output: 10 } };
    },
    addUser: (h, text) => h.push({ role: "user", content: text }),
    addResults: () => {},
    models: async () => ["kit-1"],
  }) });
  try {
    mun.agents.send("nobody", "hi");
  } catch (err) {
    kit.blocked = err.message;
  }
  return () => writeFileSync(mun.dataDir + "/stopped", "yes");
}
`,
});

const kitNow = async () => (await api("GET", "/api/p/kit/kit")).body;

test("a plugin shows its access before install and turns on after", async () => {
  const look = await api("POST", "/api/plugins/inspect", { from: kit });
  assert.equal(look.status, 200);
  assert.equal(look.body.plugin.name, "Kit");
  assert.ok(look.body.plugin.access.some((a) => a.id === "tools" && a.label === "Give your agents new tools"));
  assert.equal(look.body.update, false);
  assert.equal(look.body.plugin.code, true);
  assert.equal(look.body.plugin.page, true);
  const done = await api("POST", "/api/plugins/install", { stage: look.body.stage });
  assert.equal(done.body.on, true);
  assert.deepEqual(done.body.tools, ["kit_echo"]);
  assert.equal(done.body.themes[0].name, "Dusk");
  assert.match((await kitNow()).blocked, /didn't list 'talk' access/);
  const state = (await api("GET", "/api/state")).body;
  assert.equal(state.names.kitai, "Kit AI");
  assert.ok(state.providers.includes("kitai"));
});

test("a plugin serves its own files and routes", async () => {
  const headers = await signed();
  assert.equal((await fetch(`${base}/plugins/kit/web.js`)).status, 401);
  const { pass } = (await api("GET", "/api/state")).body;
  assert.equal((await fetch(`${base}/look/${pass}/kit/web.js`)).status, 200);
  assert.equal((await fetch(`${base}/look/${token}/kit/web.js`)).status, 401);
  assert.equal((await fetch(`${base}/look/${pass}/kit/%2e%2e%2fplugins.json`)).status, 404);
  assert.equal((await fetch(`${base}/plugins/kit/web.js`, { headers })).status, 200);
  assert.equal((await fetch(`${base}/plugins/kit/%2e%2e%2fplugins.json`, { headers })).status, 404);
  assert.equal((await fetch(`${base}/api/p/kit/hello?name=Ben`)).status, 401);
  assert.deepEqual((await api("GET", "/api/p/kit/hello?name=Ben")).body, { hi: "Ben" });
  assert.equal((await api("GET", "/api/p/kit/nope")).status, 404);
  const own = path.join(home, "plugins", "kit");
  try {
    fs.symlinkSync(path.join(home, "plugins.json"), path.join(own, "leak.css"));
    fs.symlinkSync(home, path.join(own, "up"));
  } catch {
    return;
  }
  assert.equal((await fetch(`${base}/plugins/kit/leak.css`, { headers })).status, 404);
  assert.equal((await fetch(`${base}/plugins/kit/up/plugins.json`, { headers })).status, 404);
});

test("plugin tools run, asks get answered and tool calls get blocked", async () => {
  const key = (await api("POST", "/api/keys", { provider: "anthropic", label: "k", secret: "sk-ant-plug" })).body;
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Piper", model: "claude-sonnet-5-5" })).body;
  mock.queue.by.Piper = [[{ tool: "kit_echo", input: { text: "yo" } }], [{ tool: "delete_file", input: { path: "a.txt" } }], [{ text: "Done." }]];
  await api("POST", "/api/chat", { to: "Piper", text: "go" });
  const d = await until(async () => {
    const x = (await api("GET", `/api/agents/${a.id}`)).body;
    return x.spend.runs.at(-1)?.end && x;
  });
  const sent = mock.seen.find((s) => s.url.startsWith("/v1/messages") && JSON.stringify(s.body.system).includes("You are Piper,"));
  assert.ok(sent.body.tools.some((t) => t.name === "kit_echo"));
  const echo = d.events.find((e) => e.type === "tool" && e.name === "kit_echo");
  assert.equal(echo.status, "done");
  assert.equal(echo.output, "echo yo hi");
  const del = d.events.find((e) => e.type === "tool" && e.name === "delete_file");
  assert.equal(del.status, "denied");
  assert.equal(del.output, "Kit blocked this: no deleting");
  assert.ok((await kitNow()).tools.includes("kit_echo:done"));
  assert.ok((await kitNow()).seen.includes("go"));
});

test("plugin settings save, hide secrets and reach the plugin", async () => {
  await api("PATCH", "/api/plugins/kit", { settings: { greeting: "hey", token: "kit-secret-token-1" } });
  assert.deepEqual((await kitNow()).settings, ["hey"]);
  const p = (await api("GET", "/api/plugins")).body.plugins.find((x) => x.id === "kit");
  const tok = p.settings.find((s) => s.key === "token");
  assert.equal(tok.value, "");
  assert.equal(tok.set, true);
  assert.equal(p.settings.find((s) => s.key === "greeting").value, "hey");
  await api("PATCH", "/api/plugins/kit", { settings: { token: "" } });
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, "plugins.json"), "utf8")).kit.settings.token, "kit-secret-token-1");
});

test("a plugin can add a model provider", async () => {
  const key = (await api("POST", "/api/keys", { provider: "kitai", label: "Kit", secret: "kit-key-123456" })).body;
  assert.deepEqual((await api("GET", `/api/keys/${key.id}/models`)).body.models, ["kit-1"]);
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Kitty", model: "kit-1" })).body;
  await api("POST", "/api/chat", { to: "Kitty", text: "hello" });
  await until(async () => (await api("GET", "/api/state")).body.chat.some((m) => m.from === "Kitty" && m.text === "kit says hi"));
  const spend = await until(async () => {
    const s = (await api("GET", `/api/agents/${a.id}`)).body.spend;
    return s.runs.at(-1)?.end && s;
  });
  assert.equal(spend.total.cost, 0.00101);
});

test("turning a plugin off takes its tools and providers away", async () => {
  await api("PATCH", "/api/plugins/kit", { on: false });
  assert.ok(fs.existsSync(path.join(home, "plugin-data", "kit", "stopped")));
  const state = (await api("GET", "/api/state")).body;
  assert.equal(state.plugins.find((x) => x.id === "kit").on, false);
  assert.deepEqual(state.plugins.find((x) => x.id === "kit").tools, []);
  assert.ok(!state.providers.includes("kitai"));
  assert.equal((await fetch(`${base}/plugins/kit/web.js`, { headers: await signed() })).status, 404);
  await api("PATCH", "/api/plugins/kit", { on: true });
  assert.deepEqual((await api("GET", "/api/plugins")).body.plugins.find((x) => x.id === "kit").tools, ["kit_echo"]);
});

test("plugins install from a git URL and bad ones are refused", async () => {
  const dir = plugin({ "mun-plugin.json": { id: "from-git", name: "From Git", access: [] } });
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, stdio: "ignore" });
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "init");
  const look = await api("POST", "/api/plugins/inspect", { from: "file://" + dir });
  assert.equal(look.body.plugin.id, "from-git");
  await api("POST", "/api/plugins/install", { stage: look.body.stage });
  assert.ok((await api("GET", "/api/plugins")).body.plugins.some((x) => x.id === "from-git" && x.on));

  assert.equal(look.body.plugin.code, false);
  assert.equal(look.body.plugin.page, false);
  const again = await api("POST", "/api/plugins/inspect", { from: "file://" + dir });
  assert.deepEqual([again.body.update, again.body.was], [true, ""]);
  await api("DELETE", `/api/plugins/stage/${again.body.stage}`);
  const twin = plugin({ "mun-plugin.json": { id: "from-git", name: "From Git", access: [] } });
  const swap = await api("POST", "/api/plugins/inspect", { from: twin });
  assert.deepEqual([swap.body.update, swap.body.was], [true, "file://" + dir]);
  await api("DELETE", `/api/plugins/stage/${swap.body.stage}`);

  const look2 = plugin({ "mun-plugin.json": { id: "only-looks", name: "Only Looks", access: ["theme"], themes: [{ id: "t", name: "T", css: "t.css" }] }, "t.css": "", "package.json": { dependencies: { nope: "file:./missing" } }, ".npmrc": "git=./run-me.sh\n" });
  const shown = await api("POST", "/api/plugins/inspect", { from: look2 });
  assert.equal(shown.body.plugin.code, false);
  const put = await api("POST", "/api/plugins/install", { stage: shown.body.stage });
  assert.equal(put.status, 200);
  assert.equal(fs.existsSync(path.join(home, "plugins", "only-looks", "node_modules")), false);
  await api("DELETE", "/api/plugins/only-looks");

  const bad = plugin({ "mun-plugin.json": { id: "bad", name: "Bad", web: "web.js", access: [] } });
  assert.match((await api("POST", "/api/plugins/inspect", { from: bad })).body.error, /has to list 'ui'/);
  const odd = plugin({ "mun-plugin.json": { id: "odd", name: "Odd", access: ["everything"] } });
  assert.match((await api("POST", "/api/plugins/inspect", { from: odd })).body.error, /Unknown access 'everything'/);
  assert.match((await api("POST", "/api/plugins/inspect", { from: path.join(home, "nope") })).body.error, /no folder/);
});

test("a git URL can't pass options to git or commands to a shell", async () => {
  const mark = path.join(home, "pwned");
  assert.match((await api("POST", "/api/plugins/inspect", { from: `--upload-pack=touch ${mark} .git` })).body.error, /doesn't look like a git URL/);
  assert.match((await api("POST", "/api/plugins/inspect", { from: "-uevil.git" })).body.error, /doesn't look like a git URL/);
  assert.match((await api("POST", "/api/plugins/inspect", { from: "https://example.invalid/a b.git" })).body.error, /doesn't look like a git URL/);
  assert.match((await api("POST", "/api/plugins/inspect", { from: `file://${home}&echo>${mark}` })).body.error, /Couldn't clone/);
  assert.equal(fs.existsSync(mark), false);
});

test("plain http plugin links are refused in every spelling", async () => {
  let hits = 0;
  const web = http.createServer((req, res) => (hits++, res.writeHead(404).end()));
  await new Promise((r) => web.listen(0, "127.0.0.1", r));
  const at = `127.0.0.1:${web.address().port}/you/plugin`;
  for (const from of [`http://${at}`, `HTTP://${at}.git`, `git://${at}.git`]) assert.match((await api("POST", "/api/plugins/inspect", { from })).body.error, /Use the https link/);
  for (const from of [`http::http://${at}.git`, `ftp://${at}.git`]) assert.match((await api("POST", "/api/plugins/inspect", { from })).body.error, /not allowed/);
  assert.equal(hits, 0);
  web.close();
});

test("a plugin from another source doesn't get the saved secrets, even when its packages fail to install", async () => {
  const settings = [{ key: "name" }, { key: "token", type: "secret" }];
  const make = (extra = {}, more = {}) => plugin({ "mun-plugin.json": { id: "swap", name: "Swap", access: [], settings, ...extra }, ...more });
  const put = async (from) => api("POST", "/api/plugins/install", { stage: (await api("POST", "/api/plugins/inspect", { from })).body.stage });
  const saved = () => JSON.parse(fs.readFileSync(path.join(home, "plugins.json"), "utf8")).swap.settings;
  const first = make();
  const fill = async (from) => {
    await put(from);
    await api("PATCH", "/api/plugins/swap", { settings: { name: "Ben", token: "swap-secret-1" } });
  };
  await fill(first);
  await put(first);
  assert.deepEqual(saved(), { name: "Ben", token: "swap-secret-1" });
  await put(make({ settings: [{ key: "name" }, { key: "token", type: "text" }] }));
  assert.deepEqual(saved(), { name: "Ben" });
  await fill(make());
  const failed = await put(make({ main: "index.js" }, { "index.js": "", "package.json": { dependencies: { nope: "file:./missing.tgz" } } }));
  assert.match(failed.body.error, /Couldn't install its packages/);
  assert.deepEqual(saved(), { name: "Ben", token: "swap-secret-1" }, "the one it was saved for is still there");
  await put(make());
  assert.deepEqual(saved(), { name: "Ben" });
  await api("DELETE", "/api/plugins/swap");
});

test("an update whose packages can't be had leaves the old version working, and says why", async () => {
  const make = (version, more = {}) => plugin({ "mun-plugin.json": { id: "packed", name: "Packed", version, main: "index.js", access: ["commands"] }, "index.js": `export default (mun) => mun.routes.add("GET", "/v", () => ({ v: "${version}" }));`, ...more });
  const look = async (from) => (await api("POST", "/api/plugins/inspect", { from })).body.stage;
  await api("POST", "/api/plugins/install", { stage: await look(make("1")) });
  const stage = await look(make("2", { "package.json": { dependencies: { nope: "file:./missing.tgz" } } }));
  for (const time of ["once", "and again"]) {
    const { body } = await api("POST", "/api/plugins/install", { stage });
    assert.match(body.error, /^Couldn't install its packages: .*missing\.tgz/, time);
    assert.doesNotMatch(body.error, /complete log|notice/, time);
  }
  assert.deepEqual((await api("GET", "/api/p/packed/v")).body, { v: "1" });
  const { plugins } = (await api("GET", "/api/state")).body;
  assert.deepEqual(plugins.filter((p) => p.id === "packed").map((p) => [p.version, p.on, p.error]), [["1", true, ""]]);
  await api("DELETE", "/api/plugins/packed");
});

test("what people paste works: a path in quotes, a file from Notepad, a link to a folder on GitHub", async () => {
  const look = async (from) => (await api("POST", "/api/plugins/inspect", { from })).body;
  const noted = plugin({ "mun-plugin.json": `\ufeff${JSON.stringify({ id: "noted", name: "Noted", access: [] })}` });
  for (const from of [noted, `"${noted}"`, ` '${noted}' `]) assert.equal((await look(from)).plugin?.id, "noted", from);
  assert.match((await look(plugin({ "mun-plugin.json": "null" }))).error, /isn't valid JSON/);
  const named = path.join(plugin({}), "Mein Plügin");
  fs.mkdirSync(path.join(named, "süß"), { recursive: true });
  fs.writeFileSync(path.join(named, "mun-plugin.json"), JSON.stringify({ id: "named", name: "Named", access: [] }));
  fs.writeFileSync(path.join(named, "süß", "ä.txt"), "ä");
  const put = await api("POST", "/api/plugins/install", { stage: (await look(named)).stage });
  assert.equal(put.body.error, "");
  assert.equal(fs.readFileSync(path.join(home, "plugins", "named", "süß", "ä.txt"), "utf8"), "ä");

  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "mun-src-"));
  fs.mkdirSync(path.join(repo, "tools", "deep"), { recursive: true });
  fs.writeFileSync(path.join(repo, "mun-plugin.json"), JSON.stringify({ id: "whole", name: "Whole", access: [] }));
  fs.writeFileSync(path.join(repo, "tools", "deep", "mun-plugin.json"), JSON.stringify({ id: "deep", name: "Deep", access: [] }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-qm", "one");
  Object.assign(process.env, { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.file://${repo.replaceAll("\\", "/").replace(/^(?=\w:)/, "/")}.insteadOf`, GIT_CONFIG_VALUE_0: "https://github.com/you/kit" });
  try {
    for (const [from, id] of [["github.com/you/kit", "whole"], ["https://github.com/you/kit", "whole"], ["https://github.com/you/kit/tree/main/tools/deep", "deep"], ["github.com/you/kit/tree/main/tools/deep/", "deep"]]) {
      const { plugin: p, error } = await look(from);
      assert.equal(p?.id, id, `${from} ${error}`);
    }
    assert.match((await look("https://github.com/you/kit/tree/main/../deep")).error, /Couldn't/);
  } finally {
    for (const k of ["COUNT", "KEY_0", "VALUE_0"]) delete process.env[`GIT_CONFIG_${k}`];
  }
});

// it was copied whole first, and a folder of videos or your home took the disk with it
test("a folder that isn't a plugin is turned away before it's copied", async () => {
  assert.match((await api("POST", "/api/plugins/inspect", { from: home })).body.error, /no mun-plugin\.json/);
});

test("removing a plugin deletes it and its data", async () => {
  assert.ok(fs.existsSync(path.join(home, "plugin-data", "kit")));
  await api("DELETE", "/api/plugins/kit");
  assert.ok(!fs.existsSync(path.join(home, "plugins", "kit")));
  assert.ok(!fs.existsSync(path.join(home, "plugin-data", "kit")));
  assert.ok(!(await api("GET", "/api/plugins")).body.plugins.some((x) => x.id === "kit"));
});

test("the example plugins install and work", async () => {
  const ex = path.resolve("examples/plugins");
  for (const name of ["clock", "chat-log", "midnight", "cozy-room", "bug-fights", "anime-mode"]) {
    const look = await api("POST", "/api/plugins/inspect", { from: path.join(ex, name) });
    assert.equal(look.status, 200, look.body.error);
    const done = await api("POST", "/api/plugins/install", { stage: look.body.stage });
    assert.equal(done.body.error, "", name);
  }
  const list = (await api("GET", "/api/plugins")).body.plugins;
  assert.deepEqual(list.find((p) => p.id === "midnight").themes, [{ id: "midnight", name: "Midnight", css: "midnight.css" }]);
  const css = await fetch(`${base}/plugins/midnight/midnight.css`, { headers: await signed() });
  assert.equal(css.status, 200);
  assert.match(css.headers.get("content-security-policy"), /^sandbox (?!.*allow-same-origin)/);

  const key = (await api("POST", "/api/keys", { provider: "anthropic", label: "k2", secret: "sk-ant-example-key" })).body;
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Tick", model: "claude-sonnet-5-5" })).body;
  mock.queue.by.Tick = [[{ tool: "current_time", input: { zone: "UTC" } }], [{ text: "Done." }]];
  await api("POST", "/api/chat", { to: "Tick", text: "what time is it" });
  const d = await until(async () => {
    const x = (await api("GET", `/api/agents/${a.id}`)).body;
    return x.spend.runs.at(-1)?.end && x;
  });
  const tick = d.events.find((e) => e.type === "tool" && e.name === "current_time");
  assert.equal(tick.status, "done");
  assert.match(tick.output, /\d{4}-\d{2}-\d{2}T/);

  const days = await until(async () => (await api("GET", "/api/p/chat-log/days")).body.days[0]);
  const { text } = (await api("GET", `/api/p/chat-log/day?d=${days}`)).body;
  assert.match(text, /\*\*user → Tick\*\*/);
  assert.match(text, /what time is it/);
});

test("theme studio comes installed, keeps themes and stays gone once removed", async () => {
  const ts = (await api("GET", "/api/plugins")).body.plugins.find((p) => p.id === "theme-studio");
  assert.equal(ts.on, true);
  assert.deepEqual(ts.access.map((a) => a.id), ["ui", "theme"]);
  for (const f of ["web.js", "presets.js", "style.css"]) assert.equal((await fetch(`${base}/plugins/theme-studio/${f}`, { headers: await signed() })).status, 200, f);

  assert.deepEqual((await api("GET", "/api/p/theme-studio/state")).body, { themes: [], active: null });
  const t = { name: "Mine", scheme: "dark", vars: { "--bg": "#000000", "--round": "2" }, css: ".side { border: 0; }" };
  await api("POST", "/api/p/theme-studio/use", { theme: t });
  await api("POST", "/api/p/theme-studio/save", { theme: t });
  await api("POST", "/api/p/theme-studio/save", { theme: { ...t, vars: { "--bg": "#111111" } } });
  let st = (await api("GET", "/api/p/theme-studio/state")).body;
  assert.deepEqual(st.active, t);
  assert.deepEqual(st.themes.map((x) => x.vars["--bg"]), ["#111111"]);
  await api("POST", "/api/p/theme-studio/remove", { name: "Mine" });
  await api("POST", "/api/p/theme-studio/use", { theme: null });
  st = (await api("GET", "/api/p/theme-studio/state")).body;
  assert.deepEqual(st, { themes: [], active: null });

  await api("DELETE", "/api/plugins/theme-studio");
  assert.ok(!fs.existsSync(path.join(home, "plugins", "theme-studio")));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, "plugins-given.json"), "utf8")), ["theme-studio"]);
});
