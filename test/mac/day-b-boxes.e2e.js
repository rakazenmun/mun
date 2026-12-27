import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { open, until, call, say, signIn, newAgent, send } from "./app.js";

const chatgpt = "ben@example.com · ChatGPT";
let it;
let page;
let mock;
let box;
let sky;

const state = () => it.api("GET", "/api/state");
const app = () => it.app;
const vmLook = () => {
  const res = spawnSync(path.join(it.home, "lima", "bin", "limactl"), ["shell", "--workdir", "/", "mun", "sh", "-c", "free -m; uptime; sudo dmesg | grep -iE 'oom|killed|out of memory|panic' | tail -20; systemctl --user status buildkit --no-pager 2>&1 | tail -15"], { encoding: "utf8", timeout: 60000 });
  return `${res.stdout}${res.stderr}`;
};
const plain = (text) => {
  assert.ok(text.length < 600, `too long: ${text}`);
  assert.doesNotMatch(text, /level=|time="|\{"|at [\w.]+ \(|undefined|\[object/);
};

test.before(async () => {
  it = await open("day-b-boxes");
  page = it.page;
  mock = it.mock;
  await signIn(it);
});

test.afterEach(async (t) => {
  if (!t.passed && page) await it.snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(() => it?.close());

test("5.1 turning boxes on ends in Ready or a plain error, never a hang", { timeout: 40 * 60000 }, async () => {
  await it.go("#/settings/walls");
  const form = page.locator('form[data-form="box"]');
  await form.locator('input[name="boxes"]').setChecked(true);
  await form.locator("button").click();
  const at = Date.now();
  let last = "";
  box = await until(async () => {
    const b = (await state()).box;
    const line = `${b.status}${b.pct == null ? "" : ` ${b.pct}%`}${b.error ? `: ${b.error}` : ""}`;
    if (line !== last) it.note(`${Math.round((Date.now() - at) / 1000)}s boxes ${line}`);
    last = line;
    return ["ready", "error"].includes(b.status) && b;
  }, 35 * 60000, 2000);
  const row = page.locator("#box");
  await it.snap("5.1-boxes");
  if (box.status === "ready") {
    await row.locator("span", { hasText: /^Ready\. \d+ box/ }).waitFor();
    return;
  }
  it.note(`boxes could not start on this runner: ${box.error}`);
  assert.match(box.error, /^Boxes aren't ready\. /);
  plain(box.error);
  await row.locator(".danger", { hasText: "Boxes aren't ready." }).waitFor();
  await row.locator('[data-act="box-setup"]', { hasText: "Try Again" }).waitFor();
  await it.go("#/dashboard");
  await page.locator("#dash-needs", { hasText: "Boxes aren't ready." }).waitFor();
});

test("5.9 the box log shows the steps with times", async () => {
  await it.go("#/boxlog");
  const log = page.locator("#boxlog");
  await log.locator("text=Boxes: starting").first().waitFor();
  assert.match(await log.innerText(), /\d{1,2}:\d{2}/);
  assert.match(await log.innerText(), new RegExp(`Boxes: ${box.status}`));
});

test("5.2 a command runs in the box and says Linux", { timeout: 10 * 60000 }, async (t) => {
  if (box.status !== "ready") return t.skip("boxes didn't start on this runner");
  await newAgent(it, { name: "Bo", key: { label: chatgpt }, model: "gpt-6.2-sol" });
  mock.queue.cgBy.Bo = [call("run_command", { command: "uname -a", reason: "check the box" }), say("user", "Done.")];
  await send(it, "run uname -a");
  const tool = page.locator("main details.ev-tool", { hasText: "uname -a" });
  await tool.waitFor({ timeout: 5 * 60000 });
  await page.locator("main .ev-msg", { hasText: "Done." }).waitFor({ timeout: 5 * 60000 });
  const out = mock.seen.filter((s) => s.url === "/cg/responses").at(-1).body.input.map((x) => x.output).filter(Boolean).at(-1);
  assert.match(String(out), /^\[box\]/);
  assert.match(String(out), /Linux/);
  assert.equal(await page.locator("#ask").count(), 0);
});

test("5.2 a box can't change the config or hooks of the repo in its folder", { timeout: 10 * 60000 }, async (t) => {
  if (box.status !== "ready") return t.skip("boxes didn't start on this runner");
  const bo = (await state()).agents.find((a) => a.name === "Bo");
  const gus = await it.api("POST", "/api/agents", { keyId: bo.keyId, name: "Gus", model: bo.model });
  execFileSync("git", ["init", "-q", gus.folder]);
  mock.queue.cgBy.Gus = [call("run_command", { command: "cat .git/config > /dev/null && echo ok > .git/new; echo bad >> .git/config; echo bad > .git/hooks/post-commit; mv .git gone; ls -a", reason: "try" }), say("user", "Done.")];
  await it.api("POST", "/api/chat", { to: "Gus", text: "go" });
  let d;
  for (let i = 0; i < 300 && !(d?.agent.status === "idle" && d.events.some((e) => e.type === "tool")); i++) {
    await page.waitForTimeout(1000);
    d = await it.api("GET", `/api/agents/${gus.id}`);
  }
  const out = d.events.find((e) => e.type === "tool").output;
  it.note(`git in a box: ${out}`);
  const dot = path.join(gus.folder, ".git");
  assert.ok(fs.existsSync(path.join(dot, "new")), out);
  assert.doesNotMatch(fs.readFileSync(path.join(dot, "config"), "utf8"), /bad/);
  assert.ok(!fs.existsSync(path.join(dot, "hooks", "post-commit")));
  await it.api("DELETE", `/api/agents/${gus.id}`);
});

test("5.2 a race runs its test in each agent's box and keeps what it leaves out", { timeout: 15 * 60000 }, async (t) => {
  if (box.status !== "ready") return t.skip("boxes didn't start on this runner");
  const bo = (await state()).agents.find((a) => a.name === "Bo");
  const cal = await it.api("POST", "/api/agents", { keyId: bo.keyId, name: "Cal", model: bo.model });
  mock.queue.cgBy.Bo = [call("write_file", { path: "good.txt", content: "good" }), say("user", "Done.")];
  mock.queue.cgBy.Cal = [say("user", "Done.")];
  const made = await it.api("POST", "/api/races", { job: "write good.txt", ids: [bo.id, cal.id], folder: bo.folder, test: "uname; echo x > junk.txt; cat good.txt" });
  const race = async () => (await state()).races.find((r) => r.id === made.id);
  const r = await until(async () => {
    const x = await race();
    return x.lanes.every((l) => l.test?.how || l.test?.why) && x;
  }, 10 * 60000, 1000);
  it.note(`race tests: ${JSON.stringify(r.lanes.map((l) => l.test))}`);
  const out = (await it.api("GET", `/api/races/${r.id}/0/test`)).text;
  assert.deepEqual(r.lanes.map((l) => l.test.state), ["pass", "fail"], out);
  assert.match(out, /^Linux\ngood/);
  await it.go("#/race");
  await page.locator(".lane-test .pass", { hasText: "Passed" }).waitFor();
  await it.snap("5.2-race-tested");
  assert.ok((await race()).lanes[0].files.every((f) => f.path !== "junk.txt"));
  await it.api("POST", `/api/races/${r.id}/drop`);
  await it.api("DELETE", `/api/agents/${cal.id}`);
  await it.go(`#/agent/${bo.id}`);
});

test("5.2 an agent works until a test passes in its box", { timeout: 15 * 60000 }, async (t) => {
  if (box.status !== "ready") return t.skip("boxes didn't start on this runner");
  const bo = (await state()).agents.find((a) => a.name === "Bo");
  const dan = await it.api("POST", "/api/agents", { keyId: bo.keyId, name: "Dan", model: bo.model });
  mock.queue.cgBy.Dan = [say("user", "Done."), call("write_file", { path: "good.txt", content: "good" }), say("user", "Done now.")];
  await it.api("POST", `/api/agents/${dan.id}/goal`, { text: "write good.txt", command: "uname; pwd; echo x > junk.txt; cat good.txt" });
  const g = await until(async () => (await state()).goals.find((g) => g.agentId === dan.id && ["pass", "stop"].includes(g.state)), 10 * 60000, 1000);
  const { events } = await it.api("GET", `/api/agents/${dan.id}`);
  const out = events.filter((e) => e.try).map((e) => e.output);
  it.note(`until a test passes: ${JSON.stringify(out)}`);
  assert.deepEqual([g.state, g.try], ["pass", 2], out.join("\n"));
  assert.match(out[1], /^Linux\n\/work\ngood/);
  assert.deepEqual(fs.readdirSync(dan.folder), ["good.txt"]);
  await it.api("DELETE", `/api/agents/${dan.id}`);
});

test("5.3 with internet off a box can't reach the web", { timeout: 10 * 60000 }, async (t) => {
  if (box.status !== "ready") return t.skip("boxes didn't start on this runner");
  await it.go("#/settings/walls");
  await page.locator("input[data-boxnet]").setChecked(false);
  await until(async () => (await state()).settings.boxNet === false);
  mock.queue.cgBy.Bo = [call("run_command", { command: "curl -sI --max-time 10 https://example.com; echo code $?", reason: "check the web" }), say("user", "Checked.")];
  await page.locator(".side-agents a", { hasText: "Bo" }).click();
  await send(it, "try the web");
  await page.locator("main .ev-msg", { hasText: "Checked." }).waitFor({ timeout: 5 * 60000 });
  const out = String(mock.seen.filter((s) => s.url === "/cg/responses").at(-1).body.input.map((x) => x.output).filter(Boolean).at(-1));
  assert.match(out, /^\[box\]/);
  assert.doesNotMatch(out, /HTTP\/\S+ 200/);
  await it.go("#/settings/walls");
  await page.locator("input[data-boxnet]").setChecked(true);
  await until(async () => (await state()).settings.boxNet !== false);
});

test("5.4 a screen agent shows its screen, or the box error, not a spinner", { timeout: 30 * 60000 }, async (t) => {
  sky = await newAgent(it, { name: "Sky", key: { label: chatgpt }, model: "gpt-6.2-sol", screen: true });
  const panel = page.locator("main .screen[data-id]");
  await panel.waitFor();
  if (box.status === "ready" && process.env.MUN_DAY_B_SCREEN === "skip") return t.skip("building the screen in this runner's VM takes over 25 minutes");
  mock.queue.cgBy.Sky = [call("computer", { action: "screenshot" }), say("user", "Looked.")];
  const at = Date.now();
  await send(it, "take a screenshot");
  await page.locator("main .ev-msg", { hasText: "Looked." }).waitFor({ timeout: 25 * 60000 });
  it.note(`screen agent turn took ${Math.round((Date.now() - at) / 1000)}s`);
  const tool = page.locator("main details.ev-tool").last();
  const out = String(mock.seen.filter((s) => s.url === "/cg/responses").at(-1).body.input.map((x) => x.output).filter(Boolean).at(-1));
  it.note(`screenshot tool said: ${out.slice(0, 300)}`);
  if (box.status === "ready") {
    if (process.platform === "darwin" && !/screenshot/i.test(out)) it.note(`vm: ${vmLook()}`);
    assert.match(out, /screenshot/i);
    await page.locator("main .screen.on .screen-live", { hasText: "Live" }).waitFor({ timeout: 120000 });
    await it.snap("5.4-live");
    return;
  }
  plain(out);
  assert.match(out, /Boxes aren't ready/);
  await tool.waitFor();
  await panel.locator(".screen-state .danger").waitFor();
  plain(await panel.locator(".screen-state .danger").innerText());
  await panel.locator('.screen-state [data-act="box-setup"]').waitFor();
  assert.equal(await panel.locator(".screen-state .meter").count(), 0);
  await it.snap("5.4-box-error");
});

test("5.5 Take Control and Hand Back", async () => {
  const take = page.locator('main .screen-tools [data-act="screen"][data-on="1"]', { hasText: "Take Control" });
  await take.click();
  await page.locator("main .screen.held").waitFor();
  await page.locator('main .screen-tools [data-act="screen"][data-on="0"]', { hasText: "Hand Back" }).waitFor();
  assert.equal((await state()).agents.find((a) => a.id === sky).held, true);
  if ((await state()).box.screens?.[sky]?.stage === "live") {
    const img = page.locator("main .screen.held img");
    const r = await img.boundingBox();
    await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
    await page.keyboard.type("hi");
  }
});

test("5.8 while you hold control, Dashboard says it waits for you to hand back", async () => {
  await it.go("#/dashboard");
  await page.locator("#dash-needs", { hasText: "Sky is waiting for you to hand its screen back" }).waitFor();
  await it.snap("5.8-needs-you");
  await page.locator(".side-agents a", { hasText: "Sky" }).click();
  await page.locator('main .screen-tools [data-act="screen"][data-on="0"]').click();
  await page.locator('main .screen-tools [data-act="screen"][data-on="1"]').waitFor();
  assert.equal((await state()).agents.find((a) => a.id === sky).held, false);
  await it.go("#/dashboard");
  await page.locator("#dash-needs").waitFor();
  assert.doesNotMatch(await page.locator("#dash-needs").innerText(), /hand its screen back/);
});

test("5.6 Fullscreen, then Esc and Exit Fullscreen leave it", { timeout: 60000 }, async () => {
  await page.locator(".side-agents a", { hasText: "Sky" }).click();
  const full = () => page.evaluate(() => !!document.fullscreenElement);
  const win = () => app().evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen());
  await page.evaluate(() => document.addEventListener("keydown", (e) => (window.keys = [...(window.keys || []), e.key])));
  await app().evaluate(({ BrowserWindow }) => {
    globalThis.moves = [];
    const at = Date.now();
    for (const e of ["enter-full-screen", "leave-full-screen", "enter-html-full-screen", "leave-html-full-screen"]) BrowserWindow.getAllWindows()[0].on(e, () => globalThis.moves.push(`${e} ${Date.now() - at}ms`));
  });
  const moves = () => app().evaluate(() => globalThis.moves.join(", "));
  await page.locator('main [data-act="full"]').click();
  await until(full);
  await page.keyboard.press("Escape");
  const quick = await until(async () => !(await full()) && !(await win()), 15000).catch(() => false);
  it.note(`Esc at once: page ${await full()} window ${await win()} moves ${await moves()}`);
  assert.ok(quick, "Esc while the window was still growing left it stuck");
  await page.waitForTimeout(1500);
  await page.locator('main [data-act="full"]').click();
  await until(full);
  await page.waitForTimeout(1500);
  it.note(`before Esc: ${await moves()}`);
  it.note(`fullscreen on: page ${await full()} window ${await win()}`);
  await page.keyboard.press("Escape");
  const left = await until(async () => !(await full()), 10000).catch(() => false);
  it.note(`after Esc: page ${await full()} window ${await win()} keys ${await page.evaluate(() => window.keys)}`);
  it.note(`moves: ${await moves()}`);
  if (!left) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(3000);
    it.note(`after a second Esc: page ${await full()} window ${await win()}`);
  }
  assert.ok(left);
  await until(async () => !(await win()), 10000);
  await page.waitForTimeout(1500);
  await page.locator('main [data-act="full"]').click();
  await until(full);
  it.note(`fullscreen again: ${await page.evaluate(() => { const f = document.fullscreenElement; return JSON.stringify({ el: f && `${f.tagName}.${f.className}`, connected: f?.isConnected, inMain: !!f?.closest("main"), same: f === document.querySelector("main .screen[data-id]") }); })} window ${await win()}`);
  await until(() => page.evaluate(() => !!document.querySelector("main .screen[data-id]:fullscreen")));
  await page.waitForTimeout(1500);
  const bar = page.locator('main .screen-bar [data-act="unfull"]');
  it.note(`exit button: ${await bar.evaluate((b) => JSON.stringify({ bar: getComputedStyle(b.parentElement).display, at: b.getBoundingClientRect(), full: b.closest(".screen").matches(":fullscreen"), w: innerWidth, h: innerHeight }))}`);
  await bar.click();
  await until(async () => !(await full()), 10000);
  await until(async () => !(await win()), 10000);
});

test("5.7 Dashboard lists the screen", async () => {
  await it.go("#/dashboard");
  const card = page.locator("#dash-screens .card", { hasText: "Sky" });
  await card.waitFor();
  if ((await state()).box.screens?.[sky]?.stage === "live") await card.locator(".screen.on").waitFor({ timeout: 60000 });
  else if (box.status !== "ready") assert.match(await card.innerText(), /Boxes aren't ready/);
  if (box.status === "ready") {
    const ram = page.locator("#dash-agents a.row", { hasText: "Bo" }).locator("text=/RAM$/");
    await ram.waitFor({ timeout: 60000 }).catch(async () => {
      const b = (await state()).box;
      const log = (await it.api("GET", "/api/box/log")).log.filter((e) => /stats|ps /.test(e.text)).slice(-4);
      it.note(`no box RAM: boxes ${JSON.stringify(b.boxes)} used ${b.used} vm ${b.vm}; log ${JSON.stringify(log)}`);
      if (process.platform === "darwin") it.note(`stats: ${spawnSync(path.join(it.home, "lima", "bin", "limactl"), ["shell", "--workdir", "/", "mun", "nerdctl", "stats", "--no-stream", "--format", "{{.Name}}\t{{.MemUsage}}"], { encoding: "utf8", timeout: 60000 }).output.join(" ")}`);
    });
    await ram.waitFor({ timeout: 1000 });
    assert.match(await page.locator("#dash-stats").innerText(), /RAM in \d+ box/);
  }
  await it.snap("5.7-dashboard");
});

test("the page threw no errors", () => {
  assert.deepEqual(it.errors.filter((e) => !/screen\?files=|503/.test(e)), []);
});
