import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-agent-edges-")));
Object.assign(process.env, { MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9" });
const store = await import("../src/store.js");
const agents = await import("../src/agent.js");
const { make } = await import("../src/agent/start.js");

let n = 0;
const base = { keyId: "test", model: "mun-test" };
const saved = (name, files, more) => {
  const a = store.addAgent({ ...base, name, ...more });
  const dir = store.agentDir(a.id);
  for (const [f, x] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), f.endsWith("l") ? x.map((l) => JSON.stringify(l)).join("\n") + "\n" : JSON.stringify(x));
  return make(a);
};
const create = (more) => agents.get(agents.create({ ...base, name: `A${++n}`, ...more }).id);
const until = async (check) => {
  for (let i = 0; i < 300 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(check());
};

test.after(() => fs.rmSync(home, { recursive: true, force: true }));

test("an agent's page says what it did last after mun opens again", () => {
  const msg = (more) => ({ n: 9, at: 1, type: "msg", dir: "out", to: "user", text: "hi", ...more });
  const tool = { n: 8, at: 1, type: "tool", name: "read_file", label: "a.txt", status: "done" };
  assert.equal(saved("L1", { "events.jsonl": [tool, msg()] }).last, "message to you");
  assert.equal(saved("L2", { "events.jsonl": [tool, msg({ to: "Bo" })] }).last, "message to Bo");
  assert.equal(saved("L3", { "events.jsonl": [tool, msg({ dir: "in" })] }).last, "read file a.txt");
  assert.equal(saved("L4", { "events.jsonl": [{ ...tool, label: "" }] }).last, "read file");
  assert.equal(saved("L5", {}).last, "");
});

test("a thought a crash cut off doesn't look like it's still going", () => {
  const { events } = saved("T1", { "events.jsonl": [{ n: 1, at: 5, type: "thinking", text: "hm", end: 7 }, { n: 2, at: 8, type: "thinking", text: "so" }, { n: 3, at: 9, type: "text", text: "x" }] });
  assert.deepEqual(events.map((e) => [e.end, e.cut]), [[7, undefined], [8, true], [undefined, undefined]]);
});

test("a paused agent is still paused after mun opens again, and one that waited for its limit waits for you", () => {
  const paused = saved("P1", { "rest.json": { status: "paused", until: 0, again: true, reply: { owe: "user", hop: 3 } } });
  assert.deepEqual([paused.status, paused.paused, paused.again, paused.until, paused.owe, paused.hop], ["paused", true, true, 0, "user", 3]);
  const until = Date.now() + 5e6;
  const limit = saved("P2", { "rest.json": { status: "limit", until, again: true, reply: {} } });
  assert.deepEqual([limit.status, limit.cut, limit.until, limit.events.at(-1).text], ["idle", true, 0, "mun closed while P2 was waiting for its limit."]);
  const budget = saved("P3", { "rest.json": { status: "budget", until, again: true, reply: {} } });
  assert.deepEqual([budget.status, budget.until], ["budget", 0]);
});

test("work a crash cut off says so once and can go on", () => {
  const tool = { n: 1, at: 1, type: "tool", name: "run_command", label: "make", status: "running" };
  const r = saved("C1", { "events.jsonl": [tool], working: "" });
  assert.deepEqual([r.status, r.cut], ["idle", true]);
  assert.deepEqual([r.events[0].status, r.events[0].output], ["failed", "mun closed before this finished."]);
  assert.match(r.events[1].text, /^mun closed while C1 was working\.$/);
  const again = make(r.data);
  assert.deepEqual([again.status, again.cut, again.events.length, again.events[0].status], ["idle", true, 2, "failed"]);
  const held = saved("C2", { working: "", "rest.json": { status: "paused", again: false, reply: {} } });
  assert.deepEqual([held.status, held.again, held.events.length], ["paused", true, 0]);
});

test("a page keeps its newest 400 steps and counts on from the last one", () => {
  const r = saved("N1", { "events.jsonl": Array.from({ length: 900 }, (_, i) => ({ n: i + 1, at: i, type: "text", text: `${i + 1}` })) });
  assert.deepEqual([r.events.length, r.events[0].n, r.seq], [400, 501, 900]);
  assert.equal(agents.addEvent(r, { type: "note", text: "x" }).n, 901);
});

test("an agent needs a name of its own, a key and a model", () => {
  create({ name: "Ada" });
  const no = (more, why) => assert.throws(() => agents.create({ ...base, name: "New", ...more }), why);
  no({ name: "  " }, /Give the agent a name/);
  no({ name: "ada" }, /The name 'ada' is taken/);
  no({ keyId: "gone" }, /Pick an API key/);
  no({ model: "" }, /Pick a model/);
  assert.ok(!agents.all().some((a) => a.name === "New"));
});

test("one agent leads each project", () => {
  const project = store.addProject("Leads").id;
  const [a, b] = [create({ project }), create({ project })];
  const leads = () => agents.crew(a).filter((r) => agents.summary(r).lead).map((r) => r.data.name);
  assert.deepEqual(leads(), [a.data.name]);
  agents.edit(b.data.id, { lead: true });
  assert.deepEqual(leads(), [b.data.name]);
  const c = create({ project, lead: true });
  assert.deepEqual(leads(), [c.data.name]);
  assert.equal(b.data.lead, false);
});

test("an agent moves to another project once, and leads it only when it's empty", () => {
  const [one, two] = [store.addProject("One").id, store.addProject("Two").id];
  const a = create({ project: one });
  const b = create({ project: one, name: "Bee" });
  create({ project: two, name: "bee" });
  assert.throws(() => agents.edit(b.data.id, { project: two }), /Two already has an agent called 'Bee'/);
  assert.throws(() => agents.edit(b.data.id, { project: "gone" }), /That project is gone/);
  assert.equal(b.data.project, one);
  agents.edit(a.data.id, { project: two, lead: true });
  assert.deepEqual([a.data.project, a.data.lead], [two, false]);
  const empty = store.addProject("Empty").id;
  agents.edit(a.data.id, { project: empty });
  assert.equal(a.data.lead, true);
});

test("changing an agent keeps what you didn't touch and drops what makes no sense", () => {
  const r = create({ role: "coder", think: "low", cap: 5, full: true, plan: true });
  const before = structuredClone(r.data);
  agents.edit(r.data.id, { think: "extreme", keyId: "gone", model: "", folder: " ", full: "yes", mcp: "x" });
  assert.deepEqual(r.data, before);
  agents.edit(r.data.id, { think: "high", role: "", full: false, screen: true, plan: false, cap: "-3", mcp: ["a"], cheap: " x ", model: "other" });
  assert.deepEqual([r.data.think, r.data.role, r.data.full, r.data.screen, r.data.plan, r.data.cap, r.data.mcp, r.data.cheap, r.data.model], ["high", "", false, true, false, 0, ["a"], "x", "other"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, "agents.json"), "utf8")).find((a) => a.id === r.data.id), r.data);
});

test("what a deleted agent spent stays in its project, and its chats leave the disk", async () => {
  const project = store.addProject("Bill").id;
  const [a, b] = [create({ project }), create({ project })];
  Object.assign(a.spend.total, { input: 100, output: 50, cost: 0.4 });
  Object.assign(b.spend.total, { input: 10, output: 5, cost: 0.1, priced: false });
  for (const r of [a, b]) agents.remove(r.data.id);
  const { past } = store.getProject(project);
  assert.deepEqual([past.input, past.output, Math.round(past.cost * 10) / 10, past.priced], [110, 55, 0.5, false]);
  assert.equal(agents.get(a.data.id), undefined);
  await until(() => !fs.existsSync(a.dir) && !fs.existsSync(b.dir));
});

test("clearing a chat empties it on the disk too and keeps the agent", () => {
  const r = create();
  agents.addEvent(r, { type: "text", text: "secret plan" });
  Object.assign(r, { history: [{ role: "user", content: "secret plan" }], inbox: [{ from: "user", text: "secret plan", hop: 0 }], again: true });
  agents.clear(r.data.id);
  assert.deepEqual([r.events, r.history, r.inbox, r.again, r.status], [[], [], [], false, "idle"]);
  for (const f of fs.readdirSync(r.dir).filter((f) => f !== "log.jsonl")) assert.doesNotMatch(fs.readFileSync(path.join(r.dir, f), "utf8"), /secret/, f);
  assert.deepEqual(make(r.data).events, []);
});

test("Stop forgets what was waiting, so nothing starts later", () => {
  const r = create();
  agents.pause(r.data.id);
  Object.assign(r, { inbox: [{ from: "user", text: "later", hop: 0 }], again: true, until: Date.now() + 1e6 });
  assert.equal(r.status, "paused");
  agents.stop(r.data.id);
  assert.deepEqual([r.status, r.paused, r.again, r.until, r.inbox], ["idle", false, false, 0, []]);
  assert.equal(make(r.data).status, "idle");
});

test("a project goes with its agents, but never the last one", async () => {
  const keep = store.listProjects()[0].id;
  const project = store.addProject("Gone").id;
  const r = create({ project });
  store.setSettings({ project });
  agents.dropProject(project);
  assert.equal(agents.get(r.data.id), undefined);
  assert.equal(store.getProject(project), undefined);
  assert.equal(store.settings().project, keep);
  for (const p of store.listProjects().slice(1)) agents.dropProject(p.id);
  assert.throws(() => agents.dropProject(keep), /Keep at least one project/);
  assert.equal(store.listProjects().length, 1);
});
