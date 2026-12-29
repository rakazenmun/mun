import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fakeApps } from "../apps/setup.js";
import { launch } from "../e2e/launch.js";
import { fakeChats } from "../fake-chats.js";
import { fakeGithub } from "../fake-github.js";
import { mockServer } from "../mock.js";
import { looker } from "./look.js";

const win = process.platform === "win32";
const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-walk-")));
const user = path.join(top, "Zoë's computer");
const code = path.join(user, "My Code");
const repo = path.join(code, "quarterly-report");
const local = path.join(user, ".local", "bin");
const ada = "Priyadarshini Venkataraman";
const desk = "Reportswriterforthewholefinanceteam";
const errors = [];
const it = {};
let mock;
let gh;
let chats;
let apps;
let env;
let eye;

// helpers
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const look = (name, more) => eye.look(name, more);
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=Zoe", "-c", "user.email=zoe@example.com", "-c", "core.autocrlf=false", ...args], { encoding: "utf8" }).trim();
const sheet = () => it.page.locator("#sheet .sheet");
const ask = () => it.page.frameLocator("#ask").locator(".sheet");
const write = (file, content) => [{ tool: "write_file", input: { path: file, content } }];
const run = (command, reason) => [{ tool: "run_command", input: { command, reason } }];
const say = (text) => [{ text }];

function put(dir, files) {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
}

async function until(check, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await wait(80);
  }
  throw new Error("timed out");
}

async function open() {
  it.cdp = null;
  it.app = await launch({ env });
  await it.app.evaluate(({ shell }) => {
    globalThis.opened = [];
    shell.openExternal = async (u) => void globalThis.opened.push(u);
    shell.showItemInFolder = (p) => void globalThis.opened.push(p);
  });
  it.page = await it.app.firstWindow();
  it.page.setDefaultTimeout(20000);
  it.page.on("pageerror", (e) => errors.push(e.message));
  it.page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  await it.page.locator("#version", { hasText: "mun" }).waitFor();
}

const inside = ["keys", "local", "router", "rules", "plugins", "settings/walls", "settings/devices", "settings/mcp"];
const nav = async (name) => {
  if (inside.includes(name)) await it.page.locator('.side [data-nav="settings"]').click();
  if (["race", "debate"].includes(name)) {
    await it.page.locator('.side [data-nav="chat"]').click();
    if (!(await it.page.locator(".ways-in").isVisible())) return it.page.evaluate((h) => (location.hash = h), `#/${name}`);
  }
  if (name === "scores") await it.page.locator('.side [data-nav="dashboard"]').click();
  await it.page.locator(inside.includes(name) ? `.set-nav a[href="#/${name}"]` : ["race", "debate"].includes(name) ? `[data-act="start-${name}"]` : name === "scores" ? 'main a[href="#/scores"]' : `.side [data-nav="${name}"]`).click();
};
const press = (name, root = it.page.locator("#main")) => root.getByRole("button", { name, exact: true }).first().click();

async function visit(name) {
  await it.page.locator(".side-agents a", { hasText: name }).first().click();
  await it.page.locator("main h1", { hasText: name }).waitFor();
}

async function tell(text) {
  await it.page.locator(".composer textarea").fill(text);
  await it.page.locator(".composer .send").click();
}

async function answer(choice, title) {
  const h = ask().locator("h2", { hasText: title });
  await h.waitFor();
  const old = await it.page.locator("#ask").elementHandle();
  await wait(550);
  await ask().locator(`[data-c="${choice}"]`).click();
  await until(async () => !(await old.evaluate((el) => el.isConnected)));
}

async function newAgent(name, key, model, more = {}) {
  await nav("agents");
  await press("New Agent");
  await sheet().locator('[name="keyId"]').selectOption(key);
  await sheet().locator('[name="name"]').fill(name);
  await sheet().locator('[name="model"]').fill(model);
  if (more.role) await sheet().locator('[name="role"]').fill(more.role);
  await sheet().locator(".extra summary").click();
  for (const [k, v] of Object.entries(more)) if (k !== "role") v === true ? await sheet().locator(`[name="${k}"]`).check() : await sheet().locator(`[name="${k}"]`).fill(v);
  await press("Create Agent", sheet());
  await it.page.locator("main h1", { hasText: name }).waitFor();
}

const idle = () => it.page.locator("#live-pill .idle").first().waitFor();

test.before(async () => {
  mock = await mockServer();
  for (let i = 0; i < 100; i++) mock.queue.anthropic.push(say("ok"));
  chats = await fakeChats();
  gh = await fakeGithub();
  apps = fakeApps();
  for (const dir of [code, path.join(user, "AppData", "Local"), path.join(user, "AppData", "Roaming")]) fs.mkdirSync(dir, { recursive: true });
  env = { ...process.env, HOME: user, USERPROFILE: user, APPDATA: path.join(user, "AppData", "Roaming"), LOCALAPPDATA: path.join(user, "AppData", "Local"), XDG_CONFIG_HOME: path.join(user, ".config"), FAKE_APPS: apps.dir };
  env.PATH = process.env.PATH.split(path.delimiter).filter((d) => !["claude", "codex", "claude.cmd", "codex.cmd", "claude.exe"].some((f) => fs.existsSync(path.join(d, f)))).join(path.delimiter);
  for (const k of ["MUN_CLAUDE_BIN", "MUN_CODEX_BIN", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "COPILOT_HOME", "NODE_TEST_CONTEXT", "MUN_HOME"]) delete env[k];
  Object.assign(env, { MUN_ANTHROPIC_URL: mock.url, MUN_CHATGPT_AUTH: mock.url, MUN_CHATGPT_URL: `${mock.url}/cg`, MUN_OLLAMA_HOST: mock.url, MUN_OPENROUTER_URL: `${chats.url}/openrouter/api/v1`, MUN_GITHUB_API: gh.api, MUN_GITHUB_GIT: gh.git, MUN_GH_BIN: "", MUN_COPILOT_BIN: "", MUN_OPENCODE_BIN: "", MUN_PI_BIN: "", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_PLUGINS_URL: "http://127.0.0.1:9" });
  await open();
  eye = looker(it);
});

test.afterEach(async (t) => {
  if (!t.passed && it.page) await eye.snap(`failed-${t.name.replace(/\W+/g, "-")}`).catch(() => {});
});

test.after(async () => {
  await it.app?.close().catch(() => {});
  mock?.server.close();
  chats?.server.closeAllConnections();
  chats?.server.close();
  gh?.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

// first run
test("empty pages", async () => {
  await it.page.locator("form.quick").waitFor();
  await look("00-agents");
  for (const p of ["projects", "dashboard", "chat", "debate", "race", "scores", "tasks", "rules", "keys", "local", "router", "plugins", "settings"]) {
    await nav(p);
    await wait(250);
    await look(`01-empty-${p}`);
  }
});

test("no key: the demo team downloads and answers", async () => {
  mock.queue.pullWait = true;
  await nav("agents");
  await press("Try Without a Key");
  await it.page.locator("#demo .demo-wait").waitFor();
  await until(() => mock.queue.release);
  await look("02-demo-wait");
  mock.queue.ollama.push([{ thinking: "A page with a counter." }, { tool: "write_file", input: { path: "hello.py", content: "from datetime import date\nprint(date.today())\n" } }], [{ tool: "run_command", input: { command: "python3 hello.py", reason: "See the date" } }], [{ tool: "send_message", input: { to: "user", text: "Here's hello.py." } }], [{ text: "ok" }], [{ text: "ok" }], [{ text: "ok" }]);
  mock.queue.release();
  await it.page.locator("#demo .demo-wait").waitFor({ state: "detached" });
  await it.page.locator("#room .ideas button", { hasText: "Coder" }).click();
  await it.page.locator('form[data-form="post"] .send').click();
  await it.page.locator("#ask-rows button", { hasText: "Coder" }).click();
  await answer("deny", "wants to run a command");
  await it.page.locator("#room .msg", { hasText: "Here's hello.py." }).waitFor();
  await it.page.locator("#busy").waitFor({ state: "hidden" });
  await look("03-demo-done");
});

test("keys for four services", async () => {
  await nav("keys");
  await press("Add API Key");
  await look("04-key-sheet");
  await sheet().locator('[name="label"]').fill("Work account for the finance team in Berlin");
  await sheet().locator('[name="secret"]').fill("sk-ant-walk-1122334455");
  await press("Add Key", sheet());
  await sheet().waitFor({ state: "hidden" });
  for (const [kind, fields] of [["openrouter", { secret: chats.key }], ["lmstudio", { url: `${chats.url}/lmstudio/v1` }], ["custom", { label: "Inference box under the desk", url: `${chats.url}/plain/v1`, free: true }]]) {
    await press("Add API Key");
    await sheet().locator(`.seg [data-v="${kind}"]`).click();
    for (const [k, v] of Object.entries(fields)) v === true ? await sheet().locator(`[name="${k}"]`).check() : await sheet().locator(`[name="${k}"]`).fill(v);
    if (kind === "custom") await look("05-key-custom");
    await press("Add Key", sheet());
    await sheet().waitFor({ state: "hidden" });
  }
  await look("06-keys");
});

test("Claude Code and Codex show up once they're installed", async () => {
  const row = (name) => it.page.locator(".list .row", { hasText: name });
  await row("Claude Code").getByText("isn't on this computer").waitFor();
  fs.mkdirSync(local, { recursive: true });
  for (const f of ["claude", "codex"].map((n) => (win ? `${n}.cmd` : n))) fs.copyFileSync(path.join(apps.dir, f), path.join(local, f));
  await press("Check Again");
  for (const name of ["Claude Code", "Codex"]) await row(name).getByText("Ready. Uses its own sign-in and plan.").waitFor();
  await look("07-apps");
});

// one agent on a repo
const total = "function total(list) {\n  return list.reduce((a, b) => a + b);\n}\n\nfunction label(day) {\n  return `report-${day}`;\n}\n\nmodule.exports = { total, label };\n";
const fixed = total.replace("a + b)", "a + b, 0)");
const files = {
  "package.json": JSON.stringify({ name: "quarterly-report", version: "1.0.0", scripts: { test: "node --test" } }, null, 2) + "\n",
  "src/total.js": total,
  "test/total.test.js": `const test = require("node:test");\nconst assert = require("node:assert/strict");\nconst { total } = require("../src/total.js");\ntest("adds up", () => assert.equal(total([1, 2]), 3));\ntest("nothing adds up to 0", () => assert.equal(total([]), 0));\n`,
  "AGENTS.md": "# Notes\n\nUse two spaces. Run `npm test` before you say you're done.\n",
};

test("a new agent on a repo asks about AGENTS.md, commands and rules", async () => {
  put(repo, files);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "Start");
  gh.add("zoe/quarterly-report", { private: false });
  git(repo, "push", "-q", gh.dir("zoe/quarterly-report"), "main");
  git(repo, "remote", "add", "origin", "https://github.com/zoe/quarterly-report.git");
  await nav("projects");
  await press("New Project");
  await sheet().locator('[name="name"]').fill("Quarterly reports for the finance team in Berlin");
  await press("Make Project", sheet());
  await sheet().waitFor({ state: "hidden" });
  await look("10-project");
  await newAgent(ada, { label: "Work account for the finance team in Berlin · Anthropic" }, "claude-sonnet-5-5", { role: "Looks after the numbers, the exports and everything the finance team asks for on Mondays.", repo });
  await look("11-new-agent");
  mock.queue.by[ada] = [run("node -p \"require('./src/total.js').label('2026-12-25')\"", "See what the label looks like"), write("notes.md", "# Labels\n\nThey start with report-.\n"), say("The label is `report-2026-12-25`.\n\n| Part | Where |\n|---|---|\n| label | src/total.js |\n| total | src/total.js |\n\n```js\nconst { label } = require('./src/total.js');\nconsole.log(label('2026-12-25'), 'a line that is much longer than the bubble it sits in so it has to scroll sideways');\n```")];
  await tell("What does the label look like? Write it down in notes.md");
  await ask().locator("h2", { hasText: "wants to follow AGENTS.md" }).waitFor();
  await look("12-notes-ask");
  await answer("once", "AGENTS.md");
  await ask().locator("h2", { hasText: "wants to run a command" }).waitFor();
  await look("13-command-ask");
  await answer("always", "wants to run a command");
  await it.page.locator(".bubble", { hasText: "The label is" }).waitFor();
  await it.page.locator("#git", { hasText: "1 commit ahead" }).waitFor();
  await look("14-agent-done");
  mock.queue.by[ada] = [[{ tool: "offer_rule", input: { how: "never", rule: "Touch the main branch" } }], say("Got it. It's not a rule until you add it.")];
  await tell("Never touch the main branch");
  const card = it.page.locator('.rule-card[data-state="open"]');
  await card.waitFor();
  await look("15-rule-card");
  await press("Add Rule Touch the main branch", card);
  await it.page.locator('.rule-card[data-state="added"]').waitFor();
  await nav("rules");
  await it.page.locator("#guides .card").waitFor();
  await look("16-rules");
  await press("Add Rule");
  await sheet().locator('.seg [data-v="never"]').click();
  await sheet().locator('[name="text"]').fill("Open the payroll export that lives next to the reports");
  await sheet().locator('[name="kind"]').selectOption("path");
  await sheet().locator('[name="target"]').fill("payroll.csv");
  await look("17-rule-sheet");
  await press("Add Rule", sheet());
  await sheet().waitFor({ state: "hidden" });
});

test("it works until the tests pass", async () => {
  await visit(ada);
  mock.queue.by[ada] = [write("src/total.js", total.replace("a + b", "b + a")), say("Swapped them."), write("src/total.js", fixed), say("`total([])` starts at 0 now.")];
  await it.page.locator(".until-open").click();
  await it.page.locator('.composer [name="command"]').fill("npm test");
  await look("20-until");
  await tell("total([]) should be 0 but it throws");
  await ask().locator("h2", { hasText: "has a copy ready to test" }).waitFor();
  await look("21-test-ask");
  await answer("always", "has a copy ready to test");
  await it.page.locator(".ev-goal.pass", { hasText: "npm test passed on try 2 of 5." }).waitFor();
  await look("22-passed");
  // behind a wall that yes holds for every agent in this repo, and the next tests want to be asked
  await it.page.evaluate(async () => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content };
    const { kinds } = await (await fetch("/api/rules", { headers })).json();
    for (const k of kinds) await fetch(`/api/kinds/${k.id}`, { method: "DELETE", headers });
  });
});

test("line comments go out and come back answered", async () => {
  await it.page.locator("#git").getByRole("link", { name: "See Changes" }).click();
  const line = it.page.locator("#main .ln", { hasText: "a + b, 0" }).first();
  await line.locator(".txt").click();
  await it.page.locator("#main .note.write textarea").fill("Say why it starts at 0. The finance team reads this file too, and they asked twice last month.");
  await look("23-comment-open");
  await press("Add Comment");
  await it.page.locator("#main .notes-bar", { hasText: "1 comment not sent" }).waitFor();
  await look("24-comment");
  mock.queue.by[ada] = [write("src/total.js", fixed.replace("  return list.reduce", "  // an empty list adds up to 0\n  return list.reduce")), say("1. Fixed: there's a comment above it now")];
  await it.page.locator("#main .notes-bar .btn").click();
  await it.page.locator("#main .note.fixed").first().waitFor();
  await look("25-comment-fixed");
});

test("the pull request opens, and its checks and comments show", async () => {
  await visit(ada);
  await idle();
  const box = it.page.locator("#git");
  const tip = () => git(repo, "rev-parse", "mun/priyadarshini-venkataraman");
  await press("Open Pull Request", box);
  await sheet().locator('[name="token"]').waitFor();
  await look("30-token");
  await sheet().locator('[name="token"]').fill(gh.token);
  await press("Continue", sheet());
  await sheet().locator('[data-act="pr-send"]:enabled').waitFor();
  assert.equal(await sheet().locator('[name="text"]').inputValue(), "`total([])` starts at 0 now.");
  await look("31-pr");
  await sheet().locator('[data-act="pr-send"]').click();
  await sheet().waitFor({ state: "hidden" });
  gh.checks[tip()] = [{ id: 1, name: "lint", status: "completed", conclusion: "success", app: { slug: "github-actions" }, output: {} }, { id: 2, name: "tests / ubuntu-latest / node 22 / integration", status: "completed", conclusion: "failure", app: { slug: "github-actions" }, output: {} }];
  gh.logs[2] = "2026-12-24T10:00:01.0000000Z ##[group]Run npm test\n2026-12-24T10:00:01.0000000Z npm test\n2026-12-24T10:00:01.0000000Z ##[endgroup]\n2026-12-24T10:00:01.0000000Z not ok 1 - label\n2026-12-24T10:00:01.0000000Z ##[error]Process completed with exit code 1.";
  gh.pulls[0].lines = [{ id: 4, user: { id: 4, login: "ann" }, author_association: "COLLABORATOR", body: "Can this be one line?", created_at: "2026-12-24T10:00:05Z", path: "src/total.js", line: 2, diff_hunk: "@@ -1,3 +1,4 @@\n+  // an empty list adds up to 0" }];
  await press("Check Again", box);
  await box.getByText("1 of 2 checks failed").waitFor();
  await box.scrollIntoViewIfNeeded();
  await look("32-checks");
  await press("Fix Problems", box);
  await sheet().locator('[name="ids"]').first().waitFor();
  await look("33-pick");
  await press("Continue", sheet());
  await sheet().locator("pre.issue").waitFor();
  await look("34-read");
  mock.queue.by[ada] = [write("src/total.js", fixed), say("It's one line again.")];
  await sheet().locator(".btn.blue:enabled").click();
  await box.getByText("not on GitHub yet").waitFor();
  await idle();
  await press("Add to Pull Request", box);
  await sheet().locator('[data-act="pr-send"]:enabled').click();
  await sheet().waitFor({ state: "hidden" });
  gh.checks[tip()] = [{ id: 6, name: "lint", status: "completed", conclusion: "success", app: { slug: "github-actions" }, output: {} }];
  gh.pulls[0].state = "closed";
  gh.pulls[0].merged = true;
  await press("Check Again", box);
  await box.getByText("Merged").first().waitFor();
});

test("an issue gets fixed from its link", async () => {
  gh.issues["zoe/quarterly-report#12"] = { title: "Labels have no year when the quarter starts on a Sunday and the export runs before nine", body: `${"The export writes the label without a year, so the files sort wrong.\n".repeat(12)}\n\`\`\`\nreport-Q4\n\`\`\``, user: { login: "bob" }, talk: [{ user: { login: "ann" }, body: "Same here." }] };
  await nav("agents");
  await press("Fix an Issue");
  await sheet().locator('[name="link"]').fill("https://github.com/zoe/quarterly-report/issues/12");
  await press("Continue", sheet());
  await sheet().locator('[name="folder"]').waitFor();
  assert.equal(fs.realpathSync.native(await sheet().locator('[name="folder"]').inputValue()), repo);
  await sheet().locator('[name="command"]').fill("npm test");
  await look("35-issue");
  mock.queue.by["Issue 12"] = [write("src/total.js", fixed), say("Labels keep the year now.")];
  await sheet().locator(".btn.blue:enabled", { hasText: "Start Agent" }).click();
  await answer("once", "has a copy ready to test");
  await it.page.locator(".ev-goal.pass").waitFor();
  await look("36-issue-done");
});

test("an agent hears what its edit broke and tries its own page", async () => {
  await visit(ada);
  const page = (script) => `<!doctype html><title>Totals</title><h1>Totals for the quarter</h1><img src="https://charts.example.com/quarterly/overview.png"><button onclick="add()">Add</button><p id="n">0</p><script>${script}</script>`;
  mock.queue.by[ada] = [
    write("src/chart.js", "export const bars = (list) => list.map((n) => n * 2;\n"),
    write("src/chart.js", "export const bars = (list) => list.map((n) => n * 2);\n"),
    write("totals.html", page("const add = () => (n.textContent = Number(n.textContent) + 1);")),
    [{ tool: "view_page", input: { page: "totals.html", do: ["click Add"], picture: true } }],
    say("The page adds up."),
  ];
  await tell("Make a page with the totals and try it");
  await ask().locator("h2", { hasText: "wants to reach charts.example.com" }).waitFor();
  await look("37-page-ask");
  await answer("deny", "wants to reach charts.example.com");
  await it.page.locator(".bubble", { hasText: "The page adds up." }).waitFor();
  await it.page.locator(".ev-tool", { hasText: "src/chart.js" }).getByText("1 error").first().waitFor();
  const saw = it.page.locator(".ev-tool", { hasText: "totals.html · click Add" });
  await saw.click();
  await look("38-page-seen");
});

// other models
test("Claude Code, Codex, OpenRouter, LM Studio and a custom address all answer", async () => {
  apps.set("claude", [[{ think: "A quick look first." }, { tool: "list_files", input: {} }], [{ tool: "write_file", input: { path: "hello.md", content: "# Hi\n" } }], [{ text: "Claude Code wrote hello.md." }]]);
  apps.set("codex", [[{ tool: "write_file", input: { path: "hello.md", content: "# Hi\n" } }], [{ text: "Codex wrote hello.md." }]]);
  chats.scripts["Open Router"] = [[{ tool: "write_file", input: { path: "hello.md", content: "# Hi\n" } }], [{ text: "OpenRouter wrote hello.md." }]];
  chats.scripts.Studio = [[{ think: "They said hi." }, { tool: "write_file", input: { path: "hello.md", content: "# Hi\n" } }], [{ text: "LM Studio says hi." }]];
  chats.scripts[desk] = [[{ text: "The desk says hi." }]];
  for (const [name, key, model, said] of [
    ["Claude", { value: "claudecode" }, "default", "Claude Code wrote"],
    ["Codex", { value: "codex" }, "default", "Codex wrote"],
    ["Open Router", { label: "OpenRouter" }, "anthropic/claude-sonnet-5.5", "OpenRouter wrote"],
    ["Studio", { label: "LM Studio" }, "qwen/qwen3.8-27b", "LM Studio says"],
    [desk, { label: "Inference box under the desk · Custom" }, "some-model", "The desk says"],
  ]) {
    await newAgent(name, key, model);
    await tell("Say hi in hello.md");
    await it.page.locator(".bubble", { hasText: said }).waitFor();
    await idle();
    await look(`40-${name.replace(" ", "-")}`, { small: name === "Claude" });
  }
  await nav("agents");
  await look("41-agents");
  await nav("keys");
  await look("42-keys");
});

test("a race with a test shows who passed, and Scores counts it", async () => {
  await nav("race");
  const form = it.page.locator('form[data-form="race"]');
  await form.waitFor();
  for (const box of await form.locator('[name="ids"]').all()) await box.setChecked(/Priya|Claude|Open Router/.test(await box.locator("..").innerText()));
  await form.locator('[name="job"]').fill("Make total([]) give 0 instead of throwing, and keep everything else the way it is so the Monday export doesn't change");
  await form.locator('[name="spot"]').selectOption("");
  await form.locator('[name="folder"]').fill(repo);
  await form.locator('[name="test"]').fill("npm test");
  await look("50-race-form");
  mock.queue.by[ada] = [write("src/total.js", fixed), say("It starts at 0.")];
  apps.set("claude", [[{ tool: "write_file", input: { path: "src/total.js", content: total.replace("a + b)", "a + b, 1)") } }], [{ text: "It starts at 1." }]]);
  chats.scripts["Open Router"] = [[{ tool: "write_file", input: { path: "src/total.js", content: `${fixed}\n` } }], [{ text: "Done." }]];
  await form.locator(".btn.blue").click();
  await ask().locator("h2", { hasText: "has a copy ready to test" }).waitFor();
  await look("51-race-running");
  // two asks or three, by whether the walls work here
  const tested = async () => (await it.page.locator(".lane-test .pass").count()) === 2 && (await it.page.locator(".lane-test .fail").count()) === 1;
  await until(async () => {
    if (await tested()) return true;
    if (await ask().locator("h2", { hasText: "has a copy ready to test" }).isVisible()) await answer("once", "has a copy ready to test");
  }, 60000);
  await look("52-race-tested");
  await it.page.locator(".lane", { hasText: ada }).locator('[data-act="race-keep"]').click();
  await it.page.locator("#race-line", { hasText: `Kept ${ada}'s copy` }).waitFor();
  assert.equal(fs.readFileSync(path.join(repo, "src", "total.js"), "utf8"), fixed);
  await look("53-race-kept");
  await nav("scores");
  await it.page.locator("table.scores").waitFor();
  await look("54-scores");
});

test("the router says who steps in when you write to everyone", async () => {
  mock.queue.check = (body) => JSON.stringify({ agents: [...body.messages.at(-1).content.matchAll(/^- ([^:(\n]+)/gm)].map(([, name]) => ({ name: name.trim(), step_in: name.trim() === ada, reason: name.trim() === ada ? "The user wants the totals page to look better, and this agent wrote that page and knows how the numbers get there." : "Its role is to answer hello, which nobody asked for." })) });
  await nav("chat");
  await tell("Make the totals page look better before Monday");
  await it.page.locator(".bubble", { hasText: "ok" }).last().waitFor();
  await look("55-chat-everyone");
  await nav("router");
  await it.page.locator(".route", { hasText: "Steps in" }).first().waitFor();
  await look("56-router");
});

// long jobs
const status = async () => (await it.page.evaluate(async (name) => {
  const { agents } = await (await fetch("/api/state", { headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content } })).json();
  return agents.find((a) => a.name === name).status;
}, ada));

test("a quit in the middle of a job picks it up again when mun opens", async () => {
  await visit(ada);
  mock.queue.by[ada] = [write("one.md", "1\n"), run("node -e \"setTimeout(() => {}, 60000)\"", "A slow one")];
  await tell("Write one.md and run the slow one");
  await ask().locator("h2", { hasText: "wants to run a command" }).waitFor();
  await it.app.close();
  mock.queue.by[ada] = [say("Picked it up again.")];
  await open();
  await nav("dashboard");
  await it.page.locator(".needs a.row", { hasText: `${ada} was working when mun closed` }).click();
  await look("81-reopened-agent");
  await it.page.locator('.head [data-act="resume"]').click();
  await it.page.locator(".bubble", { hasText: "Picked it up again." }).waitFor();
});

test("a killed mun comes back with everything", async () => {
  mock.queue.by[ada] = [run("node -e \"setTimeout(() => {}, 60000)\"", "A slow one")];
  await tell("Run the slow one");
  await ask().locator("h2", { hasText: "wants to run a command" }).waitFor();
  const pid = await it.app.evaluate(() => process.pid);
  const gone = new Promise((r) => it.app.process().once("exit", r));
  process.kill(pid, "SIGKILL");
  await gone;
  await open();
  await it.page.locator("#sudden").waitFor();
  await look("82-killed");
  await it.page.locator('#sudden [data-act="calm"]').click();
});

test("a job goes on after the computer slept through it", { skip: win && "Windows can't freeze a program from a test" }, async () => {
  await visit(ada);
  mock.queue.by[ada] = [write("two.md", "2\n"), Object.assign([{ thinking: "Still here after the nap." }, { text: "Slept and finished." }], { pace: 400 })];
  await tell("Write two.md");
  await it.page.locator(".ev-tool", { hasText: "two.md" }).waitFor();
  const pid = await it.app.evaluate(() => process.pid);
  process.kill(pid, "SIGSTOP");
  await wait(5000);
  process.kill(pid, "SIGCONT");
  await it.page.locator(".bubble", { hasText: "Slept and finished." }).waitFor();
  assert.equal(await status(), "idle");
});

// settings
test("servers from other apps come in, and an agent uses one", async () => {
  const roam = process.platform === "darwin" ? path.join(user, "Library", "Application Support") : win ? env.APPDATA : env.XDG_CONFIG_HOME;
  const echo = fileURLToPath(new URL("../files/echo-mcp.js", import.meta.url));
  put(roam, { "Claude/claude_desktop_config.json": JSON.stringify({ mcpServers: { "company-wide-knowledge-base-search": { command: "node", args: [echo], env: { END: "!" } } } }) });
  await nav("settings/mcp");
  await it.page.locator('[data-act="bring-mcp"]').click();
  await sheet().locator('[name="pick"]').first().check();
  await look("60-import");
  await press("Add 1 Server", sheet());
  await it.page.locator("#mcp .dot.on").waitFor({ timeout: 60000 });
  await it.page.locator("#mcp").scrollIntoViewIfNeeded();
  await look("61-servers");
  await visit(ada);
  await it.page.locator('[data-act="edit-agent"]').click();
  await sheet().locator('[name="mcp"]').check();
  await press("Save", sheet());
  await sheet().waitFor({ state: "hidden" });
  const tool = "mcp_company_wide_knowledge_base_search_shout";
  mock.queue.by[ada] = [[{ tool, input: { text: "is it on" } }], say("It works.")];
  await tell("Try the new server");
  await answer("once", "company-wide-knowledge-base-search");
  await it.page.locator(".bubble", { hasText: "It works." }).waitFor();
  assert.match(JSON.stringify(mock.seen.at(-1)), /IS IT ON!/);
});

test("plugins: the list offline, adding one and its page", async () => {
  await nav("plugins");
  await it.page.getByRole("button", { name: "Add Chat Log" }).click();
  await sheet().locator('[data-act="plug-install"]').waitFor();
  await look("62-plugin-sheet");
  await sheet().locator('[data-act="plug-install"]').click();
  await it.page.locator(".side nav a", { hasText: "Chat Log" }).click();
  await wait(500);
  await look("63-plugin-page");
});

test("the rest of the pages with a full app", async () => {
  await nav("tasks");
  await press("New Task");
  await sheet().locator('[name="title"]').fill("Check every export from the last quarter against the numbers the finance team sent on Friday");
  await look("70-task-sheet");
  await sheet().locator(".btn.blue").click();
  await sheet().waitFor({ state: "hidden" });
  for (const p of ["projects", "dashboard", "chat", "debate", "tasks", "rules", "local", "router", "settings", "settings/walls", "settings/devices", "settings/mcp", "plugins"]) {
    await nav(p);
    await wait(300);
    await look(`71-full-${p.replace("/", "-")}`);
  }
  await visit(ada);
  await it.page.locator('[data-act="edit-agent"]').first().click();
  await sheet().waitFor();
  await look("72-edit-agent");
  await it.page.keyboard.press("Escape");
  for (const p of ["log", "replay", "changes"]) {
    await visit(ada);
    await it.page.locator(`#main a[href$="/${p}"]`).first().click();
    await wait(400);
    await look(`73-${p}`);
  }
  await it.page.locator(".foot [data-report]").click();
  await wait(800);
  await look("74-report");
  await it.page.keyboard.press("Escape");
});

test("the sheets and pages you open less often", async () => {
  const act = (name) => it.page.locator(`main [data-act="${name}"]`).first();
  const veil = it.page.locator("#sheet");
  const peek = async (name, open) => {
    await open();
    await veil.waitFor();
    await wait(200);
    await look(name);
    await it.page.keyboard.press("Escape");
    await veil.waitFor({ state: "hidden" });
  };
  await visit(ada);
  for (const name of ["add-schedule", "add-hook", "add-folder", "calls"]) await peek(`75-${name}`, () => act(name).click());
  for (const name of ["save-tpl", "move-agent"]) {
    await peek(`75-${name}`, async () => {
      await it.page.locator(".side-agents a", { hasText: ada }).click({ button: "right" });
      await it.page.locator(`#menu [data-act="${name}"]`).click();
    });
  }
  await it.page.locator('#main a[href$="/replay"]').first().click();
  await peek("76-share", () => act("share-run").click());
  await peek("76-gif", () => act("gif-run").click());
  await nav("agents");
  await peek("77-team", async () => {
    await act("more-agents").click();
    await it.page.locator('#menu [data-act="import-team"]').click();
    await sheet().locator('input[type="file"]').setInputFiles(fileURLToPath(new URL("../../teams/2-dev.mun", import.meta.url)));
    await sheet().locator("#team-add").waitFor();
  });
  await nav("projects");
  await peek("77-project", () => act("rename-project").click());
  await nav("keys");
  await peek("78-account", () => act("add-account").click());
  await nav("settings/mcp");
  await peek("78-server", () => act("add-mcp").click());
  await nav("settings/devices");
  await peek("78-phone", () => act("bridge").click());
  await nav("plugins");
  await peek("78-plugin", () => act("plug-set").click());
  await peek("79-find", () => it.page.keyboard.press("ControlOrMeta+k"));
  await it.page.route(/\/api\/box\/log/, (r) => r.fulfill({ json: { log: [{ at: Date.now(), kind: "box", text: `${ada} ran npm install --save-dev @company/very-long-package-name-that-never-ends in /home/mun/work/quarterly-report`, out: "added 212 packages in 9s" }, { at: Date.now(), kind: "error", text: "Boxes: couldn't reach the download" }] } }));
  await it.page.evaluate(() => (location.hash = "#/boxlog"));
  await it.page.locator(".route").first().waitFor();
  await look("79-box-log");
});

test("a debate between two long names", async () => {
  await nav("debate");
  const form = it.page.locator('form[data-form="debate"]');
  await form.locator('[name="question"]').fill("Should the Monday export move to a database, or stay in the files the finance team already opens every week?");
  await form.locator('[name="rounds"]').selectOption("1");
  const [a] = await form.locator('[name="a"] option').allTextContents();
  await form.locator('[name="b"]').selectOption({ label: "Issue 12" });
  mock.queue.by[a] = [say("A database keeps one copy, so nobody edits last week's file by mistake.")];
  mock.queue.by["Issue 12"] = [say("They know the files. Moving costs a week and fixes nothing they asked for.")];
  await form.locator(".btn.blue").click();
  await it.page.locator(".ev-note", { hasText: "Debate over." }).waitFor();
  await look("79-debate");
});

test("the page threw no errors", () => assert.deepEqual(errors, []));

test("nothing is cut off, covered or outside the window", () => {
  for (const f of eye.found) console.log(`# ${f}`);
  assert.deepEqual(eye.found, []);
});
