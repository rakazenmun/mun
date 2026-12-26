import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fakeApps } from "./apps/setup.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-left-"));
Object.assign(process.env, { MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_LEFT_MS: "300", MUN_LEFT_NEAR_MS: "60000", MUN_LOOK_MS: "50" });

// a stand-in for the companies that says what their docs say
const said = { headers: {}, status: 200, key: {}, error: "", calls: [] };
const cloud = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d)).on("end", () => {
    said.calls.push(`${req.method} ${req.url}`);
    const send = (x, code = 200) => res.writeHead(code, { "content-type": "application/json", ...said.headers }).end(JSON.stringify(x));
    if (req.url === "/key") return send({ data: said.key });
    if (/models/.test(req.url)) return send({ data: [{ id: "openai/gpt-oss:free", supported_parameters: ["tools"], pricing: { prompt: "0", completion: "0" } }] });
    if (said.status !== 200) return send({ error: { message: said.error, type: "rate_limit_error", code: said.status } }, said.status);
    if (req.url.startsWith("/v1/messages")) return send({ content: [{ type: "text", text: "ok" }], usage: { input_tokens: 5, output_tokens: 1 } });
    send({ output: [{ type: "message", content: [{ type: "output_text", text: "ok" }] }], usage: { input_tokens: 5, output_tokens: 1 } });
  });
});
await new Promise((done) => cloud.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${cloud.address().port}`;
Object.assign(process.env, { MUN_ANTHROPIC_URL: url, MUN_OPENAI_URL: url, MUN_OPENROUTER_URL: url });

const fake = fakeApps();
const { start } = await import("../src/server.js");
const { closeAll } = await import("../src/providers/apps/session.js");
const { shut } = await import("../src/providers/apps/codex.js");
const { provider } = await import("../src/providers/index.js");
const { explain } = await import("../src/errors.js");
const { rate } = await import("../src/rates.js");
const left = await import("../src/left.js");
const jobs = await import("../src/jobs.js");
const store = await import("../src/store.js");
const { line, rest, rowsOf, warning, when } = await import("../web/left.js");
const server = await start({ port: 0 });

async function api(method, at, data) {
  const res = await fetch(`http://localhost:${server.address().port}${at}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}

async function until(check, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
}

const state = async () => (await api("GET", "/api/state")).left;
const status = async (id) => (await api("GET", `/api/agents/${id}`)).agent.status;
const secs = (ms) => Math.round((Date.now() + ms) / 1000);
const iso = (ms) => new Date(secs(ms) * 1000).toISOString();
const HOUR = 36e5;
const plan = (five, week, opus) => [
  { kind: "session", group: "session", percent: five, resets_at: iso(2 * HOUR), severity: "normal", is_active: true },
  { kind: "weekly_all", group: "weekly", percent: week, resets_at: iso(70 * HOUR), severity: "normal", is_active: false },
  ...(opus === undefined ? [] : [{ kind: "weekly_scoped", group: "weekly", percent: opus, resets_at: iso(70 * HOUR), scope: { model: { display_name: "Opus" } } }]),
  { kind: "something_new", group: "x", percent: 3, resets_at: null },
];
const change = (name, more) => {
  const at = path.join(fake.dir, `${name}.json`);
  fs.writeFileSync(at, JSON.stringify({ ...JSON.parse(fs.readFileSync(at, "utf8")), ...more }));
};
const used = (x) => Object.fromEntries((x?.rows || []).map((r) => [r.id, r.used]));

test.after(() => {
  closeAll();
  shut();
  server.close();
  cloud.closeAllConnections();
  cloud.close();
});

test("the words say what's left, when it's back and when a job won't fit", () => {
  const now = new Date(2026, 11, 22, 14, 0).getTime();
  const time = (at) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const at = now + 2 * HOUR;
  assert.equal(when(at, now), time(at));
  assert.match(when(now + 50 * HOUR, now), new RegExp(`${new Date(now + 50 * HOUR).toLocaleDateString([], { weekday: "short" })} `));
  assert.doesNotMatch(when(now + 400 * HOUR, now), /:/);
  const five = { id: "five", name: "5-hour limit", used: 91, until: at };
  const week = { id: "week", name: "Weekly limit", used: 40, until: now + 50 * HOUR };
  const opus = { id: "week:opus", name: "Weekly limit for Opus", used: 99.7, until: now + 50 * HOUR, model: "Opus" };
  assert.equal(line(five, now), `5-hour limit: 9% left, resets ${time(at)}`);
  assert.equal(rest(opus), 1, "a sliver still counts as something");
  assert.equal(rest({ used: 104 }), 0);
  const x = { rows: [five, week, opus], usual: { sonnet: [{ five: 12, week: 1 }, { five: 30 }], haiku: [{ five: 2 }, {}] } };
  const say = (model, more) => warning(x, { model, who: "Claude Code", ...more }, now);
  assert.equal(say("sonnet"), `You have 9% of your Claude Code 5-hour limit left. Jobs like this use about 12%, so this one may stop partway and go on after ${time(at)}.`);
  assert.match(say("sonnet", { goal: true }), /use about 30%/);
  assert.match(say("haiku", { times: 5 }), /5 jobs like this use about 10%, so they may stop partway/);
  assert.equal(say("haiku"), `You have 9% of your Claude Code 5-hour limit left until ${time(at)}.`);
  assert.match(say("claude-opus-5-5"), /1% of your Claude Code weekly limit for Opus left/);
  assert.match(say("default"), /9% of your Claude Code 5-hour limit left until/, "nobody knows if the default model is Opus");
  assert.equal(warning({ rows: [week], usual: {} }, { model: "sonnet" }, now), "");
  assert.equal(warning({ rows: [{ ...five, used: 100 }], usual: {} }, { model: "x" }, now), `You've used up your 5-hour limit until ${time(at)}.`);
  assert.equal(warning({ rows: [{ ...five, used: 99 }], usual: {} }, { model: "x" }, at + 1), "", "a limit that has reset says nothing");
  assert.equal(warning(undefined, { model: "x" }), "");
  assert.doesNotMatch(warning({ rows: [{ id: "spend", name: "Spending limit", used: 95, until: at, stops: true }], usual: { x: [{ spend: 9 }, {}] } }, { model: "x" }, now), /go on/);
});

test("Claude Code is asked for its own usage report, and no model is", async () => {
  fake.set("claude", [], { limits: plan(38, 19, 60) });
  fake.set("codex", []);
  const a = await api("POST", "/api/agents", { keyId: "claudecode", name: "Clo", model: "sonnet" });
  await api("POST", "/api/clis");
  const got = await until(async () => (await state()).claudecode);
  assert.deepEqual(used(got), { five: 38, week: 19, "week:opus": 60 });
  assert.ok(Math.abs(got.rows[0].until - (Date.now() + 2 * HOUR)) < 5000);
  assert.ok(Date.now() - got.at < 5000);
  const asks = fake.log("claude").filter((x) => x.usage !== undefined);
  assert.equal(asks[0].usage, "/usage");
  assert.ok(asks[0].args.includes("--no-session-persistence") && asks[0].args[asks[0].args.indexOf("--tools") + 1] === "");
  assert.equal(fake.log("claude").filter((x) => x.heard || x.ask).length, 0, "a model was asked");
  assert.deepEqual(rowsOf(got, "sonnet").map((r) => r.id), ["five", "week"]);
  assert.deepEqual(rowsOf(got, "claude-opus-5-5").map((r) => r.id), ["five", "week", "week:opus"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, "left.json"), "utf8")).claudecode.rows.length, 3);
  assert.equal(await status(a.id), "idle");
});

test("an older Claude Code or one on an API key isn't asked and shows nothing", async () => {
  const asks = () => fake.log("claude").filter((x) => x.usage !== undefined).length;
  for (const more of [{ version: "2.1.272" }, { version: "2.0.900" }, { auth: { loggedIn: true, authMethod: "api_key" } }]) {
    change("claude", { version: undefined, auth: undefined, ...more });
    await api("POST", "/api/clis");
    const n = asks();
    await left.read("claudecode");
    assert.equal(asks(), n, JSON.stringify(more));
    assert.equal((await state()).claudecode, undefined);
  }
  change("claude", { version: "2.1.273", auth: undefined });
  await api("POST", "/api/clis");
  await left.read("claudecode");
  assert.equal(used((await state()).claudecode).five, 38);
  change("claude", { limits: undefined });
  await left.read("claudecode");
  assert.equal(used((await state()).claudecode).five, 38, "a failed read keeps the last one");
});

test("Codex is read through its app server and its updates only change what they name", async () => {
  await api("POST", "/api/agents", { keyId: "codex", name: "Cody", model: "gpt-6.2-sol" });
  const main = { limitId: "codex", limitName: null, primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: secs(HOUR) }, secondary: { usedPercent: 60, windowDurationMins: 10080, resetsAt: secs(90 * HOUR) }, individualLimit: { limit: "100", used: "20", remainingPercent: 80, resetsAt: secs(200 * HOUR) } };
  const spark = { limitId: "spark", limitName: "GPT-5.3-Codex-Spark", primary: { usedPercent: 90, windowDurationMins: 300, resetsAt: secs(HOUR) }, secondary: null };
  change("codex", { limits: { rateLimits: main, rateLimitsByLimitId: { codex: main, spark } } });
  await left.read("codex");
  let got = (await state()).codex;
  assert.deepEqual(used(got), { "five:spark": 90, five: 25, week: 60, spend: 20 });
  assert.deepEqual(rowsOf(got, "gpt-6.2-sol").map((r) => r.name), ["5-hour limit", "Weekly limit", "Spending limit"]);
  assert.deepEqual(rowsOf(got, "gpt-5.3-codex-spark").length, 4);
  assert.deepEqual(fake.log("codex").findLast((x) => x.limits).limits, { excludeResetCreditDetails: true });
  fake.set("codex", [[{ rate: { limitId: "codex", primary: { usedPercent: 31, windowDurationMins: 300, resetsAt: secs(HOUR) }, secondary: null, individualLimit: null } }, { text: "Hi." }]], { limits: { rateLimits: main, rateLimitsByLimitId: null } });
  const a = (await api("GET", "/api/state")).agents.find((x) => x.name === "Cody");
  await api("POST", "/api/chat", { to: "Cody", text: "hi" });
  await until(async () => used((await state()).codex).five === 31);
  assert.equal(used((await state()).codex).week, 60);
  await until(async () => (await status(a.id)) === "idle");
  change("codex", { limits: { rateLimits: { ...main, individualLimit: { limit: "unlimited", remainingPercent: 100 } } } });
  await left.read("codex");
  assert.deepEqual(used((await state()).codex), { five: 25, week: 60 });
});

test("a plan learns what jobs take and warns before the next one", async () => {
  fake.set("claude", [], { limits: plan(20, 10) });
  await api("POST", "/api/clis");
  await left.read("claudecode");
  const a = (await api("GET", "/api/state")).agents.find((x) => x.name === "Clo");
  const write = (n, after) => fake.set("claude", [[{ tool: "write_file", input: { path: `${n}.txt`, content: "x" } }], [{ limits: plan(after, 10) }, { text: "Done." }]], { limits: plan(after - 24, 10) });
  for (const [i, after] of [44, 68, 92].entries()) {
    write(i, after);
    await api("POST", "/api/chat", { to: "Clo", text: `job ${i}` });
    await until(() => fs.existsSync(path.join(a.folder, `${i}.txt`)));
    await until(async () => (await status(a.id)) === "idle");
    await until(async () => used((await state()).claudecode).five === after);
    await until(() => jobs.all().filter((j) => j.agent === a.id && j.left?.five > 20).length === i + 1);
  }
  const x = (await state()).claudecode;
  assert.ok(Math.abs(x.usual.sonnet[0].five - 24) < 1, JSON.stringify(x.usual));
  assert.equal(x.usual.sonnet[0].week, 0);
  assert.match(warning(x, { model: "sonnet", who: "Claude Code" }), /You have 8% of your Claude Code 5-hour limit left\. Jobs like this use about 24%, so this one may stop partway and go on after/);
  assert.deepEqual(jobs.usual(store.getKey("claudecode"), "opus", false), {}, "another model has its own numbers");
  assert.deepEqual(jobs.usual(store.getKey("claudecode"), "sonnet", true), {});
});

test("use from outside mun doesn't count for a job that ended long before", async (t) => {
  const id = jobs.all().at(-1).id;
  const was = jobs.all().at(-1).left.five;
  fake.set("claude", [], { limits: plan(92, 10) });
  await left.read("claudecode");
  left.use(store.getKey("claudecode"), id, { input: 1000, output: 10 });
  await until(() => fake.log("claude").filter((x) => x.usage !== undefined).length);
  const { now } = Date;
  t.mock.method(Date, "now", () => now() + 61000);
  change("claude", { limits: plan(99, 10) });
  await left.read("claudecode");
  assert.equal(jobs.all().find((j) => j.id === id).left.five, was);
});

test("a used-up plan says when it's back and the job goes on by itself", async () => {
  const a = (await api("GET", "/api/state")).agents.find((x) => x.name === "Clo");
  fake.set("claude", [{ error: "rate_limit", text: "limit", reset: secs(2000) }, [{ text: "Back and done." }]], { limits: plan(100, 10) });
  await api("POST", "/api/chat", { to: "Clo", text: "one more" });
  await until(async () => (await status(a.id)) === "limit");
  await until(async () => (await api("GET", "/api/state")).chat.some((m) => m.text === "Back and done."));
  const b = (await api("GET", "/api/state")).agents.find((x) => x.name === "Cody");
  const spent = { limitId: "codex", primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: secs(3000) }, secondary: { usedPercent: 60, windowDurationMins: 10080, resetsAt: secs(90 * HOUR) } };
  fake.set("codex", [{ error: { message: "limit", codexErrorInfo: "usageLimitExceeded" } }, [{ text: "Codex is back." }]], { limits: { rateLimits: spent } });
  await api("POST", "/api/chat", { to: "Cody", text: "go" });
  await until(async () => (await status(b.id)) === "limit");
  const at = (await api("GET", `/api/agents/${b.id}`)).agent.until;
  assert.equal(at, spent.primary.resetsAt * 1000, "Codex didn't say when so mun asked it");
  await until(async () => (await api("GET", "/api/state")).chat.some((m) => m.text === "Codex is back."));
});

test("OpenRouter's key says what's left of its spending limit and of the free requests", async () => {
  const { id } = await api("POST", "/api/keys", { provider: "openrouter", secret: "sk-or-v1-0123456789" });
  const reset = iso(30 * HOUR);
  said.key = { limit: 10, limit_remaining: 1.2, effective_budget: { scope: "key_limit", limit_usd: 10, spend_usd: 8.8, remaining_usd: 1.2, resets_at: reset }, free_model_daily_requests: { used: 12, limit: 50, remaining: 38 } };
  await left.read(id);
  const got = (await state())[id];
  assert.deepEqual(got.rows.map((r) => [r.id, r.say]), [["spend", "$1.20 of $10.00 left"], ["free", "38 of 50 requests left"]]);
  assert.equal(got.rows[0].until, Date.parse(reset));
  assert.equal(new Date(got.rows[1].until).getUTCHours(), 0);
  assert.deepEqual(rowsOf(got, "anthropic/claude-sonnet-5.5").map((r) => r.id), ["spend"]);
  assert.deepEqual(rowsOf(got, "openai/gpt-oss:free").map((r) => r.id), ["spend", "free"]);
  said.key.effective_budget.remaining_usd = -0.02;
  Object.assign(said, { status: 403, error: "Key limit exceeded (daily limit)." });
  const a = await api("POST", "/api/agents", { keyId: id, name: "Orla", model: "openai/gpt-oss:free" });
  await api("POST", "/api/chat", { to: "Orla", text: "hi" });
  await until(async () => (await status(a.id)) === "error");
  const { events } = await api("GET", `/api/agents/${a.id}`);
  assert.equal(events.at(-1).fix, `Your spending limit resets ${when(Date.parse(reset))}.`);
  said.key = { limit: null, limit_remaining: null, effective_budget: null };
  await left.read(id);
  assert.equal((await state())[id], undefined);
  Object.assign(said, { status: 200, error: "" });
  await api("DELETE", `/api/agents/${a.id}`);
  await api("DELETE", `/api/keys/${id}`);
});

test("rate limits on API keys come from the headers and only show once half is gone", async (t) => {
  for (const [kind, model, headers] of [
    ["anthropic", "claude-sonnet-5-5", (rest) => ({ "anthropic-ratelimit-requests-limit": "50", "anthropic-ratelimit-requests-remaining": "49", "anthropic-ratelimit-requests-reset": iso(1000), "anthropic-ratelimit-input-tokens-limit": "30000", "anthropic-ratelimit-input-tokens-remaining": String(rest * 300), "anthropic-ratelimit-input-tokens-reset": iso(50000) })],
    ["openai", "gpt-6.2-sol", (rest) => ({ "x-ratelimit-limit-requests": "60", "x-ratelimit-remaining-requests": "59", "x-ratelimit-reset-requests": "1s", "x-ratelimit-limit-tokens": "150000", "x-ratelimit-remaining-tokens": String(rest * 1500), "x-ratelimit-reset-tokens": "50s" })],
  ]) {
    const { id } = await api("POST", "/api/keys", { provider: kind, secret: "sk-0123456789abc" });
    const ask = () => provider(store.getKey(id)).ask({ model, system: "s", text: "t" });
    said.headers = headers(80);
    await ask();
    assert.equal((await state())[id], undefined, kind);
    said.headers = headers(20);
    await ask();
    const [r] = (await state())[id].rows;
    assert.deepEqual([r.name, Math.round(r.used)], ["Rate limit", 80]);
    assert.ok(Math.abs(r.until - Date.now() - 50000) < 3000);
    assert.equal(warning((await state())[id], { model }), "", "a limit that's back in a minute isn't worth a warning");
    said.headers = headers(90);
    await ask();
    assert.equal((await state())[id], undefined);
    said.headers = { ...headers(0), "x-should-retry": "false" };
    said.status = 429;
    const err = await ask().catch((e) => e);
    const wait = explain(err, { provider: kind }, model).until - Date.now();
    assert.ok(Math.abs(wait - 50000) < 3000, `${kind} waits ${wait}`);
    said.status = 200;
    await api("DELETE", `/api/keys/${id}`);
  }
  said.headers = {};
  const head = (h) => ({ status: 429, message: "slow down", headers: new Headers(h) });
  const wait = (h, p) => Math.round((explain(head(h), { provider: p }, "m").until - Date.now()) / 1000);
  t.mock.timers.enable({ apis: ["Date"], now: secs(0) * 1000 });
  assert.equal(wait({ "x-ratelimit-reset": String(Date.now() + 90000) }, "openrouter"), 90);
  assert.equal(wait({ "x-ratelimit-reset": String(secs(90000)) }, "openrouter"), 90);
  assert.equal(wait({ "x-ratelimit-reset": "12" }, "openrouter"), 60);
  assert.equal(wait({}, "openrouter"), 60);
});

test("services that say nothing show nothing", async () => {
  assert.equal(rate("gemini", { "x-ratelimit-limit-tokens": "10", "x-ratelimit-remaining-tokens": "1", "x-ratelimit-reset-tokens": "9s" }), null);
  assert.equal(rate("chatgpt", { "x-ratelimit-limit-tokens": "10", "x-ratelimit-remaining-tokens": "1", "x-ratelimit-reset-tokens": "9s" }), null);
  for (const p of ["gemini", "chatgpt"]) {
    const { id } = store.putKey({ provider: p, account: p, label: p, secret: "x".repeat(12), plan: true });
    await left.read(id);
    assert.equal((await state())[id], undefined);
  }
  assert.equal(rate("openai", { "x-ratelimit-limit-tokens": "0", "x-ratelimit-remaining-tokens": "0", "x-ratelimit-reset-tokens": "" }), null);
  assert.equal(rate("anthropic", new Headers()), null);
});
