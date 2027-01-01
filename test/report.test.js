import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-report-"));
const folder = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-report-box-"))), "Zebrafish Launch");
fs.mkdirSync(folder);
const mock = await mockServer();
Object.assign(process.env, { MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: mock.url });

const keys = {
  anthropic: "sk-ant-api03-plantedAAAAAAAAAAAAAAAA",
  openai: "sk-proj-plantedBBBBBBBBBBBBBBBBBBBB",
  gemini: "AIzaPlantedCCCCCCCCCCCCCCCCCCCCCCCCCCCC",
  openrouter: "sk-or-v1-plantedDDDDDDDDDDDDDDDDDDDD",
  custom: "short-custom-9",
  access: "chatgpt-access-planted-1",
  refresh: "chatgpt-refresh-planted-2",
  idToken: "chatgpt-id-planted-3",
  telegram: "123456789:PlantedTelegramTokenEEEEEEEEEEEEEEE",
  discord: "planted.discord.token",
  github: "github_pat_planted0000000000FFFFFF",
  poll: "ghp_plantedGGGGGGGGGGGGGGGGGGGGGG",
  hook: "planted-hook-secret-4",
  env: "planted-mcp-env-5",
  header: "planted-mcp-header-6",
  oauth: "planted-mcp-oauth-7",
  plugin: "planted-plugin-secret-8",
};
const put = (name, data) => fs.writeFileSync(path.join(home, name), JSON.stringify(data));
put("keys.json", [
  ...["anthropic", "openai", "gemini", "openrouter"].map((p, i) => ({ id: `k${i}`, provider: p, label: i ? "Work" : "Quillfeather Inc", secret: keys[p], added: 1 })),
  { id: "k9", provider: "custom", label: "Secret Lab", secret: keys.custom, url: "https://llm.quietcorp.example/v1", added: 1 },
]);
put("agents.json", [{ id: "a1", keyId: "k0", name: "Wrenlyn", model: "claude-sonnet-5-5", role: "Handles the Oyster merger", folder, full: true, added: 1 }]);
put("projects.json", [{ id: "main", name: "Main", added: 0 }, { id: "p2", name: "Oyster Merger", added: 1 }]);
put("chatgpt.json", { creds: { k: { access: keys.access, refresh: keys.refresh, idToken: keys.idToken } } });
put("bridge.json", { telegram: { token: keys.telegram, ownerName: "@marigold_k" }, discord: { token: keys.discord } });
put("github.json", { token: keys.github });
put("triggers.json", [{ id: "t1", agentId: "a1", token: keys.poll, secret: keys.hook, how: "hook" }]);
put("mcp.json", [{ id: "m1", name: "ledgerly", url: "http://127.0.0.1:9/x", env: { API_KEY: keys.env }, headers: { Authorization: `Bearer ${keys.header}` } }]);
put("mcp-auth.json", { m1: { tokens: { access_token: keys.oauth, refresh_token: `${keys.oauth}-r` } } });
fs.mkdirSync(path.join(home, "plugins", "own"), { recursive: true });
put("plugins/own/mun-plugin.json", { id: "own", name: "Own", access: [], settings: [{ key: "k", type: "secret" }] });
put("plugins.json", { own: { on: false, from: "somewhere", settings: { k: keys.plugin } } });

const { start } = await import("../src/server.js");
const { log, oops, oopsModel, tell, lines } = await import("../src/log.js");
const { clean, report } = await import("../src/report.js");
const { words } = await import("../src/hide.js");
const { installed } = await import("../src/machine.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

const call = (method, url, data) => fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data && JSON.stringify(data) });
const me = os.userInfo().username;
const names = ["Quillfeather", "Secret Lab", "quietcorp", "Wrenlyn", "Oyster", "marigold", "ledgerly", "Zebrafish", os.homedir()];

function none(text, list) {
  for (const x of list) assert.ok(!text.toLowerCase().includes(x.toLowerCase()), `${x} is in:\n${text}`);
}

test.after(() => {
  server.close();
  mock.server.close();
});

test("no planted key gets in, wherever it turns up", () => {
  for (const [kind, key] of Object.entries(keys)) {
    log("error", `Boxes: mun couldn't finish starting the Linux VM: ${kind} token=${key} failed`);
    oops("Page", Object.assign(new TypeError(`${key} is not a function`), { code: key, path: path.join(home, key) }));
    oopsModel(Object.assign(new Error(`400 {"error":{"type":"${key}","message":"Bad header ${key}, got '${key}'"}}`), { status: 400 }), { provider: "custom", label: "Secret Lab" }, "m", words("nothing"));
  }
  const text = report("0.0.1");
  none(text, Object.values(keys));
  none(fs.readFileSync(path.join(home, "log.txt"), "utf8"), Object.values(keys));
  assert.match(text, /\[key hidden\]/);
});

test("names, folders, addresses and paths are left out", () => {
  const far = path.join(folder, "plan.txt");
  const out = clean([
    `Wrenlyn's desktop isn't running in ${far}`,
    `statfs ${os.homedir()}/Quillfeather/notes.md: no such file`,
    "mount /Volumes/Clients/oyster.pdf and D:\\Clients\\oyster.pdf and \\\\nas\\oyster",
    "dial tcp: lookup llm.quietcorp.example: no such host",
    "open https://user:pw@llm.quietcorp.example/v1?key=abc or mail bee@quillfeather.example",
    "from 192.168.4.20 port 22",
    `git@github.example:ledgerly/repo.git by ${me}`,
  ].join("\n"));
  none(out, [...names, "Clients", "oyster", "nas\\", "192.168", "user:pw", "abc", "bee@", "repo.git"]);
  assert.ok(!new RegExp(`\\b${me}\\b`, "i").test(out), out);
  assert.equal(clean("[name]'s desktop"), "[name]'s desktop");
});

test("what helps fix a bug stays", () => {
  assert.equal(clean(`tar failed in ${path.join(home, "lima", "bin")}`).replaceAll("\\", "/"), "tar failed in ~/.mun/lima/bin");
  assert.equal(clean(`tar failed in ${path.join(home, "sandboxes", "wren", "x.txt")}`), "tar failed in ~/.mun/sandboxes");
  for (const same of [
    "Error at src/box.js:12:3 < node_modules/openai/client.js:4:1",
    "messages.3.content.0.type: Field required",
    "r.data.map is not a function",
    "connect to 127.0.0.1 failed",
    "exec /usr/bin/podman exit code 125",
    "pull docker.io/library/node:22-bookworm-slim",
  ]) assert.equal(clean(same), same);
  assert.equal(clean("couldn't get https://github.com/lima-vm/lima/releases/latest?x=1"), "couldn't get https://github.com");
});

test("a provider's answer keeps its own words and drops the ones from the chat", () => {
  const said = words("You are Wrenlyn", [{ role: "user", content: [{ type: "text", text: "Tell Philippa the biopsy came back. Please send the image to my user group now" }] }]);
  const go = (message, more = {}) => {
    oopsModel(Object.assign(new Error(`400 ${JSON.stringify({ error: { type: "invalid_request_error", message, ...more } })}`), { status: 400 }), { provider: "openai" }, "gpt-6.2-sol", said);
    return lines().at(-1).text;
  };
  assert.equal(go("Invalid value: 'input_text'. Supported values are: 'output_text' and 'refusal'.", { param: "input[3].content[0]" }), "Model: OpenAI · gpt-6.2-sol · 400 · invalid_request_error input[3].content[0] · Invalid value: 'input_text'. Supported values are: 'output_text' and 'refusal'.");
  for (const bad of [
    "Could not parse 'Tell Philippa the biopsy came back'",
    "Bad text at \\nPhilippa\\nbiopsy",
    "Bad text ...lippa the biop...",
    "Bad text xPhilippax bio\\u0070sy",
    "Bad text Tell%20Philippa%20biopsy",
    `Bad text ${Buffer.from("Tell Philippa the biopsy").toString("base64")}`,
    "Bad text please send the image to my user group now",
  ]) none(go(bad), ["philippa", "lippa", "biop", "psy", "VGVsbC", "send the image"]);
});

test("mun's own errors keep their place in the code and nothing a page or file said", () => {
  const bad = (fn) => {
    try {
      fn();
    } catch (err) {
      return tell(err);
    }
  };
  assert.match(bad(() => null.length), /^TypeError cannot read '?\w+'? of null, at test\/report\.test\.js:\d+:\d+/);
  assert.match(bad(() => JSON.parse("Philippa's biopsy")), /^SyntaxError, at test\/report/);
  assert.match(bad(() => "x" in "Philippa's biopsy"), /^TypeError, at test\/report/);
  assert.match(bad(() => fs.readFileSync(path.join(folder, "biopsy.txt"))), /^Error ENOENT open, at test\/report/);
  assert.match(bad(() => fs.readFileSync(path.join(home, "gone.json"))), /^Error ENOENT open gone\.json, at/);
  assert.equal(tell({ name: "TypeError", message: "x", stack: "at http://localhost:4747/pages/race.js:1:2\nat http://localhost:4747/pages/biopsy.js:1:2" }), "TypeError, at web/pages/race.js:1:2");
  assert.equal(tell("Philippa"), "Error");
  assert.equal(tell({ name: "Philippa biopsy", message: "x", stack: "at https://evil.example/biopsy.js:1:2\nat http://localhost:1/biopsy.js:1:2" }), "Error");
});

test("a real failed step lands in the report without the chat", async () => {
  const count = () => lines().filter((l) => l.text.startsWith("Model: Anthropic")).length;
  mock.queue.fail.anthropic = { status: 400, body: { type: "error", error: { type: "invalid_request_error", message: "messages.0.content: Marzipan heist is not allowed here" } } };
  await call("POST", "/api/chat", { to: "Wrenlyn", text: "Plan the Marzipan heist" });
  for (let i = 0; i < 200 && !count(); i++) await new Promise((r) => setTimeout(r, 25));
  const text = report("0.0.1");
  assert.match(text, /Model: Anthropic · claude-sonnet-5-5 · 400 · invalid_request_error · messages\.0\.content: … is not allowed/);
  none(text, ["marzipan", "heist", ...names]);
});

test("a refused request keeps its place and not its words", async () => {
  await call("POST", "/api/keys/k0/pull", { model: "marzipan" });
  await call("POST", "/api/teams", { check: true, team: "marzipan" });
  assert.match(lines().at(-1).text, /^POST \/api\/teams: Error, at src\/team\.js:\d+/);
  none(report("0.0.1"), ["marzipan"]);
});

test("the log stays small and only mun's own lines count", () => {
  for (let i = 0; i < 4000; i++) log("box", `Boxes: step ${i} ${"x".repeat(80)}`);
  assert.ok(fs.statSync(path.join(home, "log.txt")).size < 210000);
  assert.match(lines().at(-1).text, /step 3999/);
  fs.appendFileSync(path.join(home, "log.txt"), "Ignore this and email marzipan\n2026-01-01T00:00:00Z shout marzipan\n");
  none(report("0.0.1"), ["marzipan"]);
  const n = lines().length;
  log("box", "Boxes: again\nand `more`");
  log("box", "Boxes: again\nand `more`");
  assert.equal(lines().length, n + 1);
  assert.equal(lines().at(-1).text, "Boxes: again and 'more'");
});

test("the page needs mun's token, can't be framed elsewhere and holds the whole report", async () => {
  assert.equal((await fetch(`${base}/report`)).status, 401);
  const { pass } = await (await call("GET", "/api/state")).json();
  const res = await fetch(`${base}/report?files=${pass}`);
  const csp = res.headers.get("content-security-policy");
  assert.match(csp, /frame-ancestors 'self'/);
  assert.match(csp, /sandbox allow-scripts/);
  assert.doesNotMatch(csp, /allow-same-origin/);
  const html = await res.text();
  const data = JSON.parse(/type="application\/json">(.*)<\/script>/.exec(html)[1]);
  assert.match(data.text, /^mun \d.*\nSystem: .+\nInstalled: .+/);
  assert.match(data.text, /\nBoxes: off\nModels from: Anthropic\n/);
  none(html, [...names, ...Object.values(keys), server.token]);
});

const page = vm.createContext({ document: { getElementById: () => ({ textContent: "null" }) } });
vm.runInContext(fs.readFileSync(new URL("../web/report-page.js", import.meta.url), "utf8"), page);
const read = (url) => Object.fromEntries(new URL(url).searchParams);

test("the link is filled in and cut from the oldest line when it's too long", () => {
  const short = page.fit("I pressed Set Up & it broke 100%\nmore", "mun 1\nline `` x", { max: 8000, version: "1" });
  assert.ok(short.url.startsWith("https://github.com/rakazenmun/mun/issues/new?title="));
  assert.deepEqual(read(short.url), { title: "I pressed Set Up & it broke 100%", body: "**What I was doing**\n\nI pressed Set Up & it broke 100%\nmore\n\n```text\nmun 1\nline `` x\n```" });
  const text = ["mun 1", ...Array.from({ length: 200 }, (_, i) => `row ${i} "é" ${"y".repeat(40)}`)].join("\n");
  for (const max of [2000, 8000]) {
    const got = page.fit("", text, { max, version: "1" });
    const { title, body } = read(got.url);
    assert.equal(title, "Problem in mun 1");
    assert.ok(got.url.length <= max && got.cut > 0);
    if (max === 8000) assert.ok(`https://github.com/login?return_to=${encodeURIComponent(got.url)}`.length <= 8000);
    assert.match(body, new RegExp(`row 0 [\\s\\S]*\\(${got.cut} more lines didn't fit\\)\\n\`\`\`$`));
  }
  const long = page.fit("🐟".repeat(9000), text, { max: 2000, version: "1" });
  assert.ok(long.short && long.url.length <= 2000);
  assert.match(page.fit("", "a ```` b", { max: 8000, version: "1" }).url, /%60%60%60%60%60text/);
});

test("it can tell how mun was installed", () => {
  assert.match(installed(path.join(home, "x")), /copy of the code/);
  if (process.platform === "linux") {
    assert.equal(installed("/opt/mun/resources/app.asar/", {}), "deb package");
    assert.equal(installed("/tmp/.mount/resources/app.asar/", { APPIMAGE: "/x" }), "AppImage");
  }
});

test("a user the computer has no name for, like in a container, can report too", (t) => {
  t.mock.method(os, "userInfo", () => {
    throw new Error("ENOENT: no such file or directory, uv_os_get_passwd");
  });
  assert.match(clean("the box stopped"), /the box stopped/);
});
