import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";
import { own, watched } from "../e2e/launch.js";
import { mockServer } from "../mock.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const win = process.platform === "win32";
const keep = process.env.MUN_DAY12_HOME;
const home = keep || fs.mkdtempSync(path.join(os.tmpdir(), "mun-day-12-"));
const again = fs.existsSync(path.join(home, "agents.json"));
const shots = process.env.MUN_E2E_SHOTS;
const scope = "chatgpt.tokens.use.direct email offline_access openid profile resource.invoke";
const errors = [];
const log = [];
let mock;
let tg;
let app;
let page;
let ada;
let n = 0;

const tgQueue = [];
const tgSent = [];

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `day-12-${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

async function go(hash) {
  await page.evaluate((h) => (location.hash = h), hash);
}

const done = (output) => ({ type: "response.completed", response: { id: "r", status: "completed", output, usage: { input_tokens: 50, output_tokens: 5 } } });

function call(name, args, thought) {
  n++;
  const out = [{ type: "response.output_item.added" }];
  if (thought) out.push({ type: "response.reasoning_summary_text.delta", delta: thought });
  out.push(done([{ type: "reasoning", id: `rs_${n}`, summary: [], encrypted_content: "enc" }, { type: "function_call", id: `fc_${n}`, call_id: `c${n}`, namespace: "mun", name, arguments: JSON.stringify(args), status: "completed" }]));
  return out;
}

const say = (to, text) => call("send_message", { to, text });

async function until(check, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("timed out");
}

function lastOutput() {
  const body = mock.seen.filter((s) => s.url === "/cg/responses").at(-1).body;
  return body.input.filter((i) => i.type === "function_call_output").map((i) => (typeof i.output === "string" ? i.output : JSON.stringify(i.output))).at(-1) || "";
}

async function tell(text) {
  await page.locator(".composer textarea").fill(text);
  await page.locator(".composer .send").click();
}

async function answer(choice, check) {
  const sheet = page.frameLocator("#ask").locator(".sheet");
  await sheet.locator('[data-act="answer"]').first().waitFor();
  if (check) await check(sheet);
  await sheet.locator(`[data-act="answer"][data-c="${choice}"]`).click();
  await sheet.waitFor({ state: "hidden" });
}

async function command(cmd, reply) {
  mock.queue.cgBy.Ada = [call("run_command", { command: cmd, reason: "check the shell" }), say("user", reply)];
  await tell(`run ${cmd}`);
  await answer("once", async (sheet) => assert.equal((await sheet.locator("dd.mono").first().evaluate((el) => el.firstChild.textContent)).trim(), cmd));
  await page.locator("main .ev-msg", { hasText: reply }).waitFor();
  const out = lastOutput();
  log.push(`${cmd}\n${out}`);
  return out;
}

function fakeTelegram() {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      const ok = (result) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, result }));
      const m = req.url.split("/").pop();
      if (m === "getMe") return ok({ username: "mun_bot" });
      if (m === "getUpdates") return ok(tgQueue.splice(0));
      if (m === "sendMessage") {
        tgSent.push(body.text);
        return ok({ message_id: tgSent.length });
      }
      ok(true);
    });
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

test.before(async () => {
  mock = await mockServer();
  tg = await fakeTelegram();
  const exe = process.env.MUN_APP;
  app = watched(await _electron.launch({
    ...(exe ? { executablePath: exe, args: [own({ MUN_HOME: home })] } : { cwd: root, args: [".", ...(process.platform === "linux" ? ["--no-sandbox"] : []), own({ MUN_HOME: home })] }),
    env: { ...process.env, MUN_TEST_QUIT: "stop", MUN_HOME: home, MUN_CHATGPT_AUTH: mock.url, MUN_CHATGPT_URL: mock.url + "/cg", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_TELEGRAM_API: `http://127.0.0.1:${tg.address().port}/tg`, MUN_BRIDGE_WAIT: "0" },
    timeout: 60000,
  }), home);
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/\/screen\b/.test(m.location().url) && errors.push(m.text()));
  await page.waitForLoadState("domcontentloaded");
});

test.afterEach(async (t) => {
  if (t.passed || !page) return;
  await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  if (log.length) console.log(log.join("\n\n---\n\n"));
  await app?.close();
  mock?.server.close();
  tg?.close();
  if (!keep) fs.rmSync(home, { recursive: true, force: true });
});

test("12.9 a second start keeps the keys and agents from the first", { skip: !again && "first start" }, async () => {
  await go("#/agents");
  await page.locator(".grid .card", { hasText: "Ada" }).waitFor();
  await go("#/keys");
  await page.locator("section.group", { hasText: "ben@example.com" }).waitFor();
  await snap("12.9-kept");
});

test("12.1 mun opens and runs the build we meant", { skip: again && "second start" }, async () => {
  const where = await app.evaluate(({ app }) => ({ packed: app.isPackaged, exe: app.getPath("exe"), version: app.getVersion() }));
  if (process.env.MUN_APP) {
    assert.ok(where.packed);
    assert.equal(where.exe.toLowerCase(), process.env.MUN_APP.toLowerCase());
  }
  assert.equal(where.version, process.env.MUN_VERSION || JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version);
  await page.locator(".empty h2", { hasText: "No agents yet" }).waitFor();
});

test("12.2 sign in with ChatGPT, then Ada writes a file in a subfolder", { skip: again && "second start" }, async () => {
  await app.evaluate(({ shell }) => {
    globalThis.opened = [];
    shell.openExternal = async (u) => void globalThis.opened.push(u);
  });
  await go("#/keys");
  await page.locator('button[data-act="chatgpt"]', { hasText: "Sign in with ChatGPT" }).click();
  const url = await until(() => app.evaluate(() => globalThis.opened[0]));
  const q = new URL(url).searchParams;
  mock.queue.siwc = { nonce: q.get("nonce"), scope };
  assert.equal((await fetch(`${q.get("redirect_uri")}?code=abc&scope=${encodeURIComponent(scope)}&state=${q.get("state")}&client_id=oaiapp_test`)).status, 200);
  await page.locator("section.group", { hasText: "ben@example.com" }).waitFor();

  await go("#/agents");
  const quick = page.locator('form.quick[data-form="try"]');
  await quick.locator('select[name="keyId"]').selectOption({ label: "ben@example.com · ChatGPT" });
  await quick.locator("button.blue").click();
  await page.waitForURL(/#\/agent\/\w+$/);
  ada = page.url().split("/").at(-1);

  const rel = win ? "notes\\hello.txt" : "notes/hello.txt";
  mock.queue.cgBy.Ada = [call("write_file", { path: rel, content: "hi" }), say("user", "Made notes/hello.txt.")];
  await tell("make notes/hello.txt that says hi");
  const tool = page.locator("main details.ev-tool", { hasText: "hello.txt" });
  await tool.waitFor();
  assert.equal((await tool.locator(".what").innerText()).trim(), path.join("notes", "hello.txt"));
  await page.locator("main .ev-msg", { hasText: "Made notes/hello.txt" }).waitFor();
  const folder = JSON.parse(fs.readFileSync(path.join(home, "agents.json"), "utf8")).find((a) => a.name === "Ada").folder;
  assert.equal(fs.readFileSync(path.join(folder, "notes", "hello.txt"), "utf8"), "hi");
  const files = page.locator("#files");
  await files.locator("div", { hasText: /^notes\/$/ }).waitFor();
  const entry = files.locator("div", { hasText: /^hello\.txt(Download)?(Open)?$/ });
  await entry.waitFor();
  assert.equal(await entry.evaluate((el) => el.style.paddingLeft), "14px");

  const full = path.join(folder, "notes", "full.txt");
  mock.queue.cgBy.Ada = [call("write_file", { path: full, content: "full" }), say("user", "Wrote it by its full path.")];
  await tell("write full.txt by its full path");
  await page.locator("main .ev-msg", { hasText: "Wrote it by its full path." }).waitFor();
  assert.equal((await page.locator("main details.ev-tool", { hasText: "full.txt" }).locator(".what").innerText()).trim(), path.join("notes", "full.txt"));
  assert.equal(fs.readFileSync(full, "utf8"), "full");
  await snap("12.2-subfolder");
});

test("12.3 a file outside asks with its Windows path, and Allow Always stops the next ask", { skip: again && "second start" }, async () => {
  const dir = path.join(win ? path.join(os.homedir(), "Desktop") : os.tmpdir(), `mun day12 ${process.pid}`);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "x.txt");
  fs.writeFileSync(file, "outside text");
  try {
    mock.queue.cgBy.Ada = [call("read_file", { path: file, reason: "read your note" }), say("user", "Read it once.")];
    await tell("read x.txt on the desktop");
    await answer("always", async (sheet) => {
      assert.equal((await sheet.locator("dd.mono").first().innerText()).trim(), file);
      await snap("12.3-ask");
    });
    await page.locator("main .ev-msg", { hasText: "Read it once." }).waitFor();
    assert.match(lastOutput(), /outside text/);

    const other = win ? file.replace(/\\/g, "/").toLowerCase() : file;
    mock.queue.cgBy.Ada = [call("read_file", { path: other, reason: "read it again" }), say("user", "Read it again.")];
    await tell("read it again");
    await page.locator("main .ev-msg", { hasText: "Read it again." }).waitFor();
    assert.match(lastOutput(), /outside text/);
    assert.equal(await page.locator("#ask").count(), 0);
    await page.locator("#rules", { hasText: path.basename(dir) }).waitFor();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("12.4 with boxes off a command asks, then runs in cmd, and PowerShell works too", { skip: again && "second start" }, async () => {
  if (!win) {
    assert.match(await command("echo hi from sh", "Ran it."), /hi from sh/);
    return;
  }
  const out = await command("ver", "Ran ver.");
  assert.match(out, /^\[host\]/);
  assert.match(out, /Microsoft Windows/);
  assert.match(await command('powershell -NoProfile -Command "Write-Output (\'ps \' + $PSVersionTable.PSVersion.Major)"', "Ran PowerShell."), /ps \d/);
  assert.match(await command("pwsh -NoProfile -Command \"Get-ChildItem -Name\"", "Ran pwsh."), /notes/);
  assert.match(await command('node -e "console.log(require(\'os\').tmpdir())"', "Ran node."), /exit code 0/);
  assert.match(await command("echo hi> made.txt && type made.txt", "Made a file."), /hi/);
  await snap("12.4-commands");
});

test("12.5 turning boxes on sets them up or says plainly what to do", { skip: again ? "second start" : process.env.MUN_DAY12_BOXES !== "1" && "set MUN_DAY12_BOXES=1 to try boxes", timeout: 600000 }, async () => {
  await go("#/settings/walls");
  const form = page.locator('form[data-form="box"]');
  await form.locator('input[name="boxes"]').setChecked(true);
  await form.locator("button").click();
  const state = await until(async () => {
    const b = await page.evaluate(async () => {
      const k = document.querySelector('meta[name="mun-token"]').content;
      return (await (await fetch("/api/state", { headers: { "x-mun-token": k } })).json()).box;
    });
    return ["ready", "error"].includes(b?.status) && b;
  }, 540000).catch(() => null);
  await snap("12.5-boxes");
  log.push(`boxes: ${JSON.stringify(state)}`);
  assert.ok(state, "boxes were still setting up after 9 minutes");
  if (state.status === "error") assert.match(state.error, /^Boxes aren't ready\./);
});

const boxes = () => page.evaluate(async () => {
  const k = document.querySelector('meta[name="mun-token"]').content;
  return (await (await fetch("/api/state", { headers: { "x-mun-token": k } })).json()).box;
});

test("12.6 uname -a in a box says Linux", { skip: again ? "second start" : process.env.MUN_DAY12_BOXES !== "1" && "set MUN_DAY12_BOXES=1 to try boxes", timeout: 600000 }, async (t) => {
  if ((await boxes()).status !== "ready") return t.skip("boxes aren't ready on this runner");
  await go(`#/agent/${ada}`);
  mock.queue.cgBy.Ada = [call("run_command", { command: "uname -a", reason: "check the box" }), say("user", "Ran uname in the box.")];
  await tell("run uname -a");
  await page.locator("main .ev-msg", { hasText: "Ran uname in the box." }).waitFor({ timeout: 540000 });
  const out = lastOutput();
  log.push(`uname -a\n${out}`);
  assert.match(out, /^\[box\]/);
  assert.match(out, /Linux/);
  const cmd = `echo "home=$HOME at $(pwd)"; echo 'a  b' "c\\"d"`;
  mock.queue.cgBy.Ada = [call("run_command", { command: cmd, reason: "check quoting in the box" }), say("user", "Checked quoting in the box.")];
  await tell("check quoting in the box");
  await page.locator("main .ev-msg", { hasText: "Checked quoting in the box." }).waitFor({ timeout: 120000 });
  const said = lastOutput();
  log.push(`${cmd}\n${said}`);
  assert.match(said, /home=\/work at \/work/);
  assert.match(said, /a {2}b c"d/);
});

test("12.6 a box can't change the config or hooks of the repo in its folder", { skip: again ? "second start" : process.env.MUN_DAY12_BOXES !== "1" && "set MUN_DAY12_BOXES=1 to try boxes", timeout: 600000 }, async (t) => {
  if ((await boxes()).status !== "ready") return t.skip("boxes aren't ready on this runner");
  const api = (method, url, body) => page.evaluate(async ([method, url, body]) => {
    const k = document.querySelector('meta[name="mun-token"]').content;
    return (await fetch(url, { method, headers: { "x-mun-token": k, "content-type": "application/json" }, body: body && JSON.stringify(body) })).json();
  }, [method, url, body]);
  const me = (await api("GET", "/api/state")).agents.find((a) => a.id === ada);
  const gus = await api("POST", "/api/agents", { keyId: me.keyId, name: "Gus", model: me.model });
  execFileSync("git", ["init", "-q", gus.folder]);
  mock.queue.cgBy.Gus = [call("run_command", { command: "cat .git/config > /dev/null && echo ok > .git/new; echo bad >> .git/config; echo bad > .git/hooks/post-commit; mv .git gone; ls -a", reason: "try" }), say("user", "Done.")];
  await api("POST", "/api/chat", { to: "Gus", text: "go" });
  let d;
  for (let i = 0; i < 300 && !(d?.agent.status === "idle" && d.events.some((e) => e.type === "tool")); i++) {
    await page.waitForTimeout(1000);
    d = await api("GET", `/api/agents/${gus.id}`);
  }
  const out = d.events.find((e) => e.type === "tool").output;
  log.push(`git in a box\n${out}`);
  const dot = path.join(gus.folder, ".git");
  assert.ok(fs.existsSync(path.join(dot, "new")), out);
  assert.doesNotMatch(fs.readFileSync(path.join(dot, "config"), "utf8"), /bad/);
  assert.ok(!fs.existsSync(path.join(dot, "hooks", "post-commit")));
  await api("DELETE", `/api/agents/${gus.id}`);
});

test("12.6 a race runs its test in each agent's box", { skip: again ? "second start" : process.env.MUN_DAY12_BOXES !== "1" && "set MUN_DAY12_BOXES=1 to try boxes", timeout: 600000 }, async (t) => {
  if ((await boxes()).status !== "ready") return t.skip("boxes aren't ready on this runner");
  const api = (method, url, body) => page.evaluate(async ([method, url, body]) => {
    const k = document.querySelector('meta[name="mun-token"]').content;
    return (await fetch(url, { method, headers: { "x-mun-token": k, "content-type": "application/json" }, body: body && JSON.stringify(body) })).json();
  }, [method, url, body]);
  const me = (await api("GET", "/api/state")).agents.find((a) => a.id === ada);
  const cal = await api("POST", "/api/agents", { keyId: me.keyId, name: "Cal", model: me.model });
  mock.queue.cgBy.Ada = [call("write_file", { path: "good.txt", content: "good" }), say("user", "Done.")];
  mock.queue.cgBy.Cal = [say("user", "Done.")];
  const made = await api("POST", "/api/races", { job: "write good.txt", ids: [me.id, cal.id], folder: me.folder, test: "uname; echo x > junk.txt; cat good.txt" });
  let r;
  for (let i = 0; i < 500 && !r?.lanes.every((l) => l.test?.how || l.test?.why); i++) {
    await page.waitForTimeout(1000);
    r = (await api("GET", "/api/state")).races.find((x) => x.id === made.id);
  }
  const out = (await api("GET", `/api/races/${r.id}/0/test`)).text;
  log.push(`race test\n${JSON.stringify(r.lanes.map((l) => l.test))}\n${out}`);
  assert.deepEqual(r.lanes.map((l) => l.test.state), ["pass", "fail"]);
  assert.match(out, /^Linux\ngood/);
  assert.ok(r.lanes[0].files.every((f) => f.path !== "junk.txt"));
  await api("POST", `/api/races/${r.id}/drop`);
  await api("DELETE", `/api/agents/${cal.id}`);
});

test("12.7 a Screen agent shows its live screen, and Take Control, Hand Back and Fullscreen work", { skip: again ? "second start" : process.env.MUN_DAY12_BOXES !== "1" && "set MUN_DAY12_BOXES=1 to try boxes", timeout: 1500000 }, async (t) => {
  if ((await boxes()).status !== "ready") return t.skip("boxes aren't ready on this runner");
  await go("#/agents");
  await page.locator('.head [data-act="add-agent"]').click();
  const form = page.locator('#sheet form[data-form="agent"]');
  await form.locator('select[name="keyId"]').selectOption({ label: "ben@example.com · ChatGPT" });
  await form.locator('input[name="name"]').fill("Scr");
  await form.locator('input[name="model"]').fill("gpt-6.2-sol");
  await form.locator(".extra summary").click();
  await form.locator('input[name="screen"]').setChecked(true);
  await form.locator("button.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await page.locator(".side-agents", { hasText: "Scr" }).click();
  await page.locator("main h1", { hasText: "Scr" }).waitFor();
  const scr = page.url().split("/").at(-1);
  try {
    mock.queue.cgBy.Scr = [call("computer", { action: "screenshot" }), say("user", "I can see my desktop.")];
    await tell("take a screenshot of your desktop");
    const screen = page.locator(".screen[data-id]");
    await screen.waitFor();
    const end = Date.now() + 1400000;
    let was = "";
    while (!(await screen.evaluate((el) => el.classList.contains("on")))) {
      const b = await boxes();
      const now = `${b.status} ${JSON.stringify(b.screens || {})}`;
      if (now !== was) log.push(`screen: ${now}`);
      was = now;
      const s = b.screens?.[scr];
      if (s?.stage === "error" || b.status === "error") assert.fail(s?.error || b.error);
      assert.ok(Date.now() < end, `screen still at ${now}`);
      await new Promise((r) => setTimeout(r, 3000));
    }
    await until(() => screen.locator("img").evaluate((img) => img.naturalWidth > 0), 60000);
    await page.locator("main .ev-msg", { hasText: "I can see my desktop." }).waitFor({ timeout: 300000 });
    await snap("12.7-screen");
    await page.locator('.screen-tools [data-act="screen"][data-on="1"]').click();
    await page.locator(".screen.held").waitFor();
    await page.locator('.screen-tools [data-act="screen"][data-on="0"]').click();
    await page.locator(".screen.held").waitFor({ state: "detached" });
    await page.locator('.screen-tools [data-act="full"]').click();
    await until(() => page.evaluate(() => !!document.fullscreenElement));
    await page.evaluate(() => document.exitFullscreen());
    await until(() => page.evaluate(() => !document.fullscreenElement));
  } catch (err) {
    const journal = await page.evaluate(async () => {
      const k = document.querySelector('meta[name="mun-token"]').content;
      return (await (await fetch("/api/box/log", { headers: { "x-mun-token": k } })).json()).log;
    });
    console.log(journal.slice(-25).map((e) => `${e.kind}: ${e.text}\n${e.out}`).join("\n\n"));
    throw err;
  } finally {
    await page.evaluate(async (id) => {
      const k = document.querySelector('meta[name="mun-token"]').content;
      await fetch(`/api/agents/${id}`, { method: "DELETE", headers: { "x-mun-token": k } });
    }, scr);
  }
});

test("12.10 Ctrl+K opens the palette", { skip: again && "second start" }, async () => {
  await go(`#/agent/${ada}`);
  await page.locator("main h1", { hasText: "Ada" }).waitFor();
  await page.keyboard.press("Control+K");
  const sheet = page.locator("#sheet[data-pal]");
  await sheet.waitFor();
  await sheet.locator("#pal-q").waitFor();
  assert.match(await sheet.innerText(), /New Agent/);
  await snap("12.10-palette");
  await page.keyboard.press("Escape");
  await page.locator("#sheet").waitFor({ state: "hidden" });
});

test("12.11 Telegram pairs, and a phone message reaches Ada and her answer comes back", { skip: again && "second start" }, async () => {
  await go("#/settings/devices");
  await page.locator('[data-act="bridge"][data-kind="telegram"]').click();
  const form = page.locator('#sheet form[data-form="bridge"]');
  await form.locator('input[name="token"]').fill("123:abc");
  await form.locator("button.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  const row = page.locator("#bridge .row", { hasText: "Telegram" });
  const code = (await row.locator("b.mono").innerText()).replace("/start ", "").trim();
  tgQueue.push({ update_id: 1, message: { text: `/start ${code}`, from: { id: 7, username: "ben" }, chat: { id: 70, type: "private" } } });
  await row.locator(".muted", { hasText: "Talking to @ben through @mun_bot" }).waitFor();
  mock.queue.cgBy.Ada = [say("user", "Hello from Ada on Windows.")];
  tgQueue.push({ update_id: 2, message: { text: "hi from my phone", from: { id: 7, username: "ben" }, chat: { id: 70, type: "private" } } });
  await until(() => tgSent.some((t) => t.includes("Ada: Hello from Ada on Windows.")), 30000);
  await snap("12.11-telegram");
});

test("pages fill a maximized window and the chat scrolls after a long message opens", { skip: again ? "second start" : process.platform === "linux" && "needs a window manager to maximize" }, async () => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize());
  await until(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized()));
  await go(`#/agent/${ada}`);
  await page.locator("main h1", { hasText: "Ada" }).waitFor();
  mock.queue.cgBy.Ada = [say("user", "Got the long one.")];
  await tell(Array.from({ length: 80 }, (_, i) => `- line ${i} of a long message`).join("\n"));
  const more = page.locator('[data-act="more"]').last();
  await more.waitFor();
  await more.click();
  await page.locator("main .ev-msg", { hasText: "Got the long one." }).waitFor();
  const box = await page.evaluate(async () => {
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
    const m = document.querySelector("main");
    return { main: m.getBoundingClientRect(), inner: m.clientWidth, page: document.querySelector(".page").getBoundingClientRect(), screen: [screen.availWidth, screen.availHeight], window: [innerWidth, innerHeight] };
  });
  log.push(`maximized: ${JSON.stringify(box)}`);
  assert.ok(box.window[0] >= box.screen[0] - 40, `window is ${box.window[0]}px wide on a ${box.screen[0]}px screen`);
  assert.ok(Math.abs(box.page.width - Math.min(box.inner, 1800)) < 2, `page is ${box.page.width}px in ${box.inner}px`);
  await snap("layout-maximized");
  const start = await page.evaluate(() => {
    document.querySelector(".bubble.long.open").scrollIntoView({ block: "start" });
    return document.querySelector("main").scrollTop;
  });
  const r = await page.locator(".bubble.long.open").last().boundingBox();
  await page.mouse.move(r.x + r.width / 2, Math.min(r.y + 200, box.window[1] - 120));
  await page.mouse.wheel(0, 400);
  await page.waitForFunction((n) => document.querySelector("main").scrollTop > n, start, { timeout: 5000 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize());
});

test("the page threw no errors", () => {
  assert.deepEqual(errors, []);
});
