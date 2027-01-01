import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mockServer } from "./mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-boss-crash-")));
const mock = await mockServer();
const main = new URL("../src/server.js", import.meta.url).href;
const cwd = path.join(top, "shop");
fs.mkdirSync(cwd);
fs.writeFileSync(path.join(cwd, "a.txt"), "one\n");
for (const a of [["init", "-q", "-b", "main"], ["config", "user.name", "Test"], ["config", "user.email", "test@example.com"], ["add", "."], ["commit", "-qm", "first"]]) execFileSync("git", a, { cwd });

let app;

async function open() {
  const child = spawn(process.execPath, ["--input-type=module", "-e", `const { start } = await import(${JSON.stringify(main)}); const s = await start({ port: 0, quiet: true }); console.log(JSON.stringify({ port: s.address().port, token: s.token }));`], { cwd: path.dirname(fileURLToPath(main)), env: { ...process.env, MUN_HOME: path.join(top, ".mun"), MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: mock.url }, stdio: ["ignore", "pipe", "inherit"] });
  const line = await new Promise((done) => {
    let text = "";
    child.stdout.on("data", (c) => (text += c).includes("}\n") && done(text.slice(text.indexOf('{"port"'))));
  });
  app = { child, ...JSON.parse(line.split("\n")[0]) };
}

const kill = () => new Promise((done) => app.child.once("exit", done) && app.child.kill("SIGKILL"));

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${app.port}${url}`, { method, headers: { "x-mun-token": app.token, "content-type": "application/json", connection: "close" }, body: data ? JSON.stringify(data) : undefined });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error);
  return out;
}

async function until(check, ms = 20000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
    const out = check(await api("GET", "/api/state"));
    if (out) return out;
  }
  throw new Error(`timed out waiting for ${check}`);
}

const says = (name, ...steps) => (mock.queue.by[name] ||= []).push(...steps);
const use = (tool, input) => ({ tool, input });
const job = (s, name) => s.boss.jobs.findLast((j) => j.name === name);

test.after(async () => {
  await kill();
  mock.server.closeAllConnections();
  mock.server.close();
  await fs.promises.rm(top, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
});

test("a crash keeps what waits, and it goes on after", async () => {
  await open();
  const { id: keyId } = await api("POST", "/api/keys", { provider: "anthropic", label: "Work", secret: "sk-ant-test-crash-998877665544" });
  await api("POST", "/api/agents", { keyId, name: "Ada", model: "claude-test", repo: cwd });
  says("the boss chat", [use("start_agent", { name: "first", job: "First.", where: "shop" }), use("start_agent", { name: "second", job: "Second.", where: "shop", after: ["first"] })]);
  says("first", [use("run_command", { command: "sleep 30", reason: "x" })]);
  await api("POST", "/api/boss", { text: "do first, then second" });
  await until((s) => s.requests.length && job(s, "second")?.state === "later");
  await kill();
  await open();
  const s = await api("GET", "/api/state");
  assert.equal(job(s, "second").state, "later");
  assert.ok(!s.agents.some((a) => a.name === "second"));
  assert.ok(s.boss.agent);
  assert.equal(job(s, "first").state, "stuck");
  assert.match(job(s, "first").line, /mun closed/);
  assert.equal(s.agents.find((a) => a.name === "first").status, "idle");
  says("first", [{ text: "First is done." }]);
  says("second", [{ text: "Second is done." }]);
  await api("POST", "/api/chat", { to: "first", text: "go on" });
  await until((s) => job(s, "second").state === "done");
});

test("a compare waits for the ones a crash cut, and nothing starts by itself", async () => {
  says("the boss chat", [use("start_agent", { name: "left", job: "Left.", where: "shop" }), use("start_agent", { name: "right", job: "Right.", where: "shop" }), use("wake_me", { agents: ["left", "right"], for: "Say which is better." })]);
  says("left", [{ text: "Left is done." }]);
  says("right", [use("run_command", { command: "sleep 30", reason: "x" })]);
  await api("POST", "/api/boss", { text: "try two ways and tell me which is better" });
  await until((s) => s.requests.length && job(s, "left")?.state === "done");
  await kill();
  await open();
  const n = mock.seen.length;
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(mock.seen.length, n);
  says("right", [{ text: "Right is done." }]);
  says("the boss chat", [{ text: "Right is better." }]);
  const { agents } = await api("GET", "/api/state");
  await api("POST", `/api/agents/${agents.find((a) => a.name === "right").id}/resume`);
  await until((s) => job(s, "right").state === "done");
  await until(() => mock.seen.slice(n).some((x) => /Say which is better/.test(JSON.stringify(x.body?.messages?.at(-1) || ""))));
});

test("one that ended while mun was closing shows how it ended when mun opens", async () => {
  says("the boss chat", [use("start_agent", { name: "third", job: "Third.", where: "shop" })]);
  says("third", [{ text: "Third is done." }]);
  await api("POST", "/api/boss", { text: "do third" });
  await until((s) => job(s, "third")?.state === "done");
  await kill();
  const file = path.join(top, ".mun", "boss.json");
  const book = JSON.parse(fs.readFileSync(file, "utf8"));
  const j = book.jobs.findLast((j) => j.name === "third");
  Object.assign(j, { state: "on", end: 0, said: "" });
  fs.writeFileSync(file, JSON.stringify(book));
  await open();
  const s = await until((s) => job(s, "third").state === "done" && s);
  assert.equal(job(s, "third").said, "Third is done.");
});

test("one mun never got to start says so when mun opens again", async () => {
  await kill();
  const file = path.join(top, ".mun", "boss.json");
  const book = JSON.parse(fs.readFileSync(file, "utf8"));
  const { agentId, ...rest } = book.jobs[0];
  book.jobs.push({ ...rest, id: "aaaabbbbcccc", name: "halfway", state: "on", end: 0, after: [] });
  fs.writeFileSync(file, JSON.stringify(book));
  await open();
  const s = await until((s) => job(s, "halfway")?.state !== "on" && s);
  assert.equal(job(s, "halfway").state, "stuck");
  assert.match(job(s, "halfway").line, /closed before it could start/);
});
