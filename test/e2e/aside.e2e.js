import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { launch } from "./launch.js";
import { mockServer } from "../mock.js";
import { mun, records } from "../term-run.js";

const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-aside-"));
const repo = path.join(home, "router");
const shots = process.env.MUN_E2E_SHOTS;
const mock = await mockServer();
const errors = [];
const id = {};
let app;
let page;
fs.writeFileSync(path.join(home, "keys.json"), JSON.stringify([{ id: "k1", provider: "anthropic", label: "Mine", secret: "made-up-key-1", added: 1 }]));
mock.queue.anthropic = { shift: () => [{ text: "Okay." }] };

const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: repo });
const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const res = await fetch(url, { method, headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: data && JSON.stringify(data) });
  return res.json();
}, [method, url, data]);
const state = () => api("GET", "/api/state");
const ask = () => page.frameLocator("#ask");
const live = () => ask().locator(".actions:not([inert])").waitFor();
const title = () => ask().locator("h2").textContent();
const none = async () => assert.equal(await page.locator("#ask").count(), 0);
const row = (name) => page.locator("#ask-rows button", { hasText: new RegExp(`^${name}`) });
const box = () => page.locator(".composer textarea");

async function until(check) {
  for (const end = Date.now() + 15000; Date.now() < end; await page.waitForTimeout(50)) {
    const out = await check();
    if (out) return out;
  }
  throw new Error("timed out");
}

const go = async (hash) => {
  await page.evaluate((h) => (location.hash = h), hash);
  await page.waitForTimeout(250);
};

async function wants(name, input = { command: "echo hi", reason: "to see" }, tool = "run_command") {
  const had = (await state()).requests.length;
  mock.queue.by[name] = [[{ tool, input }], [{ text: "Fine." }]];
  await api("POST", "/api/chat", { to: name, text: "go" });
  await until(async () => (await state()).requests.length > had);
  await page.waitForTimeout(150);
}

const told = async (name) => (await api("GET", `/api/agents/${(await state()).agents.find((a) => a.name === name).id}`)).events.filter((e) => e.type === "msg" && e.dir === "in" && e.from === "user").map((e) => e.text);

async function snap(name, frame) {
  const bad = [];
  for (const colorScheme of ["dark", "light"]) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.waitForTimeout(150);
    if (shots) {
      fs.mkdirSync(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, `aside-${name}-${colorScheme}.png`) });
    }
    const run = async (el, axe) => {
      const win = el.contentWindow || window;
      win.eval(axe);
      return (await win.axe.run(el.contentWindow ? undefined : el)).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)}`));
    };
    bad.push(...(await page.locator(frame ? "#ask" : "#asks").evaluate(run, axe)));
  }
  assert.deepEqual(bad, [], name);
}

test.before(async () => {
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(repo, "router.go"), "package router\n");
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-qm", "one");
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_PLUGINS_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("#version", { hasText: "mun" }).waitFor();
  for (const name of ["Ada", "Bo", "Cy"]) id[name] = (await api("POST", "/api/agents", { keyId: "k1", name, model: "claude-test", repo })).id;
});

test.afterEach(async () => {
  await until(async () => {
    const { requests, agents } = await state();
    for (const r of requests) await api("POST", `/api/requests/${r.id}`, { choice: "deny" });
    return !requests.length && agents.every((a) => a.status === "idle");
  });
  await page.locator("#asks").waitFor({ state: "hidden" });
});

test.after(async () => {
  await app?.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

test("an ask only comes up over the page of the agent that asks", async () => {
  await go("#/dashboard");
  await wants("Bo");
  for (const at of ["#/dashboard", "#/agents", "#/chat", "#/tasks", "#/settings", "#/rules", `#/agent/${id.Ada}`, `#/agent/${id.Ada}/changes`]) {
    await go(at);
    await none();
    assert.match(await row("Bo").textContent(), /^Bo\s*in router.*wants to run a commandecho hi$/, at);
  }
  await go("#/dashboard");
  await page.locator("#dash-needs", { hasText: "Bo wants to run a command" }).waitFor();
  await go(`#/agent/${id.Bo}`);
  assert.equal(await title(), "Bo wants to run a command");
  assert.match(await ask().locator("dl").textContent(), /AgentBo in router, branch mun\/bo/);
});

test("the list has a row for each agent, and a row opens that agent's ask over your page", async () => {
  await go(`#/agent/${id.Ada}`);
  await box().fill("half a thought");
  await wants("Bo");
  await wants("Cy", { command: "go vet . && go test ./...", reason: "check" });
  assert.equal(await page.locator("#req-pill").textContent(), "2 requests waiting");
  assert.equal(await page.locator("#ask-rows button").count(), 2);
  await snap("list");
  await row("Cy").click();
  await live();
  assert.equal(await title(), "Cy wants to run a command");
  await page.keyboard.type("because of this");
  assert.equal(await box().inputValue(), "half a thought");
  assert.equal(await page.locator("main h1 [data-agent]").textContent(), "Ada");
  await ask().locator('[data-c="deny"]').click();
  await page.locator("#ask").waitFor({ state: "detached" });
  assert.deepEqual((await state()).requests.map((r) => r.agent), ["Bo"]);
  await box().fill("");
});

test("Esc puts an ask off from the ask and from the message box, and never answers it", async () => {
  await go(`#/agent/${id.Ada}`);
  await box().focus();
  await page.keyboard.type("half a th");
  await wants("Ada");
  await live();
  await page.keyboard.press("Escape");
  await none();
  await page.keyboard.type("ought");
  assert.equal(await box().inputValue(), "half a thought");
  assert.equal((await state()).requests.length, 1);
  await go("#/chat");
  await go(`#/agent/${id.Ada}`);
  await none();
  await row("Ada").waitFor();
  await page.locator('#now [data-act="review"]', { hasText: "Answer" }).click();
  await live();
  await ask().getByLabel("If you deny, say why").fill("not yet");
  await page.keyboard.press("Escape");
  assert.equal(await ask().getByLabel("If you deny, say why").inputValue(), "not yet");
  await page.keyboard.press("Escape");
  await none();
  await page.locator("#ask-rows button").click();
  await live();
  await ask().locator('[data-act="ask-later"]').click();
  await none();
  await page.locator("#ask-rows button").click();
  await live();
  await page.mouse.click(600, await page.evaluate(() => innerHeight - 40));
  await none();
  assert.equal((await state()).requests.length, 1);
  assert.equal((await state()).agents.find((a) => a.name === "Ada").status, "waiting");
  await box().fill("");
});

test("the count goes through all of them, each one only after a while", async () => {
  await go(`#/agent/${id.Ada}`);
  await wants("Bo");
  await wants("Cy");
  await page.locator("#req-pill").click();
  await live();
  assert.equal(await title(), "Bo wants to run a command");
  const from = Date.now();
  await page.keyboard.press("ControlOrMeta+Enter");
  await until(async () => (await title()).startsWith("Cy"));
  // its buttons rest for a second, and a busy computer can take longer than that for four presses
  for (let i = 0; i < 4 && Date.now() - from < 700; i++) {
    await page.keyboard.press("ControlOrMeta+Enter");
    await page.waitForTimeout(120);
  }
  assert.deepEqual((await state()).requests.map((r) => r.agent), ["Cy"]);
  await live();
  await page.keyboard.press("ControlOrMeta+Enter");
  await page.locator("#ask").waitFor({ state: "detached" });
});

test("an ask can be answered in a terminal too, and then it's gone from both", async (t) => {
  const run = async (...args) => {
    const got = await mun(args, { cwd: repo, env: { MUN_HOME: home } }).done;
    assert.equal(got.code, 0, got.err);
    return got;
  };
  const waits = async () => records(await run("asks", "--json"));
  await go("#/dashboard");
  await wants("Bo");
  await wants("Cy");
  const [bo, cy] = await waits();
  assert.deepEqual([bo.agent, cy.agent], ["Bo", "Cy"]);
  await run("answer", bo.id, "allow");
  await row("Bo").waitFor({ state: "detached" });
  await none();
  assert.equal(await page.locator("#req-pill").textContent(), "1 request waiting");
  await page.locator("#dash-needs", { hasText: "Bo" }).waitFor({ state: "detached" });

  await go(`#/agent/${id.Cy}`);
  await live();
  await page.keyboard.press("Escape");
  await none();
  assert.deepEqual((await waits()).map((r) => r.id), [cy.id]);
  await run("answer", cy.id, "deny", "not now");
  await page.locator("#asks").waitFor({ state: "hidden" });

  await box().focus();
  await page.keyboard.type("half");
  await wants("Cy");
  await live();
  await run("answer", (await waits())[0].id, "allow");
  await page.locator("#ask").waitFor({ state: "detached" });
  await page.keyboard.type(" a line");
  assert.equal(await box().inputValue(), "half a line");
  await box().fill("");

  await go("#/chat");
  await wants("Bo");
  if (process.platform === "win32") return t.diagnostic("no Python terminal here");
  const job = mun(["answer"], { cwd: repo, env: { MUN_HOME: home }, rows: 40 });
  await job.sees(/Bo wants to run a command/);
  await row("Bo").click();
  await live();
  await ask().locator('[data-c="once"]').click();
  await page.locator("#asks").waitFor({ state: "hidden" });
  await job.sees(/Answered somewhere else/);
  assert.equal((await job.done).code, 0);
  assert.equal((await waits()).length, 0);
});

test("one agent that asks a lot keeps one row", async () => {
  await go("#/agents");
  mock.queue.by.Bo = [["a", "b", "c", "d"].map((x) => ({ tool: "fetch_url", input: { url: `https://${x}.example.com/`, reason: "x" } })), [{ text: "Fine." }]];
  await api("POST", "/api/chat", { to: "Bo", text: "go" });
  await wants("Cy");
  assert.equal(await page.locator("#ask-rows button").count(), 2);
  await row("Cy").waitFor();
});

test("tasks typed one after the other each go to their own agent", async () => {
  await go(`#/agent/${id.Ada}`);
  await wants("Ada");
  await live();
  await page.route("**/api/agents", async (r) => {
    if (r.request().method() === "POST") await page.waitForTimeout(400);
    await r.continue();
  });
  const tasks = ["fix the panic text", "write the readme", "add a test"];
  for (const t of tasks) {
    await page.keyboard.press("ControlOrMeta+n");
    await page.keyboard.type(t);
    await page.keyboard.press("Enter");
  }
  await until(async () => (await state()).agents.length === 6);
  const names = (await state()).agents.slice(3).map((a) => a.name);
  await until(async () => (await Promise.all(names.map(told))).every((l) => l.length));
  await page.waitForTimeout(600);
  await page.unroute("**/api/agents");
  assert.deepEqual((await Promise.all(names.map(told))).flat().sort(), [...tasks].sort());
  assert.deepEqual((await Promise.all(names.map(told))).map((l) => l.length), [1, 1, 1]);
  await page.locator("#sheet").waitFor({ state: "hidden" });
});

test("a task whose agent didn't start comes back", async () => {
  await go(`#/agent/${id.Ada}`);
  await page.route("**/api/agents", async (r) => {
    if (r.request().method() !== "POST") return r.continue();
    await page.waitForTimeout(400);
    await r.fulfill({ status: 400, json: { error: "That repo is gone." } });
  });
  await page.keyboard.press("ControlOrMeta+n");
  await page.keyboard.type("sort the routes");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.locator("#sheet .err", { hasText: "That repo is gone." }).waitFor();
  assert.equal(await page.locator('#sheet [name="task"]').inputValue(), "sort the routes");
  await page.unroute("**/api/agents");
  await page.keyboard.press("Escape");
});

test("a site can be allowed for every agent in the repo, and only when you tick it", async () => {
  const visit = (name) => wants(name, { url: "https://docs.example.com/", reason: "read" }, "fetch_url");
  await go(`#/agent/${id.Ada}`);
  await visit("Ada");
  await live();
  const tick = ask().getByLabel("Allow Always also lets every other agent in router go there, new ones too");
  assert.equal(await tick.isChecked(), false);
  await snap("site", true);
  await ask().locator('[data-c="always"]').click();
  await page.locator("#ask").waitFor({ state: "detached" });
  await go(`#/agent/${id.Bo}`);
  await visit("Bo");
  await live();
  await tick.check();
  await ask().locator('[data-c="always"]').click();
  await page.locator("#ask").waitFor({ state: "detached" });
  mock.queue.by.Cy = [[{ tool: "fetch_url", input: { url: "https://docs.example.com/", reason: "read" } }], [{ text: "Fine." }]];
  await api("POST", "/api/chat", { to: "Cy", text: "go" });
  await until(async () => !mock.queue.by.Cy.length);
  assert.deepEqual((await state()).requests, []);
  await go("#/rules");
  const card = page.locator("#allowed .card", { hasText: "Every agent" });
  await card.locator(".rule", { hasText: "docs.example.com" }).getByRole("button", { name: "Remove docs.example.com" }).click();
  await card.waitFor({ state: "detached" });
  await visit("Cy");
});

test("a theme that hides the list can't hide an ask", async () => {
  for (const css of ["#asks { display: none !important }", ".side { opacity: 0 }", "#req-pill { position: fixed; left: -900px }", ".shell { grid-template-columns: 0 1fr } .side { visibility: hidden }"]) {
    await go("#/dashboard");
    const tag = await page.addStyleTag({ content: css });
    await wants("Bo");
    await live();
    assert.equal(await title(), "Bo wants to run a command", css);
    await page.keyboard.press("Escape");
    await none();
    await tag.evaluate((el) => el.remove());
    await row("Bo").click();
    await live();
    await ask().locator('[data-c="deny"]').click();
    await page.locator("#asks").waitFor({ state: "hidden" });
    await until(async () => (await state()).agents.every((a) => a.status === "idle"));
  }
});

test("a project's notes and skills come as one question", async () => {
  const put = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), text);
  };
  put("AGENTS.md", `# Notes\n\nUse tabs.\n${"- One more tip.\n".repeat(40)}`);
  put(".cursor/rules/go.mdc", "---\nalwaysApply: true\n---\nNo panics.\n");
  put(".claude/skills/changelog/SKILL.md", "---\nname: changelog\ndescription: Write the changelog\n---\nLook at the commits.\n");
  git("add", ".");
  git("commit", "-qm", "notes");
  const dee = (await api("POST", "/api/agents", { keyId: "k1", name: "Dee", model: "claude-test", repo })).id;
  await go(`#/agent/${dee}`);
  await api("POST", "/api/chat", { to: "Dee", text: "go" });
  await ask().locator("h2", { hasText: "Dee wants to use 3 things from this project" }).waitFor();
  await live();
  assert.equal(await ask().locator(".ask-one input:checked").count(), 3);
  await snap("project", true);
  await ask().locator('[data-c="once"]', { hasText: /^Allow 3$/ }).click();
  await ask().locator("#ask-unread:not([hidden])").waitFor();
  assert.equal((await state()).requests.length, 3);
  await ask().locator(".ask-list").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await until(async () => (await ask().locator(".ask-one:not([data-read])").count()) === 0);
  await ask().locator(".ask-one", { hasText: ".cursor/rules" }).locator("input").uncheck();
  await page.waitForTimeout(100);
  await ask().locator('[data-c="once"]', { hasText: /^Allow 2$/ }).click();
  await until(async () => (await state()).requests.length === 1);
  await live();
  await ask().locator(".ask-one input").check();
  await ask().locator('[data-c="deny"]', { hasText: "Don't Use 1" }).click();
  await page.locator("#ask").waitFor({ state: "detached" });
  assert.deepEqual((await api("GET", "/api/rules")).guide[0].files.map((f) => [f.path, f.state]).sort(), [[".cursor/rules", "no"], ["AGENTS.md", "yes"]]);
});

test("the page threw no errors", () => assert.deepEqual(errors, []));
