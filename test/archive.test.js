import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-archive-")));
const home = path.join(top, ".mun");
const mock = await mockServer();
Object.assign(process.env, { MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9" });
const store = await import("../src/store.js");
const agents = await import("../src/agent.js");
const schedule = await import("../src/schedule.js");
const archive = await import("../src/archive.js");
const { start } = await import("../src/server.js");
const server = await start({ port: 0, quiet: true });
const keyId = store.addKey({ provider: "anthropic", label: "x", secret: "sk-ant-test-archive-1" });
const sh = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const say = (text) => [{ text }];
let n = 0;

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data && JSON.stringify(data) });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error);
  return out;
}

async function until(check, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
}

function repo() {
  const dir = path.join(top, `repo${++n}`);
  fs.mkdirSync(dir);
  sh(dir, "init", "-q", "-b", "main");
  sh(dir, "config", "core.autocrlf", "false");
  for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"]]) sh(dir, "config", k, v);
  fs.writeFileSync(path.join(dir, "a.txt"), "one\n");
  fs.writeFileSync(path.join(dir, ".gitignore"), "node_modules\n*.db\n");
  sh(dir, "add", "-A");
  sh(dir, "commit", "-qm", "first");
  return dir;
}

const make = (name, more) => api("POST", "/api/agents", { name, keyId, model: "claude-test", ...more });
const state = () => api("GET", "/api/state");
const ask = async (a, text, ...answers) => {
  mock.queue.by[a.name] = answers;
  await api("POST", "/api/chat", { to: a.name, text, project: a.project || "main" });
};
const calm = (id) => until(() => agents.get(id).status === "idle" && !agents.get(id).running);
const put = (id) => api("POST", `/api/agents/${id}/archive`);
const bring = (id) => api("POST", `/api/agents/${id}/unarchive`);

test.after(() => {
  server.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("an archived agent is out of the way with its chat, folder and branch kept, and comes back as it was", async () => {
  const dir = repo();
  const a = await make("Ada", { repo: dir });
  await ask(a, "remember the blue door", say("I will."));
  await calm(a.id);
  const had = (await api("GET", `/api/agents/${a.id}`)).events;
  fs.writeFileSync(path.join(a.folder, "b.txt"), "not saved yet\n");
  await api("POST", `/api/agents/${a.id}/memory`, { note: "likes doors" });
  await put(a.id);
  const now = await state();
  assert.deepEqual([now.agents.length, now.archived.map((x) => [x.name, x.repos[0].branch, x.freed])], [0, [["Ada", "mun/ada", 0]]]);
  assert.equal(sh(dir, "show", "mun/ada:b.txt"), "not saved yet");
  assert.ok(fs.existsSync(a.folder));
  assert.deepEqual((await api("POST", "/api/search", { q: "blue door" })).hits.map((h) => h.text), ["remember the blue door"]);
  const page = await api("GET", `/api/archived/${a.id}`);
  assert.deepEqual([page.events, page.agent.name, page.files.includes("b.txt")], [had, "Ada", true]);
  await assert.rejects(api("GET", `/api/agents/${a.id}`), /No such agent/);
  await assert.rejects(api("POST", "/api/chat", { to: "Ada", text: "hi" }), /No agent has that name/);
  await assert.rejects(put(a.id), /No such agent/);
  await bring(a.id);
  const back = await api("GET", `/api/agents/${a.id}`);
  assert.deepEqual([back.agent.name, back.agent.status, back.agent.cut, back.events, back.notes.map((x) => x.text || x)], ["Ada", "idle", false, had, ["likes doors"]]);
  assert.deepEqual((await state()).archived, []);
  await ask(a, "what door?", say("The blue one."));
  await until(async () => (await state()).chat.some((m) => m.text === "The blue one."));
  assert.match(JSON.stringify(mock.seen.at(-1).body.messages), /remember the blue door/);
});

test("one that's working stops, and goes on with what it had when it's back", async () => {
  const a = await make("Bea");
  await ask(a, "count to ten", Object.assign(say("one"), { pace: 3000 }));
  await until(() => JSON.stringify(mock.seen.at(-1).body.messages || "").includes("count to ten"));
  await ask(a, "then backwards", say("Counted."));
  await put(a.id);
  const seen = mock.seen.length;
  await bring(a.id);
  const back = await api("GET", `/api/agents/${a.id}`);
  assert.deepEqual([back.agent.cut, back.agent.queued, back.events.at(-1).text], [true, 1, "Archived while Bea was working."]);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(mock.seen.length, seen);
  await api("POST", `/api/agents/${a.id}/resume`);
  await until(async () => (await state()).chat.some((m) => m.text === "Counted."));
  const sent = JSON.stringify(mock.seen.at(-1).body.messages);
  for (const text of ["count to ten", "then backwards"]) assert.ok(sent.includes(text), text);
});

test("freeing space says what goes with the folder, and the branch brings the rest back", async () => {
  const dir = repo();
  const a = await make("Cy", { repo: dir });
  fs.mkdirSync(path.join(a.folder, "node_modules", "big"), { recursive: true });
  fs.writeFileSync(path.join(a.folder, "node_modules", "big", "x.js"), "x".repeat(300000));
  fs.writeFileSync(path.join(a.folder, "local.db"), "rows");
  fs.writeFileSync(path.join(a.folder, "c.txt"), "work\n");
  await assert.rejects(api("POST", `/api/agents/${a.id}/free`), /isn't in the archive/);
  await put(a.id);
  const loss = await api("GET", `/api/agents/${a.id}/loss`);
  assert.deepEqual([loss.lost, loss.more, loss.repos.map((r) => [r.branch, r.ahead])], [["local.db"], 0, [["mun/cy", 1]]]);
  const { sizes } = await api("GET", "/api/archived");
  assert.ok(sizes[a.id].free >= 300000 && sizes[a.id].all >= sizes[a.id].free, JSON.stringify(sizes));
  const after = await api("POST", `/api/agents/${a.id}/free`);
  assert.ok(after.freed && after.size.free < 1000, JSON.stringify(after));
  assert.ok(!fs.existsSync(a.folder));
  assert.equal(sh(dir, "show", "mun/cy:c.txt"), "work");
  assert.ok(!sh(dir, "worktree", "list").includes(a.id));
  assert.deepEqual((await api("GET", `/api/archived/${a.id}`)).files, []);
  await bring(a.id);
  assert.equal(fs.readFileSync(path.join(a.folder, "c.txt"), "utf8"), "work\n");
  assert.equal(sh(a.folder, "rev-parse", "--abbrev-ref", "HEAD"), "mun/cy");
  assert.equal((await api("GET", `/api/agents/${a.id}/git`)).ahead, 1);
});

test("a freed one whose branch or repo is gone says so", async () => {
  const dir = repo();
  const a = await make("Dee", { repo: dir });
  await put(a.id);
  await api("POST", `/api/agents/${a.id}/free`);
  sh(dir, "worktree", "add", "-q", path.join(top, "mine"), "mun/dee");
  await assert.rejects(bring(a.id), /^Error: mun\/dee is open in another folder\. Switch that one to another branch first\.$/);
  sh(dir, "worktree", "remove", "--force", path.join(top, "mine"));
  fs.renameSync(dir, `${dir}-moved`);
  await assert.rejects(bring(a.id), /is gone, and Dee's branch was in there\. Put the repo back first\./);
  fs.renameSync(`${dir}-moved`, dir);
  sh(dir, "branch", "-D", "mun/dee");
  await bring(a.id);
  assert.equal((await api("GET", `/api/agents/${a.id}`)).events.at(-1).text, "mun/dee was gone from the repo, so Dee starts again from main.");
  assert.equal(fs.readFileSync(path.join(a.folder, "a.txt"), "utf8"), "one\n");
});

test("a name that was taken since gets a number, and there's still one lead", async () => {
  const p = await api("POST", "/api/projects", { name: "Side" });
  const a = await make("Eli", { project: p.id });
  await api("PATCH", `/api/agents/${a.id}`, { lead: true });
  await put(a.id);
  const b = await make("Eli", { project: p.id });
  await api("PATCH", `/api/agents/${b.id}`, { lead: true });
  await bring(a.id);
  const mine = (await state()).agents.filter((x) => x.project === p.id);
  assert.deepEqual(store.listAgents().slice(-2).map((x) => x.name), ["Eli", "Eli 2"]);
  assert.deepEqual(mine.map((x) => [x.name, x.lead]), [["Eli", true], ["Eli 2", false]]);
});

test("schedules rest while it's away, and nothing missed runs when it's back", async () => {
  const a = await make("Fay");
  const once = await api("POST", `/api/agents/${a.id}/schedules`, { text: "once", repeat: "once", at: new Date(Date.now() + 60000).toISOString() });
  await api("POST", `/api/agents/${a.id}/schedules`, { text: "hourly", repeat: "hour", time: "00:10" });
  assert.equal(once.schedules.length, 1);
  await put(a.id);
  const ran = [];
  schedule.tick((s) => ran.push(s.text), Date.now() + 5 * 36e5);
  assert.deepEqual(ran, []);
  for (const s of store.listSchedules()) if (s.repeat === "once") s.at = s.next = Date.now() - 1000;
  await bring(a.id);
  const { schedules, events } = await api("GET", `/api/agents/${a.id}`);
  assert.deepEqual(schedules.map((s) => s.text), ["hourly"]);
  assert.ok(schedules[0].next > Date.now());
  assert.match(events.at(-1).text, /^The run set for .+ came up while it was archived, so it didn't run\.$/);
});

test("what it spent stays with the project the whole time", async () => {
  const p = await api("POST", "/api/projects", { name: "Money" });
  const a = await make("Gus", { project: p.id });
  await ask({ ...a, project: p.id }, "hi", say("Hello."));
  await until(() => agents.get(a.id).spend.total.output > 0 && !agents.get(a.id).running);
  const was = agents.projectSpent(p.id);
  await put(a.id);
  assert.equal(agents.projectSpent(p.id), was);
  await bring(a.id);
  assert.ok(Math.abs(agents.projectSpent(p.id) - was) < 1e-9);
  assert.equal(store.getProject(p.id).past.output, 0);
});

test("one in a race or a merge isn't archived until that's over", async () => {
  const [a, b] = [await make("Hal"), await make("Ivy")];
  mock.queue.by.Hal = [Object.assign(say("x"), { pace: 5000 })];
  mock.queue.by.Ivy = [Object.assign(say("x"), { pace: 5000 })];
  const r = await api("POST", "/api/races", { job: "go", ids: [a.id, b.id], folder: a.folder });
  await assert.rejects(put(a.id), /^Error: Hal is in a race\. Finish or drop the race first\.$/);
  await until(async () => (await state()).races.find((x) => x.id === r.id).status === "open");
  await api("POST", `/api/races/${r.id}/drop`);
  await put(a.id);
});

test("mun opens again with the archive as it was, and finishes freeing one it was killed in", async () => {
  const dir = repo();
  const a = await make("Jo", { repo: dir });
  await put(a.id);
  store.updateAgent(a.id, { freed: Date.now() });
  agents.runners.clear();
  agents.boot();
  assert.ok(!agents.get(a.id));
  await archive.boot();
  assert.ok(!fs.existsSync(a.folder));
  await bring(a.id);
  assert.ok(fs.existsSync(path.join(a.folder, "a.txt")));
});

test("deleting says what isn't merged and leaves that branch, also from the archive", async () => {
  const dir = repo();
  const [a, b] = [await make("Kit", { repo: dir }), await make("Lou", { repo: dir })];
  fs.writeFileSync(path.join(a.folder, "k.txt"), "k\n");
  await put(a.id);
  await put(b.id);
  assert.deepEqual((await api("GET", `/api/agents/${a.id}/loss`)).repos.map((r) => [r.branch, r.base, r.ahead]), [["mun/kit", "main", 1]]);
  assert.deepEqual((await api("GET", `/api/agents/${b.id}/loss`)).repos.map((r) => r.ahead), [0]);
  await api("POST", `/api/agents/${b.id}/free`);
  const kept = path.join(home, "agents", a.id);
  for (const x of [a, b]) await api("DELETE", `/api/agents/${x.id}`);
  await until(() => sh(dir, "branch", "--list", "mun/lou") === "" && !fs.existsSync(kept) && !fs.existsSync(a.folder));
  assert.equal(sh(dir, "show", "mun/kit:k.txt"), "k");
  assert.ok(!(await state()).archived.some((x) => [a.id, b.id].includes(x.id)));
});

test("a project takes its archived agents with it", async () => {
  const p = await api("POST", "/api/projects", { name: "Gone" });
  const a = await make("Mia", { project: p.id });
  await put(a.id);
  await api("DELETE", `/api/projects/${p.id}`);
  assert.equal(store.getAgentData(a.id), undefined);
});
