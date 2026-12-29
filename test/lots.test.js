import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { mockServer } from "./mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-lots-")));
const home = path.join(top, ".mun");
const repo = path.join(top, "repo");
const trace = path.join(top, "git.txt");
const mock = await mockServer();
Object.assign(process.env, { MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9" });

const put = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
  fs.writeFileSync(path.join(home, file), typeof text === "string" ? text : JSON.stringify(text));
};
const sh = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=Me", "-c", "user.email=me@x", ...a], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
const old = Date.now() - 1e8;

fs.mkdirSync(repo);
sh("init", "-q", "-b", "main");
const commit = (n) => {
  sh("commit", "-q", "--allow-empty", "-m", n);
  return sh("rev-parse", "HEAD");
};
const inside = [commit("one"), commit("two")];
sh("checkout", "-q", "-b", "work");
const outside = [commit("three"), commit("four")];
const gone = "1".repeat(40);

const waiting = (sha, i) => ({ id: `j${i}`, agent: "a1", at: old + i, state: "done", ms: 1, since: 0, end: old + i, changed: true, undone: false, by: [{ provider: "anthropic", host: "", model: "m", helper: "", input: 1, output: 1, cost: 0, pay: "paid" }], git: { repo, base: "main", branch: `b${i}`, sha } });
put("jobs.json", Array.from({ length: 300 }, (_, i) => waiting(i === 299 ? gone : i % 3 ? outside[i % 2] : inside[i % 2], i)));
put("keys.json", [{ id: "k1", provider: "anthropic", label: "mine", secret: "sk-ant-lots-112233", added: old }]);
put("agents.json", [{ id: "a1", keyId: "k1", name: "Ada", model: "claude-test", role: "", folder: path.join(top, "ada"), full: true, think: "medium", cap: 0, mcp: [], project: "main", added: old }]);
fs.mkdirSync(path.join(top, "ada"));
put("chat.json", Array.from({ length: 2000 }, (_, i) => ({ id: `m${i}`, from: "Ada", to: "user", text: `Old message ${i} ${"word ".repeat(100)}`, hop: 0, at: old + i, room: false, project: "main" })));
const wide = "é🙂".repeat(200);
put("agents/a1/log.jsonl", Array.from({ length: 4000 }, (_, i) => JSON.stringify({ at: old + i, kind: "note", text: `${i} ${wide}` })).join("\n") + "\n");
put("agents/a1/events.jsonl", Array.from({ length: 4000 }, (_, i) => JSON.stringify({ type: "note", text: `${i} ${wide}`, n: i + 1, at: old + i, agentId: "a1" })).join("\n") + '\n{"type":"no');

const wrote = {};
for (const k of ["writeFileSync", "appendFileSync"]) {
  const was = fs[k];
  fs[k] = (file, data, ...more) => {
    const name = path.basename(String(file)).replace(".tmp", "");
    wrote[name] = (wrote[name] || 0) + data.length;
    return was(file, data, ...more);
  };
}

const store = await import("../src/store.js");
const tools = await import("../src/tools.js");
const git = await import("../src/git.js");
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

const api = async (method, url, data) => (await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data && JSON.stringify(data) })).json();
const until = async (check) => {
  for (let i = 0; i < 400; i++) {
    const got = await check();
    if (got) return got;
    await new Promise((go) => setTimeout(go, 25));
  }
  throw new Error("timed out");
};

function mun(dir, code, end = "process.exit(0)") {
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", `const store = await import(${JSON.stringify(new URL("../src/store.js", import.meta.url).href)});\nconst say = (id, at = Date.now()) => store.pushChat({ id, from: "user", to: "Ada", text: id, at, project: "main" });\n${code}\nconsole.log(JSON.stringify(store.chatLog().map((m) => m.id)));\n${end};`], { env: { ...process.env, MUN_HOME: dir }, encoding: "utf8" });
  assert.equal(run.stderr, "");
  return JSON.parse(run.stdout);
}
const kill = 'process.kill(process.pid, "SIGKILL")';
const fresh = () => fs.mkdtempSync(path.join(top, "chat-"));

test.after(() => {
  server.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 });
});

test("a message in a long chat doesn't write the whole chat again", async () => {
  const size = fs.statSync(path.join(home, "chat.json")).size;
  assert.ok(size > 1e6);
  delete wrote["chat.json"];
  mock.queue.anthropic.push(...Array.from({ length: 10 }, () => [{ tool: "send_message", input: { to: "user", text: "Hi." } }]));
  for (let i = 0; i < 10; i++) {
    await api("POST", "/api/chat", { to: "Ada", text: `hello ${i}` });
    await until(async () => store.chatLog().filter((m) => m.text === "Hi.").length === i + 1);
  }
  assert.equal(wrote["chat.json"], undefined);
  assert.ok(wrote["chat-new.jsonl"] < 20000, `${wrote["chat-new.jsonl"]} bytes`);
});

test("every message is still there after mun is killed, closed or half saved", () => {
  const dir = fresh();
  fs.writeFileSync(path.join(dir, "chat.json"), JSON.stringify([{ id: "old", from: "user", to: "Ada", text: "x", at: 1, project: "main" }]));
  assert.deepEqual(mun(dir, 'say("a"); say("b");', kill), ["old", "a", "b"]);
  assert.deepEqual(mun(dir, 'say("c");', kill), ["old", "a", "b", "c"]);
  fs.appendFileSync(path.join(dir, "chat-new.jsonl"), '\n{"id":"cut","from":"us');
  fs.appendFileSync(path.join(dir, "chat-new.jsonl"), '\n{"id":"d","from":"user","to":"Ada","text":"d","at":9999999999999,"project":"main"}');
  assert.deepEqual(mun(dir, "", kill), ["old", "a", "b", "c", "d"]);
  assert.deepEqual(mun(dir, 'say("e", 99999999999999);'), ["old", "a", "b", "c", "d", "e"]);
  assert.equal(fs.existsSync(path.join(dir, "chat-new.jsonl")), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "chat.json"), "utf8")).map((m) => m.id), ["old", "a", "b", "c", "d", "e"]);
});

test("a crash between the two chat files doesn't double or lose a message", () => {
  const dir = fresh();
  mun(dir, 'for (let i = 0; i < 199; i++) say(`m${i}`, i + 1);', kill);
  const news = fs.readFileSync(path.join(dir, "chat-new.jsonl"));
  assert.equal(mun(dir, 'say("last", 1000);').length, 200);
  fs.writeFileSync(path.join(dir, "chat-new.jsonl"), news);
  const ids = mun(dir, "", kill);
  assert.equal(ids.length, 200);
  assert.equal(new Set(ids).size, 200);
  assert.equal(ids.at(-1), "last");
});

test("the small chat file stays small", () => {
  const dir = fresh();
  const ids = mun(dir, 'for (let i = 0; i < 950; i++) {\n  say(`m${i}`, i + 1);\n  await store.landed();\n}', kill);
  assert.equal(ids.length, 950);
  assert.ok(fs.readFileSync(path.join(dir, "chat-new.jsonl"), "utf8").trim().split("\n").length <= 200);
  assert.deepEqual(mun(dir, ""), ids);
});

test("a deleted project's messages don't come back", () => {
  const dir = fresh();
  assert.deepEqual(mun(dir, 'const p = store.addProject("Two"); say("a"); store.pushChat({ id: "b", from: "user", to: "Ada", text: "b", at: Date.now(), project: p.id }); store.removeProject(p.id);', kill), ["a"]);
  assert.deepEqual(mun(dir, ""), ["a"]);
});

test("Scores asks git a few times, not once for every job", async () => {
  process.env.GIT_TRACE = trace;
  const { rows } = await api("GET", "/api/scores");
  delete process.env.GIT_TRACE;
  assert.equal(rows[0].kept, 100);
  assert.equal(rows[0].waiting, 200);
  const ran = fs.readFileSync(trace, "utf8").split("\n").filter((l) => /trace: built-in: git/.test(l));
  assert.ok(ran.length && ran.length < 10, `${ran.length} git commands`);
});

test("a commit counts as merged only when the branch holds it", async () => {
  assert.deepEqual([...(await git.merged(repo, "main", [...inside, ...outside, gone]))].sort(), inside.toSorted());
  assert.equal((await git.merged(repo, "work", [...inside, ...outside])).size, 4);
  assert.equal((await git.merged(repo, "nobranch", inside)).size, 0);
  assert.equal((await git.merged(path.join(top, "norepo"), "main", inside)).size, 0);
  assert.equal((await git.merged(repo, "main", [gone])).size, 0);
});

test("a long job doesn't write the whole job list at every step", async () => {
  await until(() => api("GET", "/api/state").then((s) => s.agents[0].status === "idle"));
  const one = fs.statSync(path.join(home, "jobs.json")).size;
  wrote["jobs.json"] = 0;
  mock.queue.anthropic.push(...Array.from({ length: 15 }, (_, i) => [{ tool: "write_file", input: { path: "a.txt", content: String(i) } }]), [{ tool: "send_message", input: { to: "user", text: "All 15." } }]);
  await api("POST", "/api/chat", { to: "Ada", text: "go" });
  await until(() => store.chatLog().some((m) => m.text === "All 15."));
  await until(() => api("GET", "/api/state").then((s) => s.agents[0].status === "idle"));
  assert.ok(wrote["jobs.json"] < one * 6, `${Math.round(wrote["jobs.json"] / one)} times`);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, "jobs.json"), "utf8")).at(-1).by[0].model, "claude-test");
});

test("a folder with thousands of files sends the first ones and how many more there are", async () => {
  const dir = path.join(top, "many");
  fs.mkdirSync(path.join(dir, "pics"), { recursive: true });
  for (let i = 0; i < 3000; i++) fs.writeFileSync(path.join(dir, "pics", `p${i}.txt`), "");
  fs.writeFileSync(path.join(dir, "z.txt"), "");
  const list = tools.tree(dir);
  assert.equal(list.length, 1003);
  assert.equal(list.at(-2), "pics/(2,000 more)");
  assert.equal(list.at(-1), "z.txt");
  const { output } = await tools.runTool({ id: "x", folder: dir }, "list_files", {}, {});
  assert.ok(output.length < 30000);
});

test("only the end of a long log is read, and no letter in it breaks", async () => {
  const { log } = await api("GET", "/api/agents/a1/log");
  assert.equal(log.length, 1000);
  assert.ok(log.filter((e) => /^\d+ é/.test(e.text)).every((e) => e.text.endsWith(wide)));
  const { events } = await api("GET", "/api/agents/a1");
  assert.ok(events.filter((e) => /^\d+ é/.test(e.text)).every((e) => e.text.endsWith(wide)));
  const { runs } = await api("GET", "/api/agents/a1/runs");
  assert.ok(runs.flatMap((r) => r.events).some((e) => e.text === `3999 ${wide}`));
});
