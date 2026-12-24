import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "./mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-scores-")));
const home = path.join(top, ".mun");
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = mock.url;
process.env.MUN_ANTHROPIC_URL = mock.url;

const old = Date.now() - 86400000;
const put = (file, data) => {
  fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
  fs.writeFileSync(path.join(home, file), JSON.stringify(data));
};
const total = (n) => ({ input: n * 1000, cached: 0, written: 0, output: n * 100, cost: n / 100, priced: true, saved: 0, cheap: 0 });
const was = (at, model, n) => ({ ...total(n), at, end: at + 5000, model, steps: 2 });
const edit = (id, at, undone, tool = "write_file") => ({ id, at, tool, label: "a.txt", files: [{ path: path.join(top, "a.txt"), show: "a.txt", before: null, after: "x" }], ...(undone && { undone: at + 9000 }) });
const lane = (id, model, n, more) => ({ id, as: "past", name: id, model, provider: "anthropic", free: false, dir: "1", state: "done", ms: 4000, since: 0, files: [], left: [], spent: total(n), ...more });
put("keys.json", [{ id: "k1", provider: "anthropic", label: "mine", secret: "sk-ant-old-112233", added: old }]);
put("agents.json", [{ id: "past", keyId: "k1", name: "Past", model: "claude-opus-5-5", cheap: "", role: "", folder: path.join(top, "past"), full: false, think: "medium", cap: 0, screen: false, plan: false, mcp: [], project: "main", added: old }]);
fs.mkdirSync(path.join(top, "past"), { recursive: true });
put("agents/past/spend.json", { total: total(9), runs: [was(old, "claude-opus-5-5", 2), was(old + 10000, "claude-opus-5-5", 4), was(old + 20000, "claude-opus-5-5", 1), was(old + 30000, "claude-opus-4-8", 1), was(old + 40000, "claude-opus-5-5", 1)] });
put("agents/past/undo/changes.json", [edit("c1", old + 100), edit("c2", old + 10100, true), edit("c3", old + 30100), edit("c4", old + 40100, false, "race")]);
put("races.json", [
  { id: "r1", project: "main", job: "old race", test: "npm test", folder: top, name: "x", status: "kept", winner: 0, at: old, go: old, end: old + 9000, why: "", lanes: [lane("l1", "claude-opus-5-5", 3, { test: { state: "pass", ms: 1 } }), lane("l2", "claude-haiku-5-5", 1, { test: { state: "fail", ms: 1 } })] },
  { id: "r2", project: "main", job: "gone", test: "", folder: top, name: "x", status: "dropped", at: old, go: old, end: old + 9000, why: "Its project was deleted.", lanes: [lane("l3", "claude-opus-5-5", 3), lane("l4", "claude-haiku-5-5", 1)] },
]);

const { start } = await import("../src/server.js");
const { all } = await import("../src/jobs.js");
const { score, ahead, mostly } = await import("../src/scores.js");
const { nameOf, scoresHtml, shortScore, find } = await import("../web/scores.js");
const share = await import("../src/share.js");
const server = await start({ port: 0 });

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

const sh = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=Me", "-c", "user.email=me@x", ...args], { encoding: "utf8" }).trim();
const write = (file, content) => [{ tool: "write_file", input: { path: file, content } }];
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];
const mine = (id) => all().filter((j) => j.agent === id);
const row = async (model) => (await api("GET", "/api/scores")).rows.find((r) => r.model === model);
const idle = (id) => until(async () => {
  const { agent, spend } = await api("GET", `/api/agents/${id}`);
  return agent.status !== "working" && spend.runs.at(-1)?.end && agent;
});
const add = (name, model, more = {}) => api("POST", "/api/agents", { keyId: "k1", name, model, ...more });

async function job(a, ...steps) {
  const had = (await api("GET", `/api/agents/${a.id}`)).spend.runs.length;
  mock.queue.by[a.name] = steps;
  await api("POST", "/api/chat", { to: a.name, text: "go" });
  return until(async () => {
    const { agent, spend } = await api("GET", `/api/agents/${a.id}`);
    return spend.runs.length > had && spend.runs.at(-1).end && ["idle", "error"].includes(agent.status) && agent;
  });
}

test.after(() => {
  server.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true });
});

test("old runs and races count where mun really knows how they went", async () => {
  const s = await api("GET", "/api/scores");
  const opus = s.rows.find((r) => r.model === "claude-opus-5-5");
  assert.deepEqual([opus.jobs, opus.kept, opus.judged, opus.won, opus.raced, opus.passed, opus.tested], [3, 1, 2, 1, 1, 1, 1]);
  assert.ok(Math.abs(opus.cost - 0.03) < 1e-9);
  assert.equal(opus.tokens, 3300);
  assert.equal(opus.ms, 4000);
  const haiku = s.rows.find((r) => r.model === "claude-haiku-5-5");
  assert.deepEqual([haiku.jobs, haiku.judged, haiku.won, haiku.raced, haiku.passed, haiku.tested], [1, 0, 0, 1, 0, 1]);
  assert.equal(s.rows.length, 2);
});

test("a job that changes files counts as kept until you undo it", async () => {
  const a = await add("Ada", "claude-sonnet-5-5");
  await job(a, say("Hello."));
  assert.equal(mine(a.id).length, 0);
  assert.equal(await row("claude-sonnet-5-5"), undefined);

  await job(a, write("a.txt", "one"), write("b.txt", "two"), say("Done."));
  let r = await row("claude-sonnet-5-5");
  assert.deepEqual([r.jobs, r.kept, r.judged, r.pay], [1, 1, 1, "paid"]);
  assert.equal(r.tokens, 360);
  assert.ok(r.cost > 0 && r.ms > 0);

  const { changes } = await api("GET", `/api/agents/${a.id}/changes`);
  await api("POST", `/api/agents/${a.id}/undo`, { change: changes.at(-1).id });
  r = await row("claude-sonnet-5-5");
  assert.deepEqual([r.jobs, r.kept, r.judged], [1, 0, 1]);

  await job(a, write("c.txt", "three"), say("Done."));
  r = await row("claude-sonnet-5-5");
  assert.deepEqual([r.jobs, r.kept, r.judged], [2, 1, 2]);
  await api("DELETE", `/api/agents/${a.id}`);
  assert.equal((await row("claude-sonnet-5-5")).jobs, 2);
});

test("a job that hits an error goes on after Retry and stays one job", async () => {
  const a = await add("Eve", "claude-opus-4-7");
  mock.queue.by.Eve = [write("a.txt", "one")];
  mock.queue.fail.anthropic = (body) => JSON.stringify(body.system).includes("You are Eve,") && JSON.stringify(body.messages).includes("tool_result") && { status: 400, body: { type: "error", error: { type: "invalid_request_error", message: "no" } } };
  await api("POST", "/api/chat", { to: "Eve", text: "go" });
  await until(async () => (await api("GET", `/api/agents/${a.id}`)).agent.status === "error");
  assert.equal(await row("claude-opus-4-7"), undefined);
  delete mock.queue.fail.anthropic;
  mock.queue.by.Eve = [write("b.txt", "two"), say("Done.")];
  await api("POST", `/api/agents/${a.id}/retry`);
  await until(async () => (await row("claude-opus-4-7"))?.jobs === 1);
  assert.equal(mine(a.id).length, 1);
});

test("a job you stop counts only when you undo it", async () => {
  const a = await add("Sid", "claude-opus-4-6");
  mock.queue.by.Sid = [write("a.txt", "one"), [{ tool: "run_command", input: { command: "echo hi", reason: "x" } }]];
  await api("POST", "/api/chat", { to: "Sid", text: "go" });
  await until(async () => (await api("GET", "/api/state")).requests.length);
  await api("POST", `/api/agents/${a.id}/stop`);
  await idle(a.id);
  await until(() => mine(a.id)[0].state === "stopped");
  assert.equal(await row("claude-opus-4-6"), undefined);
  const { changes } = await api("GET", `/api/agents/${a.id}/changes`);
  await api("POST", `/api/agents/${a.id}/undo`, { change: changes[0].id });
  const r = await row("claude-opus-4-6");
  assert.deepEqual([r.jobs, r.kept, r.judged], [1, 0, 1]);
});

test("work on a branch waits until it's merged", async () => {
  const repo = path.join(top, "repo");
  fs.mkdirSync(repo);
  sh(repo, "init", "-q", "-b", "main");
  sh(repo, "config", "user.name", "Me");
  sh(repo, "config", "user.email", "me@x");
  fs.writeFileSync(path.join(repo, "a.txt"), "one\n");
  sh(repo, "add", "-A");
  sh(repo, "commit", "-qm", "first");
  const a = await add("Git", "claude-opus-5", { repo });
  await job(a, write("a.txt", "two\n"), say("Done."));
  await until(() => mine(a.id)[0].git.sha);
  let r = await row("claude-opus-5");
  assert.deepEqual([r.jobs, r.judged, r.waiting], [1, 0, 1]);
  assert.equal((await api("POST", `/api/agents/${a.id}/git/merge`)).error, undefined);
  r = await row("claude-opus-5");
  assert.deepEqual([r.jobs, r.kept, r.judged, r.waiting], [1, 1, 1, 0]);
});

test("a cheap model is part of the row and a switch partway leaves the job out", async () => {
  const a = await add("Cheap", "claude-sonnet-5", { cheap: "claude-haiku-4-5" });
  await job(a, write("a.txt", "one"), say("Done."));
  const r = await row("claude-sonnet-5");
  assert.equal(r.helper, "claude-haiku-4-5");
  assert.equal(r.jobs, 1);

  const b = await add("Mix", "claude-sonnet-4-6");
  mock.queue.by.Mix = [[{ tool: "run_command", input: { command: "echo hi", reason: "x" } }], write("a.txt", "one"), say("Done.")];
  await api("POST", "/api/chat", { to: "Mix", text: "go" });
  const [ask] = await until(async () => {
    const { requests } = await api("GET", "/api/state");
    return requests.length && requests;
  });
  await api("PATCH", `/api/agents/${b.id}`, { model: "claude-opus-4-8" });
  await api("POST", `/api/requests/${ask.id}`, { choice: "deny" });
  await until(() => mine(b.id)[0]?.state === "done");
  const s = await api("GET", "/api/scores");
  assert.equal(s.mixed, 1);
  assert.ok(!s.rows.some((x) => ["claude-sonnet-4-6", "claude-opus-4-8"].includes(x.model)));
});

test("local models are free and a model with no price says so", async () => {
  const l = await api("POST", "/api/agents", { keyId: "local", name: "Loc", model: "qwen3:8b" });
  const keyed = await api("POST", "/api/keys", { provider: "ollama", label: "Box", url: mock.url });
  await api("PATCH", `/api/agents/${l.id}`, { keyId: keyed.id });
  mock.queue.ollama.push(write("a.txt", "one"), say("Done."));
  await job(l);
  const r = await row("qwen3:8b");
  assert.deepEqual([r.provider, r.pay, r.cost], ["ollama", "free", null]);
  const a = await add("New", "claude-next-9");
  await job(a, write("a.txt", "one"), say("Done."));
  const n = await row("claude-next-9");
  assert.deepEqual([n.pay, n.cost], ["unknown", null]);
  const html = scoresHtml(await api("GET", "/api/scores"), look);
  assert.match(html, /Price unknown/);
  assert.doesNotMatch(html, /\$0(?!\.)/);
});

test("a race counts for each model and undoing the kept copy takes the win back", async () => {
  const [a, b] = [await add("Fin", "claude-fable-5"), await add("Gus", "claude-fable-5-1")];
  const dir = path.join(top, "raced");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "n.txt"), "one\n");
  mock.queue.by.Fin = [write("n.txt", "two\n"), say("Fin is done.")];
  mock.queue.by.Gus = [write("n.txt", "three\n"), say("Gus is done.")];
  const { id } = await api("POST", "/api/races", { job: "Count", ids: [a.id, b.id], folder: dir, project: "main" });
  await until(async () => {
    const r = (await api("GET", "/api/state")).races.find((r) => r.id === id);
    return r.status === "open" && r.lanes.every((l) => l.state === "done" && l.count === 1);
  });
  assert.equal(await row("claude-fable-5"), undefined);
  await api("POST", `/api/races/${id}/1/keep`);
  let [f, g] = [await row("claude-fable-5"), await row("claude-fable-5-1")];
  assert.deepEqual([f.jobs, f.won, f.raced, f.judged], [1, 0, 1, 0]);
  assert.deepEqual([g.jobs, g.won, g.raced, g.judged], [1, 1, 1, 0]);
  assert.ok(g.cost > 0 && g.tokens > 0 && g.ms > 0);
  await api("POST", `/api/races/${id}/undo`);
  g = await row("claude-fable-5-1");
  assert.deepEqual([g.jobs, g.won, g.raced], [1, 0, 1]);
});

test("working until a test passes is one job, and giving up counts as a failed test", async () => {
  const check = "const fs = require('fs');\nif (fs.readFileSync('n.txt', 'utf8') !== '3') {\n  console.error('Error: got ' + fs.readFileSync('n.txt', 'utf8'));\n  process.exit(1);\n}\n";
  const go = async (name, model, tries, ...steps) => {
    const a = await add(name, model, { full: true });
    fs.writeFileSync(path.join(a.folder, "check.js"), check);
    fs.writeFileSync(path.join(a.folder, "n.txt"), "0");
    mock.queue.by[name] = steps;
    await api("POST", `/api/agents/${a.id}/goal`, { text: "Fix it", command: "node check.js", tries });
    await until(async () => (await api("GET", "/api/state")).goals.find((g) => g.agentId === a.id && ["pass", "stop"].includes(g.state)));
    return a;
  };
  const a = await go("Hal", "claude-opus-4-5", 5, write("n.txt", "1"), say("ok"), write("n.txt", "2"), say("ok"), write("n.txt", "3"), say("ok"));
  const r = await row("claude-opus-4-5");
  assert.deepEqual([r.jobs, r.kept, r.judged, r.passed, r.tested, r.tokens], [1, 1, 1, 1, 1, 720]);
  assert.equal(mine(a.id).length, 1);
  const b = await go("Ivy", "claude-haiku-5-5-preview", 1, say("All good."));
  const s = await row("claude-haiku-5-5-preview");
  assert.deepEqual([s.jobs, s.judged, s.passed, s.tested], [1, 0, 0, 1]);
  assert.equal(mine(b.id).length, 1);
  await go("Jo", "gpt-6-sol", 1, write("check.js", ""), say("ok"));
  const t = await row("gpt-6-sol");
  assert.deepEqual([t.jobs, t.kept, t.tested], [1, 1, 0]);
});

test("shared runs and exported teams carry no scores", async () => {
  const [a] = (await api("GET", "/api/state")).agents;
  const packed = JSON.stringify(await api("GET", "/api/projects/main/team"));
  const page = share.page(a, [{ type: "text", text: "hi", at: 1 }]).html;
  for (const text of [packed, page]) assert.doesNotMatch(text, /judged|"undone":true|jobs\.json|scores/i);
  assert.doesNotMatch(fs.readFileSync(path.join(home, "jobs.json"), "utf8"), /sk-ant|Count|"go"/);
});

const look = { esc: String, names: { anthropic: "Anthropic", openrouter: "OpenRouter", ollama: "Ollama" }, money: (n) => (n ? (n < 0.01 ? "<$0.01" : `$${n.toFixed(2)}`) : "$0"), kilo: String, span: (n) => `${n / 1000}s` };
let seq = 0;
const by = (model, cost, more = {}) => [{ provider: "anthropic", host: "", model, helper: "", input: 100, output: 10, cost, pay: "paid", ...more }];
const solo = (model, good, bad, cost, more) => Array.from({ length: good + bad }, (_, i) => ({ id: `s${seq++}`, state: "done", changed: true, undone: i >= good, ms: 1000, by: by(model, cost, more) }));
const race = (won, lost) => {
  const id = `race${seq++}`;
  return [{ race: id, state: "done", won: true, ms: 1000, by: by(won, 0.1) }, { race: id, state: "done", won: false, ms: 1000, by: by(lost, 0.1) }];
};

test("no model is named best on too few jobs or a small gap", () => {
  let s = score([...solo("a", 4, 0, 0.1), ...solo("b", 0, 4, 0.1)]);
  assert.equal(s.best, "");
  assert.deepEqual(s.top, []);
  assert.match(scoresHtml(s, look), /Too early to pick one/);
  s = score([...solo("a", 5, 1, 0.1), ...solo("b", 4, 2, 0.04)]);
  assert.equal(s.best, "");
  assert.equal(s.top.length, 2);
  assert.match(scoresHtml(s, look), /No clear best yet.*too close to call.*b<\/span> costs the least/s);
  s = score([...solo("a", 14, 1, 0.1), ...solo("b", 5, 10, 0.1), ...solo("c", 2, 0, 0.1)]);
  assert.deepEqual(s.rows.map((r) => r.model), ["a", "b", "c"]);
  assert.ok(s.rows[0].best);
  assert.match(scoresHtml(s, look), /a<\/span> is doing best on your jobs/);
});

test("races between two models decide only when they agree with the rest", () => {
  const wins = Array.from({ length: 7 }, () => race("a", "b")).flat();
  assert.equal(score(wins).rows.find((r) => r.best).model, "a");
  assert.equal(score([...wins, ...solo("a", 2, 10, 0.1), ...solo("b", 12, 0, 0.1)]).best, "");
});

test("a model that costs more without doing better is pointed out", () => {
  let s = score([...solo("big", 9, 1, 0.6), ...solo("small", 9, 1, 0.1)]);
  assert.equal(Math.round(s.rows.find((r) => r.model === "big").over.times), 6);
  assert.match(scoresHtml(s, look), /Costs about 6 times as much as <span class="mono">small/);
  s = score([...solo("big", 3, 9, 0.6), ...solo("small", 12, 0, 0.1)]);
  assert.match(scoresHtml(s, look), /Costs more than <span class="mono">small<\/span> and does worse/);
  s = score([...solo("big", 9, 1, 0.6), ...solo("home", 9, 1, 0, { provider: "ollama", pay: "free" })]);
  assert.match(scoresHtml(s, look), /home<\/span> is free, and this isn't clearly better/);
  s = score([...solo("big", 9, 1, 0, { pay: "plan" }), ...solo("small", 9, 1, 0.1), ...solo("odd", 9, 1, 9, { pay: "unknown" })]);
  assert.ok(s.rows.every((r) => !r.over));
});

test("the same model on two services keeps two rows and tags and dates are tidied", () => {
  assert.equal(nameOf("ollama", "qwen3:latest"), "qwen3");
  assert.equal(nameOf("ollama", "qwen3:8b"), "qwen3:8b");
  assert.equal(nameOf("anthropic", "claude-haiku-4-5-20251001"), "claude-haiku-4-5");
  assert.equal(nameOf("openai", "gpt-4o-2024-08-06"), "gpt-4o");
  const s = score([...solo("m", 9, 0, 0.1), ...solo("m", 2, 9, 0.1, { provider: "openrouter" })]);
  assert.equal(s.rows.length, 2);
  assert.match(scoresHtml(s, look), /m on Anthropic<\/span> is doing best/);
  assert.equal(find(s.rows, { provider: "openrouter" }, "m", "").kept, 2);
  assert.equal(shortScore(s.rows[0], look, s.few), "On your 9 jobs: kept 9 of 9, $0.10 a job.");
  assert.equal(shortScore(score(solo("m", 1, 0, 0.1)).rows[0], look, 5), "Only 1 job so far: kept 1 of 1, $0.10 a job.");
});

test("the odds match a direct count", () => {
  assert.ok(Math.abs(ahead(3, 6, 3, 6) - 0.5) < 1e-9);
  assert.ok(ahead(10, 10, 6, 10) > 0.95);
  assert.ok(ahead(5, 5, 4, 5) < 0.9);
  assert.ok(Math.abs(mostly(4, 1) - 57 / 64) < 1e-3);
  assert.ok(Math.abs(mostly(2, 2) - 0.5) < 1e-9);
});
