import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fakeApps } from "../apps/setup.js";
import { launch } from "../e2e/launch.js";
import { fakeGitlab } from "../fake-hosts.js";
import { fakeAzure, fakeJira, fakeLinear, fakePlane, fakeYoutrack } from "../fake-trackers.js";
import { mockServer } from "../mock.js";
import { claude, claudeAt, codex, codexAt, ids, put } from "../old-files.js";
import { looker } from "./look.js";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".mun-more-")));
const user = path.join(top, "Zoë's computer");
const code = path.join(user, "My Code");
const report = path.join(code, "quarterly-report");
const site = path.join(code, "customer-facing-dashboard-website");
const ada = "Priyadarshini Venkataraman";
const key = "lin_api_not_a_real_key_for_tests";
const win = process.platform === "win32";
const errors = [];
const it = {};
let mock;
let gl;
let linear;
let jira;
let plane;
let youtrack;
let azure;
let apps;
let eye;
let id;
let mine;

// helpers
const look = (name, more) => eye.look(name, more);
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=Zoe", "-c", "user.email=zoe@example.com", "-c", "core.autocrlf=false", ...args], { encoding: "utf8" }).trim();
const sheet = () => it.page.locator("#sheet .sheet");
const ask = () => it.page.frameLocator("#ask").locator(".sheet");
const main = (sel, more) => it.page.locator("#main").locator(sel, more);
const go = (hash) => it.page.evaluate((h) => (location.hash = h), hash);
const press = (name, root = it.page.locator("#main")) => root.getByRole("button", { name, exact: true }).first().click();
const title = (text) => sheet().locator("h2", { hasText: text }).waitFor();
const at = (h) => new Date(Date.now() + h * 36e5).toISOString();
const plan = (five, week) => ({ limits: [{ kind: "session", percent: five, resets_at: at(2) }, { kind: "weekly_all", percent: week, resets_at: at(70) }] });
const call = (method, url, data) => it.page.evaluate(async ([method, url, data]) => (await fetch(url, { method, headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: data && JSON.stringify(data) })).json(), [method, url, data]);

async function close() {
  await it.page.keyboard.press("Escape");
  await it.page.locator("#sheet").waitFor({ state: "hidden" });
}

async function paste(link) {
  await go("#/agents");
  await press("Fix an Issue");
  await sheet().locator('[name="link"]').fill(link);
  await press("Continue", sheet());
}

async function answer(name, choice) {
  await ask().locator("h2", { hasText: name }).waitFor();
  await it.page.waitForTimeout(550);
  await ask().locator(`[data-c="${choice}"]`).click();
}

async function tell(text) {
  await main(".composer textarea").fill(text);
  await main(".composer .send").click();
}

function repo(dir, name, files) {
  gl.add(name, { open: true });
  for (const [f, text] of Object.entries(files)) put(path.join(dir, f), text);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "Start");
  git(dir, "push", "-q", gl.dir(name), "main");
  git(dir, "remote", "add", "origin", `${gl.url}/${name}.git`);
}

test.before(async () => {
  [mock, gl, linear, jira, plane, youtrack, azure] = await Promise.all([mockServer(), fakeGitlab(), fakeLinear(), fakeJira(), fakePlane(), fakeYoutrack(), fakeAzure()]);
  for (let i = 0; i < 100; i++) mock.queue.anthropic.push([{ text: "ok" }]);
  repo(report, "finance-team-berlin/reports/quarterly-report", { "src/total.js": "exports.total = (list) => list.reduce((a, b) => a + b);\n", ".claude/commands/fix-the-report.md": "---\ndescription: Fix an issue in the quarterly report and write a test that would have caught it\nargument-hint: \"[number] [what should happen]\"\nallowed-tools: Bash(git:*)\n---\nFix issue $0. $1\n", ".claude/skills/release-notes-for-the-finance-team/SKILL.md": "---\ndescription: Write release notes. Use when a release is close.\n---\nList what changed.\n", ".claude/skills/release-notes-for-the-finance-team/example.md": "An example.\n" });
  repo(site, "finance-team-berlin/customer-facing-dashboard-website", { "src/page.js": "exports.page = () => 'Totals';\n" });
  put(path.join(user, ".claude", "skills", "review", "SKILL.md"), "---\nname: review\ndescription: Review a change before it goes out\n---\nRead the diff.\n");
  gl.issues["finance-team-berlin/reports/quarterly-report#7"] = { title: "The totals page adds the header row to the sum when the export has more than one sheet", description: "Year first.\n\n```\nTypeError: Cannot read properties of undefined (reading 'reduce') at total (/srv/app/src/total.js:1:42)\n```", author: { username: "bartholomew-the-second" } };
  linear.team("finance-team-berlin", key).issues["REPORTS-1204"] = { title: "Dates sort in the wrong order", description: "December comes before January.", creator: { displayName: "bob" }, talk: [] };
  jira.site("/acme.atlassian.net", { id: "11111111-2222-3333-4444-555555555555", email: "zoe@example.com", token: "ATATT-not-a-real-jira-token" }).issues["ENG-7"] = { summary: "Cloud one" };
  const talk = [{ you: "The cart total ignores the count, fix it" }, { it: "I'll read the cart." }, { tool: "Read", input: { file_path: "/work/customer-facing-dashboard-website/packages/checkout/src/cart-total-with-discounts.js" }, out: "export const total = 1;" }, { it: "The total now counts how many of each.\n\n```js\nexport const total = (items) => items.reduce((sum, item) => sum + item.price * item.count, 0) + shipping(items);\n```\n\n| File | Change |\n|---|---|\n| cart-total-with-discounts.js | Counts how many of each |" }];
  put(claudeAt(user, ids(1)), claude({ cwd: site, talk, more: [{ type: "ai-title", aiTitle: "Fix the cart total so it counts how many of each thing someone buys, discounts and shipping too", sessionId: ids(1) }] }), Date.parse("2026-03-02T11:00:00Z"));
  put(claudeAt(user, ids(3)), claude({ id: ids(3), cwd: "/work/parser", talk: Array.from({ length: 400 }, (_, i) => (i % 2 ? { it: `Answer ${i} about the parser.` } : { you: `Question ${i} about the parser.` })) }), Date.parse("2026-02-01T11:00:00Z"));
  put(codexAt(user, ids(2)), codex({ talk: [{ you: "https://example.com/a/very/long/link/that/has/no/spaces/in/it/and/never/seems/to/end.html add a health check" }, { it: "The health check answers now." }] }), Date.parse("2026-04-05T11:00:00Z"));
  for (const [dir, more] of [[report, ".env.production.for-the-berlin-office"], [site, "config/local-settings-for-the-dashboard.json"]]) {
    put(path.join(dir, ".git", "info", "exclude"), ".env*\nconfig/\n");
    for (const f of [".env", more]) put(path.join(dir, f), "PORT=3000\n");
  }
  git(report, "branch", "fix/the-totals-on-the-page-for-the-finance-team");
  apps = fakeApps(["claude", "codex", "copilot", "opencode", "pi"]);
  apps.set("claude", [], { ...plan(91, 40), homes: { ".claude-finance": { auth: { loggedIn: false } } } });
  const bin = path.join(user, "bin");
  if (!win) {
    put(path.join(bin, "kate"), "#!/bin/sh\n");
    fs.chmodSync(path.join(bin, "kate"), 0o755);
  }
  for (const d of ["Local", "Roaming"]) fs.mkdirSync(path.join(user, "AppData", d), { recursive: true });
  const env = { LANG: "C.UTF-8", ...process.env, PATH: [bin, process.env.PATH].join(path.delimiter), HOME: user, USERPROFILE: user, APPDATA: path.join(user, "AppData", "Roaming"), LOCALAPPDATA: path.join(user, "AppData", "Local"), XDG_CONFIG_HOME: path.join(user, ".config"), MUN_LEFT_MS: "300", MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_PLUGINS_URL: "http://127.0.0.1:9", MUN_GITHUB_API: "http://127.0.0.1:9", MUN_GH_BIN: "", MUN_LINEAR_API: linear.url, MUN_JIRA_CLOUD: jira.url, MUN_PLANE_API: plane.url, MUN_YOUTRACK_CLOUD: youtrack.url, MUN_AZURE_API: azure.url };
  for (const k of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "COPILOT_HOME", "NODE_TEST_CONTEXT", "MUN_HOME"]) delete env[k];
  it.app = await launch({ env });
  it.page = await it.app.firstWindow();
  it.page.setDefaultTimeout(20000);
  it.page.on("pageerror", (e) => errors.push(e.message));
  it.page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  await it.page.locator("#version", { hasText: "mun" }).waitFor();
  eye = looker(it);
  const k = await call("POST", "/api/keys", { provider: "anthropic", label: "Work account for the finance team in Berlin", secret: "sk-ant-not-a-real-key" });
  await call("POST", "/api/projects", { name: "Quarterly reports for the finance team in Berlin" });
  await it.page.reload();
  mine = k.id;
  id = (await call("POST", "/api/agents", { keyId: k.id, name: ada, model: "claude-sonnet-5-5", repo: report, more: [site] })).id;
  assert.ok(id);
});

test.afterEach(async (t) => {
  if (!t.passed && it.page) await eye.snap(`failed-${t.name.replace(/\W+/g, "-")}`).catch(() => {});
});

test.after(async () => {
  await it.app?.close().catch(() => {});
  mock?.server.close();
  await Promise.all([gl, linear, jira, plane, youtrack, azure].map((x) => x?.close()));
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

// issues
test("every place an issue can come from asks for its own sign-in", async () => {
  await go("#/agents");
  await press("Fix an Issue");
  await look("m00-issue");
  await close();
  for (const [name, link] of [["Linear", "https://linear.app/finance-team-berlin/issue/REPORTS-1204/dates"], ["Jira", "https://acme.atlassian.net/browse/ENG-7"], ["Plane", "https://app.plane.so/acme/browse/WEB-1/"], ["YouTrack", "https://acme.youtrack.cloud/issue/WEB-2"], ["Azure DevOps", "https://dev.azure.com/acme/Web/_workitems/edit/3"]]) {
    await paste(link);
    await title(`Sign In to ${name}`);
    await look(`m01-${name.split(" ")[0]}`);
    await close();
  }
  await paste(`${jira.url}/jira/browse/OPS-3`);
  await title("Sign In");
  await look("m02-own-jira");
  await sheet().locator('[name="address"]').fill("jira.the-finance-team-in-berlin.example.com");
  await press("Continue", sheet());
  await sheet().locator(".err", { hasText: "that's not what you typed" }).waitFor();
  await look("m03-own-wrong");
  await close();
  await paste("https://linear.app/finance-team-berlin/issue/REPORTS-1204");
  await sheet().locator('[name="token"]').fill(key);
  await press("Continue", sheet());
  await title("REPORTS-1204 in linear.app/finance-team-berlin");
  await look("m04-linear-issue");
  await close();
});

test("your own GitLab", async () => {
  await paste(`${gl.url}/finance-team-berlin/reports/quarterly-report/-/issues/7`);
  await title("Add a Git Server");
  await look("m05-server");
  await sheet().locator('[name="url"]').fill(gl.url);
  await sheet().locator('[name="token"]').fill("glpat-wrong-token");
  await press("Add Server", sheet());
  await sheet().locator(".err", { hasText: "GitLab turned down this token." }).waitFor();
  await look("m06-server-wrong");
  await sheet().locator('[name="token"]').fill(gl.token);
  await press("Add Server", sheet());
  await title("Issue #7 in finance-team-berlin");
  await look("m07-gitlab-issue");
  await close();
});

// two repos
const box = (name) => main(`.git[data-repo="${name}"]`);

test("an agent in two repos", async () => {
  mock.queue.by[ada] = [
    [{ tool: "write_file", input: { path: "quarterly-report:src/total.js", content: "exports.total = (list) => list.reduce((a, b) => a + b, 0);\n" } }],
    [{ tool: "run_command", input: { command: "echo ok> done.txt", repo: "customer-facing-dashboard-website", reason: "Checks the page" } }],
    [{ text: "Both are done." }],
  ];
  await go(`#/agent/${id}`);
  await tell("Fix the totals in both");
  for (const [name, choice, shot] of [["skill", "once", "m10-skill-yours"], ["this project's skills", "once", "m11-skill-list"], ["run a command in customer-facing", "once", "m12-command"]]) {
    await ask().locator("h2", { hasText: name }).waitFor();
    await look(shot);
    await answer(name, choice);
  }
  await main("#feed", { hasText: "Both are done." }).waitFor();
  await box("customer-facing-dashboard-website").getByText("1 commit ahead").waitFor();
  await look("m13-two-repos");
  await main("#skills").scrollIntoViewIfNeeded();
  await look("m14-skills");
  await main('[data-act="add-folder"]').click();
  await look("m15-add-folder");
  await close();
  await go(`#/agent/${id}/changes`);
  await main(".change", { hasText: "done.txt" }).first().waitFor();
  await look("m16-changes");
});

test("a merge request, its failed job and its comment", async () => {
  await go(`#/agent/${id}`);
  const b = box("quarterly-report");
  await b.getByRole("button", { name: "Open Merge Request" }).click();
  await sheet().locator('[data-act="pr-send"]').waitFor();
  await look("m20-merge-request");
  await it.page.waitForTimeout(600);
  await sheet().locator('[data-act="pr-send"]').click();
  await b.getByText("Merge request !1").waitFor();
  const m = gl.pulls[0];
  Object.assign(m, { pipe: {}, talks: [{ id: "d1", notes: [{ id: 1, body: "Add a test?", author: { id: 41, username: "bartholomew-the-second" }, created_at: "2026-12-20T10:00:00Z" }] }], updated_at: new Date(Date.now() + 2000).toISOString() });
  gl.jobs = [{ id: 31, name: "unit tests on every version of node we support", status: "failed" }, { id: 32, name: "lint", status: "success" }];
  gl.logs = { 31: "section_start:2:step_script\r\x1b[0K$ npm test\nexpected 2024-12-26\nsection_end:3:step_script\r\x1b[0K\nERROR: Job failed: exit code 1\n" };
  gl.team = [{ id: 41, access_level: 30 }];
  await b.locator('[data-act="pr-check"]').click();
  await b.getByText("1 of 2 checks failed").waitFor();
  await look("m21-now");
  await b.locator('[data-act="pr-fix"]').click();
  await title("Fix Merge Request !1");
  await look("m22-fix");
  await sheet().locator(".btn.blue").click();
  await title("Send This to");
  await look("m23-send");
  await close();
  await b.getByRole("link", { name: "See Changes" }).click();
  await main("#branch-line", { hasText: "quarterly-report" }).waitFor();
  await main("mun-lines .ln").first().waitFor();
  await look("m24-branch");
});

// commands
test("a slash lists the commands", async () => {
  for (const [where, shot] of [[`#/agent/${id}`, "m30-slash-agent"], ["#/chat", "m31-slash-chat"]]) {
    await go(where);
    await main(".composer textarea").focus();
    await it.page.keyboard.type("/");
    await main(".mention-row b", { hasText: "/fix-the-report" }).waitFor();
    await look(shot);
    await main(".composer textarea").fill("");
  }
  await go(`#/agent/${id}`);
  mock.queue.by[ada] = [[{ text: "Runs it." }]];
  await tell("/fix-the-report 12");
  await ask().locator("h2", { hasText: "wants to use /fix-the-report" }).waitFor();
  await look("m32-command-ask");
  await answer("wants to use", "once");
  await main("#feed", { hasText: "Runs it." }).waitFor();
  await go("#/rules");
  await main("#skill-list .card").first().waitFor();
  await main("#skill-list").scrollIntoViewIfNeeded();
  await look("m33-rules");
});

// old chats
test("old chats come in, open and go on", async () => {
  await go("#/old");
  await main("#old-list .empty").waitFor();
  await look("m40-old-empty");
  await press("Import");
  await sheet().locator("#old-picks .fix").first().waitFor();
  await look("m41-import");
  await sheet().locator('[name="all"]').check();
  await sheet().locator(".btn.blue").click();
  await main("#old-list .row").nth(2).waitFor();
  await it.page.locator("#toast").waitFor({ state: "hidden" });
  await look("m42-old-list");
  await main("#old-list .row", { hasText: "Fix the cart total" }).click();
  await main("#old-room .msg").first().waitFor();
  await look("m43-old-chat");
  await press("Go On With an Agent");
  await look("m44-go-on");
  await close();
  await go("#/old/gone/0");
  await main(".empty").waitFor();
  await look("m45-old-gone");
});

test("one search looks through all of it", async () => {
  for (const [q, shot] of [["parser", "m46-search-many"], ["cart total", "m47-search"], ["zzzz", "m48-search-none"]]) {
    await it.page.keyboard.press("ControlOrMeta+k");
    await it.page.keyboard.type(q);
    await it.page.locator(q === "zzzz" ? ".pal-none:text('Nothing matches')" : ".pal-row.found").first().waitFor();
    await look(shot);
    await close();
  }
  await it.page.keyboard.press("ControlOrMeta+k");
  await it.page.keyboard.type("answer 351 parser");
  await it.page.locator(".pal-row.found").first().waitFor();
  await it.page.keyboard.press("Enter");
  await main("#old-room .hit").waitFor();
  await look("m49-hit");
});

// plans
test("a second account and what's left of a plan", async () => {
  await go("#/keys");
  await press("Add Account");
  await sheet().locator('input[name="name"]').fill("Finance team in Berlin");
  await sheet().locator('input[name="dir"]').fill("~/.claude-finance");
  await look("m50-account");
  await press("Add Account", sheet());
  await main(".row code").waitFor();
  await it.page.locator("#toast").waitFor({ state: "hidden" });
  await look("m51-not-signed-in");
  await call("POST", "/api/agents", { keyId: "claudecode", name: "Claude", model: "sonnet" });
  await go("#/dashboard");
  await main("#dash-limits .row", { hasText: "9% left" }).waitFor();
  await look("m52-limits");
  await go("#/chat");
  await main('.composer select[name="to"]').selectOption("Claude");
  await main("#fits").waitFor();
  await look("m53-fits");
});

// ready branches
const ready = () => sheet().locator(".ready");

test("a branch name, files to copy and a setup command", async () => {
  await go("#/agents");
  await main(".banner", { hasText: "Download Granite" }).waitFor();
  await look("m69-agents");
  await press("New Agent");
  await sheet().locator('[name="keyId"]').selectOption(mine);
  await sheet().locator('[name="name"]').fill("Bartholomew");
  await sheet().locator('[name="model"]').fill("claude-sonnet-5-5");
  await sheet().locator(".extra summary").click();
  await sheet().locator('[name="repo"]').fill(report);
  await sheet().locator('[name="more"]').fill(site);
  await ready().locator(".ready-repo").nth(1).waitFor();
  await ready().locator('[name="branch"]').fill("fix/the-totals-on-the-page-for-the-finance-team");
  await ready().locator("#branch-note", { hasText: "is taken" }).waitFor();
  for (const c of await ready().locator(".checks input").all()) await c.check();
  await ready().locator('[name="branch"]').scrollIntoViewIfNeeded();
  await look("m70-ready");
  await ready().locator(".ready-setup").first().fill("node -e \"console.log('one long line that installs everything the report needs before it starts')\"");
  await ready().locator(".ready-setup").nth(1).fill("node nothing-here.js");
  await ready().locator(".ready-setup").nth(1).scrollIntoViewIfNeeded();
  await look("m71-ready-more");
  await sheet().locator(".extra summary").click();
  await look("m72-ready-closed");
  await press("Create Agent", sheet());
  await main("h1", { hasText: "Bartholomew" }).waitFor();
  await main(".git-setup", { hasText: "failed" }).waitFor();
  await main(".git-setup").first().scrollIntoViewIfNeeded();
  await look("m73-setup");
  await main("#files button").first().waitFor();
  await main("#files").scrollIntoViewIfNeeded();
  await main("#files button").nth(1).focus();
  await look("m74-files");
});

test("an issue and a race take them too", async () => {
  await paste(`${gl.url}/finance-team-berlin/reports/quarterly-report/-/issues/7`);
  await title("Issue #7 in finance-team-berlin");
  await sheet().locator(".extra summary").click();
  await ready().locator(".ready-repo").waitFor();
  await ready().scrollIntoViewIfNeeded();
  await look("m75-ready-issue");
  await close();
  await go("#/race");
  await main('select[name="spot"]').selectOption("");
  await main('form[data-form="race"] input[name="folder"]').fill(report);
  await main('form[data-form="race"] .extra summary').click();
  await main(".ready-setup").waitFor();
  await look("m76-ready-race");
});

// alerts, editor and walls
test("alerts, the editor and the wall in Settings", async () => {
  await go("#/settings");
  for (const [name, shot] of [["Alerts", "m80-alerts"], ["Walls", "m81-walls"]]) {
    await main("h2", { hasText: name }).first().evaluate((el) => el.scrollIntoView());
    await look(shot);
  }
  await go("#/dashboard");
  await look("m82-dashboard");
  await go(`#/agent/${id}/changes`);
  await main(".change", { hasText: "total.js" }).first().locator("summary, .cf, button").first().click();
  await look("m83-open-in-editor");
});

test("what a command can reach", async () => {
  const secret = path.join(user, "Taxes and other private things for the year 2026.txt");
  put(secret, "from outside");
  mock.queue.by[ada] = [
    [{ tool: "run_command", input: { command: `${win ? "type" : "cat"} "${secret}"`, repo: "quarterly-report", reason: "Reads the numbers" } }],
    [{ text: "Read it." }],
  ];
  await go(`#/agent/${id}`);
  await tell("Look at my taxes");
  await ask().locator("h2", { hasText: "wants to run a command" }).waitFor();
  await look("m84-reach");
  await answer("wants to run a command", "once");
  if ((await call("GET", "/api/state")).wall.status === "ready" && !win) {
    await ask().locator("h2", { hasText: "let a command read this" }).waitFor();
    await look("m85-wall-stopped");
    await answer("let a command read this", "once");
  }
  await main("#feed", { hasText: "Read it." }).waitFor();
});

// clearer asks
test("a command you can change, and several asks at once", async () => {
  const k = (await call("GET", "/api/state")).agents.find((a) => a.id === id).keyId;
  for (const name of ["Ben", "Reportswriterforthewholefinanceteam"]) await call("POST", "/api/agents", { keyId: k, name, model: "claude-sonnet-5-5" });
  const all = [ada, "Ben", "Reportswriterforthewholefinanceteam"];
  const wants = {
    [ada]: "npm install --save-dev @company/very-long-package-name-that-never-ends && node scripts/build-the-quarterly-report.js --year 2026 --office berlin",
    Ben: "node -e \"console.log(1)\"",
    Reportswriterforthewholefinanceteam: "node scripts/a-very-long-file-name-with-no-spaces-in-it-at-all-that-builds-the-quarterly-report.js",
  };
  for (const name of all) {
    mock.queue.by[name] = [[{ tool: "run_command", input: { command: wants[name], reason: "It builds the report so I can check the totals against last year" } }], [{ text: "ok" }]];
    await call("POST", "/api/chat", { to: name, text: "Build the report" });
    await ask().locator("h2", { hasText: "wants to run a command" }).waitFor();
  }
  await ask().locator('[data-act="ask-all"]', { hasText: "See all 3 waiting" }).waitFor();
  await look("m86-ask");
  await ask().locator('[data-act="ask-change"]').click();
  await ask().locator("#ask-edit").waitFor();
  await look("m87-ask-change");
  await ask().locator("#ask-edit").fill(" ");
  await it.page.waitForTimeout(550);
  await ask().locator('[data-c="once"]').click();
  await ask().locator(".err", { hasText: "Write a command first." }).waitFor();
  await look("m88-ask-empty");
  await ask().locator('[data-act="ask-all"]').click();
  await ask().locator("h2", { hasText: "3 asks are waiting" }).waitFor();
  await look("m89-asks");
  await ask().locator('[data-act="ask-pick"]').click();
  await look("m89-asks-picked");
  await it.page.waitForTimeout(550);
  await ask().locator('[data-c="deny"]').click();
  await it.page.locator("#ask").waitFor({ state: "detached" });
});

// more agent apps
test("other agent apps", async () => {
  for (const n of ["copilot", "opencode", "pi"]) apps.set(n, [], { auth: false });
  await go("#/keys");
  await press("Check Again");
  await main(".row", { hasText: "Run opencode auth login" }).waitFor();
  await main(".row", { hasText: "Run opencode auth login" }).scrollIntoViewIfNeeded();
  await look("m90-apps");
  await press("Add App");
  await look("m91-add-app");
  const steps = path.join(top, "extra", "steps.json");
  put(steps, "[]");
  await sheet().locator('[name="name"]').fill("Gemini CLI for the finance team");
  await sheet().locator('[name="command"]').fill(`"${process.execPath}" "${fileURLToPath(new URL("../apps/plug.mjs", import.meta.url))}" "${steps}"`);
  if (await sheet().locator('[name="wall"]').count()) {
    await sheet().locator('[name="homes"]').fill(path.dirname(steps));
    await sheet().locator('[name="wall"]').uncheck();
    await look("m92-no-wall");
    await sheet().locator('[name="wall"]').check();
  }
  await sheet().locator(".btn.blue").click();
  const row = main(".row", { hasText: "Gemini CLI for the finance team" });
  await row.getByText("Ready.").waitFor();
  await row.scrollIntoViewIfNeeded();
  await look("m93-app-added");
  await row.locator('[data-act="add-agent"]').click();
  await sheet().locator("#app-note", { hasText: "gets mun's tools" }).waitFor();
  await look("m94-app-agent");
  await close();
});

// other computers
test("other computers and phones", async () => {
  await go("#/settings");
  await main('[name="at"]').fill("https://zoes-computer-at-home.tail1234.ts.net");
  await press("Save address");
  await main(".row", { hasText: "mun itself stays on this computer" }).waitFor();
  const { origin } = new URL(it.page.url());
  for (const name of ["Safari on an iPhone", "Chrome on Windows"]) {
    const { code } = await call("POST", "/api/devices/code", {});
    await fetch(`${origin}/api/devices`, { method: "POST", headers: { "content-type": "application/json", "user-agent": name === "Chrome on Windows" ? "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36" : "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1" }, body: JSON.stringify({ code }) });
  }
  await main("#devices .row").nth(1).waitFor();
  await main("#devices").scrollIntoViewIfNeeded();
  await look("m60-computers");
  await press("New Link");
  await sheet().locator(".qr").waitFor();
  await look("m61-link");
  await close();
  await it.page.evaluate(() => (document.getElementById("cut").hidden = false));
  await look("m62-cut");
  await it.page.evaluate(() => (document.getElementById("cut").hidden = true));
});

let ticket;

test("a browser that isn't signed in", async () => {
  ticket = (await call("POST", "/api/devices/code", {})).code;
  const back = await it.page.evaluate(() => {
    const kept = sessionStorage.getItem("mun-key");
    sessionStorage.removeItem("mun-key");
    return kept;
  });
  assert.ok(back);
  await it.page.goto(new URL("/", it.page.url()).href);
  await main("form.door").waitFor();
  await look("m63-sign-in");
  await main("#code").fill("wrong-12345");
  await main(".btn.blue").click();
  await main(".err").waitFor();
  await look("m64-wrong-code");
});

test("alerts on a phone", async () => {
  await it.page.route("**/api/state*", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), pushKey: "none" } });
  });
  for (const [name, agent] of [["android", "Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36"], ["iphone", "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1"]]) {
    await it.cdp.send("Network.setUserAgentOverride", { userAgent: agent });
    if (name === "iphone") await it.page.addInitScript(() => delete window.PushManager);
    await it.page.reload();
    if (name === "android") {
      await main("#code").fill(ticket);
      await main(".btn.blue").click();
    }
    await main("h1").first().waitFor();
    await go("#/settings");
    const row = main(".row", { hasText: name === "android" ? "even when mun is closed" : "Add to Home Screen" });
    await row.waitFor();
    await row.scrollIntoViewIfNeeded();
    await look(`m65-alerts-${name}`);
  }
});

test("the page threw no errors", () => assert.deepEqual(errors, []));

test("nothing is cut off, covered or outside the window", () => assert.deepEqual(eye.found, []));
