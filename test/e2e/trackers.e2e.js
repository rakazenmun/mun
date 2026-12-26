import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mockServer } from "../mock.js";
import { fakeGithub } from "../fake-github.js";
import { fakeAzure, fakeJira, fakeLinear, fakePlane, fakeYoutrack } from "../fake-trackers.js";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-trackers-"));
const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-trackers-work-")));
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
const lin = "lin_api_not_a_real_key_for_tests";
let mock;
let gh;
let linear;
let jira;
let plane;
let youtrack;
let azure;
let app;
let page;
let sheet;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

async function looks(name) {
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.waitForTimeout(600);
    await snap(`${name}-${colorScheme}`);
    assert.deepEqual(await page.evaluate(async () => (await window.axe.run("#sheet", { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 120)}`))), []);
  }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: null });
}

const git = (...args) => execFileSync("git", ["-C", work, "-c", "user.name=Me", "-c", "user.email=me@x", "-c", "core.autocrlf=false", ...args], { encoding: "utf8" }).trim();

async function paste(link) {
  await page.evaluate(() => (location.hash = "#/agents"));
  await page.getByRole("button", { name: "Fix an Issue" }).click();
  await sheet.locator('[name="link"]').fill(link);
  await sheet.getByRole("button", { name: "Continue" }).click();
}

test.before(async () => {
  [gh, linear, jira, plane, youtrack, azure, mock] = await Promise.all([fakeGithub(), fakeLinear(), fakeJira(), fakePlane(), fakeYoutrack(), fakeAzure(), mockServer()]);
  plane.teams.acme = { token: "plane_api_e2e", issues: { "WEB-1": { id: "i", project: "p", name: "Plane one", created_by: null } } };
  youtrack.site("/acme.youtrack.cloud", { token: "perm:e2e" }).issues["WEB-2"] = { summary: "YouTrack one" };
  azure.teams.acme = { token: "azpat", items: { 3: { "System.Title": "Azure one", "System.State": "New", "System.TeamProject": "Web" } } };
  gh.add("me/report", { private: true });
  const acme = linear.team("acme", lin);
  acme.issues["ENG-12"] = { title: "Dates sort in the wrong order", description: "Reports are named 24-12-26, so December comes before January.\n\n<img src=x onerror=\"document.title='owned'\">", creator: { displayName: "bob" }, talk: [{ body: "Year first would fix it.", createdAt: "2026-12-24T10:00:00.000Z", user: { displayName: "ann" } }] };
  jira.site("/acme.atlassian.net", { id: "11111111-2222-3333-4444-555555555555", email: "ben@acme.test", token: "ATATT-not-a-real-jira-token" }).issues["ENG-7"] = { summary: "Cloud one" };
  jira.site("/jira", { token: "NjE0testtesttesttest" }).issues["OPS-3"] = { summary: "Own one" };
  fs.writeFileSync(path.join(work, "report.py"), "old\n");
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "first");
  git("push", "-q", gh.dir("me/report"), "main");
  git("remote", "add", "origin", "https://github.com/me/report.git");
  app = await launch({
    env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_GITHUB_API: gh.api, MUN_GITHUB_GIT: gh.git, MUN_GH_BIN: "", MUN_LINEAR_API: linear.url, MUN_JIRA_CLOUD: jira.url, MUN_PLANE_API: plane.url, MUN_YOUTRACK_CLOUD: youtrack.url, MUN_AZURE_API: azure.url },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  sheet = page.locator("#sheet .sheet");
  await page.waitForLoadState("domcontentloaded");
  await page.evaluate(async () => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    const post = async (url, data) => (await fetch(url, { method: "POST", headers, body: JSON.stringify(data) })).json();
    const key = await post("/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-trackers-e2e-112233" });
    await post("/api/agents", { keyId: key.id, name: "Ada", model: "claude-test" });
  });
  await page.evaluate(() => (location.hash = "#/agents"));
  await page.reload();
  await page.evaluate(fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8"));
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
  await Promise.all([gh?.close(), linear?.close(), jira?.close(), plane?.close(), youtrack?.close(), azure?.close()]);
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 });
});

test("a Linear link asks for a key, shows the issue and starts the agent", async () => {
  await page.getByRole("button", { name: "Fix an Issue" }).click();
  await looks("trackers-1-link");
  await sheet.locator('[data-act="close"]').click();
  await paste("https://linear.app/acme/issue/ENG-12/dates");
  await sheet.locator("h2", { hasText: "Sign In to Linear" }).waitFor();
  await looks("trackers-2-linear");
  await sheet.locator('[name="token"]').fill("nope");
  await sheet.getByRole("button", { name: "Continue" }).click();
  await sheet.locator(".err", { hasText: "starts with lin_api_" }).waitFor();
  await sheet.locator('[name="token"]').fill(lin);
  await sheet.locator('[name="token"]').press("Enter");
  await sheet.locator("h2", { hasText: "ENG-12 in linear.app/acme" }).waitFor();
  assert.match(await sheet.locator("pre.issue").innerText(), /> <img src=x onerror=[\s\S]*written by ann, not by me\):\n> Year first would fix it\./);
  await looks("trackers-3-issue");
  mock.queue.by["ENG-12"] = [[{ tool: "write_file", input: { path: "report.py", content: "new\n" } }], [{ tool: "send_message", input: { to: "user", text: "They start with the year now." } }]];
  await sheet.locator('[name="folder"]').fill(work);
  await sheet.getByRole("button", { name: "Start Agent" }).click();
  await page.locator(".bubble", { hasText: "They start with the year now" }).waitFor();
  await page.locator("#git", { hasText: "1 commit ahead" }).waitFor();
  const link = page.locator("#git a").first();
  assert.deepEqual([await link.innerText(), await link.getAttribute("href")], ["ENG-12", "https://linear.app/acme/issue/ENG-12"]);
  await snap("trackers-4-agent");
});

test("the pull request names it the way Linear links it", async () => {
  await page.waitForFunction(() => !/Working|Thinking/i.test(document.querySelector("#live-pill").textContent));
  await page.locator("#git").getByRole("button", { name: "Open Pull Request" }).click();
  await sheet.locator('[name="token"]').fill(gh.token);
  await sheet.getByRole("button", { name: "Continue" }).click();
  await sheet.locator('[data-act="pr-send"]').waitFor();
  assert.equal(await sheet.locator('[name="title"]').inputValue(), "Fix ENG-12: Dates sort in the wrong order");
  assert.match(await sheet.locator('[name="text"]').inputValue(), /\n\nFixes ENG-12$/);
  await snap("trackers-5-pr");
  await sheet.locator('[data-act="close"]').click();
});

test("the key can be forgotten from the issue", async () => {
  await paste("https://linear.app/acme/issue/ENG-12");
  await sheet.locator('[data-act="track-out"]').click();
  await sheet.locator("h2", { hasText: "Sign In to Linear" }).waitFor();
  assert.equal(fs.readFileSync(path.join(home, "trackers.json"), "utf8").includes("lin_api_"), false);
  await sheet.locator('[data-act="close"]').click();
});

test("Jira Cloud asks for an email and a token", async () => {
  await paste("https://acme.atlassian.net/browse/ENG-7");
  await sheet.locator("h2", { hasText: "Sign In to Jira" }).waitFor();
  await looks("trackers-6-cloud");
  await sheet.locator('[name="email"]').fill("ben@acme.test");
  await sheet.locator('[name="token"]').fill("wrong");
  await sheet.getByRole("button", { name: "Continue" }).click();
  await sheet.locator(".err", { hasText: "turned down this sign-in" }).waitFor();
  await sheet.locator('[name="token"]').fill("ATATT-not-a-real-jira-token");
  await sheet.getByRole("button", { name: "Continue" }).click();
  await sheet.locator("h2", { hasText: "ENG-7 in acme.atlassian.net" }).waitFor();
  await sheet.locator('[data-act="close"]').click();
});

test("your own Jira asks you to type its address", async () => {
  await paste(`${jira.url}/jira/browse/OPS-3`);
  await sheet.locator("h2", { hasText: "Sign In" }).waitFor();
  await looks("trackers-7-own");
  await sheet.locator('[name="app"]').selectOption("plane");
  await sheet.locator(".hint", { hasText: "open Profile Settings" }).waitFor();
  assert.equal(await sheet.locator('[name="address"]').getAttribute("placeholder"), "https://plane.example.com");
  await sheet.locator('[name="app"]').selectOption("jira");
  assert.equal(await sheet.locator('[name="address"]').inputValue(), "");
  await sheet.locator('[name="address"]').fill("jira.acme.com");
  await sheet.locator('[name="token"]').fill("NjE0testtesttesttest");
  await sheet.getByRole("button", { name: "Continue" }).click();
  await sheet.locator(".err", { hasText: "that's not what you typed" }).waitFor();
  await snap("trackers-8-wrong");
  await sheet.locator('[name="address"]').fill(`${jira.url}/jira`);
  await sheet.getByRole("button", { name: "Continue" }).click();
  await sheet.locator("h2", { hasText: "OPS-3 in" }).waitFor();
  assert.match(await sheet.locator("pre.issue").innerText(), /> Own one/);
  await sheet.locator('[data-act="close"]').click();
});

test("Plane, YouTrack and Azure DevOps ask for one token", async () => {
  for (const [name, link, token, title] of [["Plane", "https://app.plane.so/acme/browse/WEB-1/", "plane_api_e2e", "WEB-1 in app.plane.so/acme"], ["YouTrack", "https://acme.youtrack.cloud/issue/WEB-2", "perm:e2e", "WEB-2 in acme.youtrack.cloud"], ["Azure DevOps", "https://dev.azure.com/acme/Web/_workitems/edit/3", "azpat", "AB#3 in dev.azure.com/acme/Web"]]) {
    await paste(link);
    await sheet.locator("h2", { hasText: `Sign In to ${name}` }).waitFor();
    await looks(`trackers-9-${name.split(" ")[0]}`);
    await sheet.locator('[name="token"]').fill(token);
    await sheet.getByRole("button", { name: "Continue" }).click();
    await sheet.locator("h2", { hasText: title }).waitFor();
    assert.match(await sheet.locator("pre.issue").innerText(), new RegExp(`> ${name.split(" ")[0]} one`));
    await sheet.locator('[data-act="close"]').click();
  }
});

test("the page threw no errors", () => {
  assert.deepEqual(errors.filter((e) => !/Failed to load resource/.test(e)), []);
});
