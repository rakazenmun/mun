import assert from "node:assert/strict";
import { execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";
import { words } from "../../src/shown.js";
import { mockServer } from "../../test/mock.js";
import { say, signIn, until } from "../../test/mac/app.js";

const [exe, dist, choice = "restart"] = process.argv.slice(2);
const { FROM, TO, KIND } = process.env;
const released = process.env.RELEASED === "true";
const root = fileURLToPath(new URL("../..", import.meta.url));
const mun = path.join(os.homedir(), ".mun");
const shots = path.resolve("update-shots");
const outside = path.join(os.homedir(), "outside.txt");
const later = choice === "later";
const mac = process.platform === "darwin";
const win = process.platform === "win32";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(shots, { recursive: true });

// Servers
const mock = await mockServer();
const tgCalls = [];
const tg = await serve((req, res) => {
  tgCalls.push(req.url);
  const result = req.url.endsWith("getMe") ? { username: "mun_bot" } : req.url.endsWith("getUpdates") ? [] : true;
  setTimeout(() => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, result })), 200);
});
const got = [];
const feed = await serve((req, res) => {
  const name = path.basename(new URL(req.url, "http://x").pathname);
  if (name === "latest") {
    const assets = fs.readdirSync(dist).filter((f) => f.endsWith(".dmg")).map((f) => ({ name: f, browser_download_url: `${feed}/${f}` }));
    return res.end(JSON.stringify({ tag_name: `v${TO}`, html_url: `${feed}/page`, assets }));
  }
  const file = path.join(dist, name);
  if (!fs.existsSync(file)) return res.writeHead(404).end();
  const size = fs.statSync(file).size;
  const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || "");
  got.push(`${name} ${req.headers.range ? "part" : "whole"}`);
  if (!range) return fs.createReadStream(file).pipe(res.writeHead(200, { "content-length": size }));
  const [start, end] = [Number(range[1]), Math.min(Number(range[2]), size - 1)];
  fs.createReadStream(file, { start, end }).pipe(res.writeHead(206, { "content-length": end - start + 1, "content-range": `bytes ${start}-${end}/${size}` }));
});

function serve(on) {
  return new Promise((r) => {
    const s = http.createServer(on).listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${s.address().port}`));
    s.unref();
  });
}

const env = {
  ...process.env,
  MUN_ANTHROPIC_URL: mock.url,
  MUN_OPENAI_URL: `${mock.url}/oa`,
  MUN_GEMINI_URL: mock.url,
  MUN_CHATGPT_AUTH: mock.url,
  MUN_CHATGPT_URL: `${mock.url}/cg`,
  MUN_OLLAMA_HOST: "http://127.0.0.1:9",
  MUN_TELEGRAM_API: `${tg}/tg`,
  MUN_BRIDGE_WAIT: "0",
};
delete env.MUN_HOME;

// App
async function open(file, extra = {}) {
  const app = await _electron.launch({ executablePath: file, args: [], env: { ...env, MUN_RELEASES_URL: "http://127.0.0.1:9", ...extra }, timeout: 120000 });
  const page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
  const api = (method, url, body) =>
    page.evaluate(async ([method, url, body]) => {
      const k = document.querySelector('meta[name="mun-token"]').content;
      const res = await fetch(url, { method, headers: { "x-mun-token": k, "content-type": "application/json" }, body: body && JSON.stringify(body) });
      const out = await res.json();
      if (!res.ok) throw new Error(`${method} ${url}: ${out.error || res.status}`);
      return out;
    }, [method, url, body]);
  return { app, page, api, errors, mock, go: (hash) => page.evaluate((h) => (location.hash = h), hash) };
}

const idle = (it, id) => until(async () => (await it.api("GET", "/api/state")).agents.find((a) => a.id === id).status === "idle", 20000);
const replied = (it, from, text) => until(async () => (await it.api("GET", "/api/state")).chat.some((m) => m.from === from && m.text === text), 20000);
const tell = (to, text) => ({ tool: "send_message", input: { to, text } });

// Data
fs.mkdirSync(mun, { recursive: true });
fs.writeFileSync(path.join(mun, "chat.json"), JSON.stringify(Array.from({ length: 1900 }, (_, i) => ({ id: `long${i}`, from: "user", to: "everyone", text: `${i} ${"a long chat ".repeat(80)}`, hop: 0, at: 1.79e12 + i * 1000, room: true, project: "main" }))));

async function fill(it) {
  const { api } = it;
  await signIn(it);
  const chatgpt = (await api("GET", "/api/state")).keys.find((k) => k.provider === "chatgpt").id;
  const claude = (await api("POST", "/api/keys", { provider: "anthropic", label: "Claude work", secret: "sk-ant-update-check-0001" })).id;
  await api("POST", "/api/keys", { provider: "openai", label: "OpenAI", secret: "sk-update-check-0002" });
  await api("POST", "/api/keys", { provider: "gemini", label: "Gemini", secret: "AIza-update-check-0003" });
  const ollama = (await api("POST", "/api/keys", { provider: "ollama", label: "Home box", url: mock.url })).id;

  const { servers } = await api("POST", "/api/mcp", { name: "Echo", where: `${process.execPath} "${path.join(root, "test/files/echo-mcp.js")}"`, env: "END=!" });

  const src = fs.mkdtempSync(path.join(os.tmpdir(), "hello-plugin-"));
  fs.writeFileSync(path.join(src, "mun-plugin.json"), JSON.stringify({ id: "hello", name: "Hello", version: "1.2.0", access: ["ui"], web: "web.js", settings: [{ key: "greeting", label: "Greeting" }, { key: "pass", label: "Pass", type: "secret" }] }));
  fs.writeFileSync(path.join(src, "web.js"), "export default () => {};\n");
  const { stage } = await api("POST", "/api/plugins/inspect", { from: src });
  await api("POST", "/api/plugins/install", { stage });
  await api("PATCH", "/api/plugins/hello", { settings: { greeting: "hey there", pass: "plugin-secret-0004" } });

  const ada = await api("POST", "/api/agents", { keyId: claude, name: "Ada", model: "claude-test", role: "Writes the notes.", think: "high", cap: 5, mcp: [servers.find((s) => s.name === "Echo").id] });
  fs.writeFileSync(outside, "the secret word is plum");
  mock.queue.by.Ada = [
    [{ thinking: "Write it down first." }, { tool: "write_file", input: { path: "notes/one.md", content: "first\n" } }],
    [{ tool: "read_file", input: { path: outside } }],
    [tell("user", "Notes are in.")],
  ];
  await api("POST", "/api/chat", { to: "Ada", text: "Start the notes." });
  const ask = await until(async () => (await api("GET", "/api/state")).requests[0], 20000);
  await api("POST", `/api/requests/${ask.id}`, { choice: "always" });
  await replied(it, "Ada", "Notes are in.");
  await idle(it, ada.id);

  await api("POST", `/api/agents/${ada.id}/memory`, { note: "Ben likes short notes." });
  await api("POST", `/api/agents/${ada.id}/schedules`, { text: "check the notes", repeat: "week", day: 3, time: "04:10" });
  await api("POST", `/api/agents/${ada.id}/triggers`, { source: "web", text: "Read the hook." });
  await api("POST", `/api/agents/${ada.id}/triggers`, { repo: "someone/thing", on: ["push"], how: "hook", text: "Look at the push.", token: "ghp-update-check-0005" });
  await api("POST", "/api/templates", { agentId: ada.id, name: "Note taker" });
  await api("POST", "/api/tasks", { title: "Tidy the notes", notes: "by Friday" });
  await api("POST", "/api/bridge/telegram", { token: "123:update-check-0006" });

  const shop = await api("POST", "/api/projects", { name: "Shop" });
  await api("PATCH", `/api/projects/${shop.id}`, { cap: 12 });
  const bo = await api("POST", "/api/agents", { keyId: chatgpt, name: "Bo", model: "gpt-6.2-sol", role: "Runs the shop.", project: shop.id });
  const cy = await api("POST", "/api/agents", { keyId: ollama, name: "Cy", model: "qwen3:8b", role: "Checks the shop.", project: shop.id });
  const pic = await api("POST", "/api/uploads", { name: "list.txt", type: "text/plain", data: Buffer.from("milk, eggs").toString("base64") });
  mock.queue.cgBy.Bo = [say("user", "Shop is open.")];
  await api("POST", "/api/chat", { to: "Bo", text: "Open the shop.", files: [pic.id], project: shop.id });
  await replied(it, "Bo", "Shop is open.");
  await idle(it, bo.id);
  mock.queue.ollama.push([{ tool: "send_message", input: { to: "user", text: "Checked." } }]);
  await api("POST", "/api/chat", { to: "Cy", text: "Check it.", project: shop.id });
  await replied(it, "Cy", "Checked.");
  await idle(it, cy.id);

  mock.queue.cgBy.Bo = [say("user", "Sell cakes."), say("user", "Cakes win.")];
  mock.queue.ollama.push([tell("user", "Sell bread.")], [tell("user", "Bread wins.")]);
  await api("POST", "/api/debates", { question: "Cakes or bread?", a: bo.id, b: cy.id, sideA: "cakes", sideB: "bread", rounds: 1, project: shop.id });
  await until(async () => (await api("GET", "/api/state")).debates[0]?.status === "done", 20000);
  await idle(it, bo.id);
  await idle(it, cy.id);

  const late = (await api("POST", "/api/keys", { provider: "anthropic", label: "Late", secret: "sk-ant-update-check-0007" })).id;
  await api("POST", "/api/agents", { keyId: late, name: "Dee", model: "claude-test", full: true, project: "main" });
  await api("PATCH", "/api/settings", { cap: 7 });
  await api("PATCH", "/api/settings", { alerts: true });
  await api("PATCH", "/api/settings", { boxNet: false });
  await api("PATCH", "/api/settings", { router: { keyId: claude, model: "claude-test" } });
  await wait(1000);
  return ada.id;
}

const fickle = new Set(["version", "log", "at", "since", "error", "models", "memory", "last", "home"]);

async function look(it) {
  const s = await it.api("GET", "/api/state");
  const out = Object.fromEntries(["keys", "agents", "chat", "projects", "project", "tasks", "templates", "settings", "plugins", "mcp", "debates", "bridge"].map((k) => [k, s[k]]));
  out.keys = s.keys.filter((k) => !k.app && k.label !== "Late");
  out.agents = s.agents.filter((a) => a.name !== "Dee");
  out.chat = s.chat.filter((m) => m.to !== "Dee");
  out.mcp = s.mcp.map((m) => ({ ...m, command: m.command && words(m.command) }));
  out.details = {};
  for (const a of out.agents) {
    const { events, files, rules, spend, notes, schedules, triggers } = await it.api("GET", `/api/agents/${a.id}`);
    out.details[a.name] = { events, files, rules, spend, notes, schedules, triggers, ...(await it.api("GET", `/api/agents/${a.id}/changes`)), ...(await it.api("GET", `/api/agents/${a.id}/calls`)) };
  }
  return out;
}

const slash = (v) => (typeof v === "string" ? v.replaceAll("\\", "/") : v);

function compare(old, now, at, bad) {
  if (old && typeof old === "object") {
    if (Array.isArray(old) && old.length !== now?.length) return bad.push(`${at}: ${old.length} items, now ${now?.length}`);
    for (const k of Object.keys(old)) if (!fickle.has(k)) compare(old[k], now?.[k], `${at}.${k}`, bad);
  } else if (slash(old) !== slash(now)) bad.push(`${at}: ${JSON.stringify(old)} is now ${JSON.stringify(now)}`);
  return bad;
}

const secrets = () => Object.fromEntries(["keys.json", "chatgpt.json", "bridge.json", "triggers.json", "mcp.json", "plugins.json"].map((f) => [f, JSON.parse(fs.readFileSync(path.join(mun, f), "utf8"))]));

// Processes
const base = KIND === "appimage" ? "/tmp/.mount_" : exe;

function running() {
  if (win) {
    const out = execFileSync("powershell", ["-NoProfile", "-Command", "Get-Process mun -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { $_.Id }; exit 0"], { encoding: "utf8" });
    return out.split(/\s+/).filter(Boolean).map(Number);
  }
  return execSync("ps -axo pid=,args=", { encoding: "utf8" }).split("\n").filter((l) => l.replace(/^\s*\d+ /, "").startsWith(base) && !l.includes("--type=")).map((l) => parseInt(l, 10));
}

function screen(name) {
  const file = path.join(shots, `${name}.png`);
  try {
    if (win) execFileSync("powershell", ["-NoProfile", "-Command", `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${file}')`]);
    else if (mac) execFileSync("screencapture", ["-x", file]);
    else execFileSync("import", ["-window", "root", file]);
  } catch (err) {
    console.log(`no picture of the screen: ${err.message.split("\n")[0]}`);
  }
}

const closed = (it) => new Promise((r) => it.app.process().once("exit", r));

// Run
let it;
try {
  // GitHub's shared Macs can be out of the 60 answers an hour an address gets
  while (mac && released) {
    const { rate } = await (await fetch("https://api.github.com/rate_limit")).json();
    console.log(`GitHub answers this address ${rate.remaining} more times this hour`);
    if (rate.remaining > 4) break;
    await new Promise((done) => setTimeout(done, Math.max(5000, rate.reset * 1000 - Date.now() + 5000)));
  }
  it = await open(exe, { MUN_RELEASES_URL: released ? "" : `${feed}/latest` });
  await it.app.evaluate(({ app, dialog }, { feed, pick, mac, released }) => {
    globalThis.asked = [];
    dialog.showMessageBox = (...args) => {
      if (/still working$/.test(args.at(-1).message)) return Promise.resolve({ response: args.at(-1).buttons.indexOf("Stop and Quit") });
      globalThis.asked.push(args.at(-1));
      return new Promise((r) => (globalThis.answer = () => r({ response: pick })));
    };
    if (mac) return;
    const load = process.getBuiltinModule("node:module").createRequire(`${app.getAppPath()}/package.json`);
    const { autoUpdater } = load("electron-updater");
    globalThis.trouble = [];
    autoUpdater.logger = { info() {}, warn: (m) => globalThis.trouble.push(String(m)), error: (m) => globalThis.trouble.push(String(m)) };
    if (!released) autoUpdater.setFeedURL({ provider: "generic", url: feed });
  }, { feed, pick: later ? 1 : 0, mac, released });

  const first = await it.api("GET", "/api/state");
  assert.equal(first.version, FROM);
  const ada = await fill(it);
  const before = await look(it);
  const dee = (await it.api("GET", "/api/state")).agents.find((a) => a.name === "Dee").id;
  const old = secrets();
  await it.page.screenshot({ path: path.join(shots, "old.png") });
  console.log(`${FROM} has ${before.agents.length} agents, ${before.keys.length} keys, ${before.chat.length} messages, ${before.plugins.length} plugins`);

  mock.queue.by.Dee = [[{ tool: "run_command", input: { command: win ? "ping -n 300 127.0.0.1" : "sleep 300", reason: "wait" } }]];
  await it.api("POST", "/api/chat", { to: "Dee", text: "Take a while.", project: "main" });
  await until(async () => (await it.api("GET", `/api/agents/${dee}`)).events.some((e) => e.type === "tool" && e.status === "running"), 20000);

  const asked = await until(() => it.app.evaluate(() => globalThis.asked[0]), 120000);
  console.log(`asked: ${asked.message} / ${asked.detail}`);
  let next = exe;
  if (mac) {
    await it.app.evaluate(() => globalThis.answer());
    const url = await until(() => it.app.evaluate(() => globalThis.opened.find((u) => u.endsWith(".dmg"))));
    assert.match(url, new RegExp(`mun-${TO}-mac-${process.arch}\\.dmg$`));
    const dmg = path.join(os.tmpdir(), "new.dmg");
    fs.writeFileSync(dmg, Buffer.from(await (await fetch(url)).arrayBuffer()));
    const gone = closed(it);
    await it.app.close();
    await gone;
    const bundle = exe.replace(/\/Contents\/.*/, "");
    execSync(`hdiutil attach "${dmg}" -nobrowse -mountpoint /Volumes/mun-new && rm -rf "${bundle}" && ditto /Volumes/mun-new/mun.app "${bundle}" && hdiutil detach /Volumes/mun-new`, { stdio: "inherit" });
    execSync(`codesign --verify --deep "${bundle}"`, { stdio: "inherit" });
  } else {
    console.log(`updater notes: ${(await it.app.evaluate(() => globalThis.trouble)).join(" | ").slice(0, 1500) || "none"}`);
    const gone = closed(it);
    await it.app.evaluate(({ app }, later) => {
      setTimeout(globalThis.answer, 100);
      if (later) setTimeout(() => app.quit(), 500);
    }, later);
    await Promise.race([gone, wait(180000).then(() => Promise.reject(new Error("the old mun never closed")))]);
    console.log(`old mun closed, ${released ? "update came from GitHub" : `feed served ${[...new Set(got)].join(", ")}`}`);
    await wait(5000);
    screen("installing");
    if (KIND === "appimage" && !fs.existsSync(exe)) {
      next = path.join(path.dirname(exe), fs.readdirSync(path.dirname(exe)).find((f) => f.includes(TO)));
      console.log(`now at ${next}`);
    }
    if (later) await wait(30000);
    else {
      const pids = await until(() => running().length && running(), 150000, 1000).catch(() => []);
      if (win && !pids.length) console.log(execFileSync("powershell", ["-NoProfile", "-Command", `Get-Process | Where-Object { $_.MainWindowTitle -or $_.Path -like '*mun*' } | Format-Table Id,ProcessName,MainWindowTitle,Path -AutoSize | Out-String -Width 200; (Get-Item '${exe}').VersionInfo.FileVersion; exit 0`], { encoding: "utf8" }));
      screen("back");
      await wait(5000);
      assert.ok(pids.length && running().length, "mun didn't open again after Restart Now");
      console.log("mun opened again by itself");
      for (const p of running()) process.kill(p);
      await until(() => !running().length, 20000, 500);
    }
  }

  it = await open(next);
  assert.equal((await it.api("GET", "/api/state")).version, TO);
  await wait(3000);
  const bad = compare(before, await look(it), "", []);
  assert.deepEqual(bad, [], "data changed");
  assert.deepEqual(compare(old, secrets(), "", []), [], "secrets changed");
  await it.page.screenshot({ path: path.join(shots, "new.png") });
  console.log(`${TO} kept everything`);

  // Use
  const cut = (await it.api("GET", `/api/agents/${dee}`)).events;
  assert.match(cut.at(-1).text, /mun closed while Dee was working/);
  mock.queue.by.Dee = [[tell("user", "Went on.")]];
  await it.api("POST", `/api/agents/${dee}/retry`);
  await replied(it, "Dee", "Went on.");
  mock.seen.length = 0;
  mock.queue.by.Ada = [
    [{ tool: "read_file", input: { path: outside } }],
    [{ tool: "write_file", input: { path: "notes/two.md", content: "second\n" } }],
    [{ tool: "search_files", input: { query: "second" } }],
    [tell("user", "Still here.")],
  ];
  await it.api("POST", "/api/chat", { to: "Ada", text: "Are you still there?", project: "main" });
  await replied(it, "Ada", "Still here.");
  await idle(it, ada);
  const sent = mock.seen.filter((s) => s.url.startsWith("/v1/messages") && s.body.stream);
  assert.equal(sent[0].headers.authorization, "Bearer sk-ant-update-check-0001");
  assert.match(JSON.stringify(sent[0].body.messages), /Start the notes\./);
  assert.match(JSON.stringify(sent[0].body), /Ben likes short notes\./);
  assert.ok(sent[0].body.tools.some((t) => /shout/.test(t.name)), "the MCP tool is gone");
  assert.match(JSON.stringify(sent[1].body.messages), /plum/);
  assert.match(JSON.stringify(sent[3].body.messages), /notes\/two\.md\\n1: second/);

  const folder = before.agents.find((a) => a.id === ada).folder;
  const { changes } = await it.api("GET", `/api/agents/${ada}/changes`);
  const one = changes.find((c) => JSON.stringify(c).includes("one.md"));
  await it.api("POST", `/api/agents/${ada}/undo`, { change: one.id });
  assert.ok(!fs.existsSync(path.join(folder, "notes", "one.md")), "undo of an old change didn't work");

  const shop = before.projects.find((p) => p.name === "Shop").id;
  mock.queue.cgBy.Bo = [say("user", "Still open.")];
  await it.api("POST", "/api/chat", { to: "Bo", text: "Still open?", project: shop });
  await replied(it, "Bo", "Still open.");
  tgCalls.length = 0;
  await until(() => tgCalls.some((u) => u.includes("123:update-check-0006")), 10000);
  assert.deepEqual(it.errors, []);
  await it.app.close();
  console.log(`${FROM} to ${TO} (${KIND}, ${choice}) ok`);
} catch (err) {
  console.error(err);
  screen("failed");
  await it?.page.screenshot({ path: path.join(shots, "failed.png"), timeout: 5000 }).catch(() => {});
  if (!mac) console.log("updater notes:", await Promise.race([it?.app.evaluate(() => globalThis.trouble).catch(() => "closed"), wait(5000)]));
  await Promise.race([it?.app.close().catch(() => {}), wait(5000)]);
  process.exit(1);
}
process.exit(0);
