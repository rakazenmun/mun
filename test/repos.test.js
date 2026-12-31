import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { add, agents, answer, api, ask, bodies, close, done, folder, git, idle, mock, put, run, say, script, sent, store, top, until, use } from "./guide-setup.js";

test.after(close);

const work = (name, files, repo) => {
  const dir = path.join(top, "code", name);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.renameSync(folder(files, repo), dir);
  return dir;
};
const shop = work("shop", { "cart.js": "one\n", "check.js": "process.exit(1);\n" }, true);
const server = work("server", { "api.js": "one\n", "package.json": '{"scripts":{"test":"node check.js"}}', "check.js": "const fs = require('fs');\nif (fs.readFileSync('api.js', 'utf8') !== 'three\\n') throw new Error('wanted three');\n" }, true);
for (const dir of [shop, server]) git(dir, "config", "user.name", "t"), git(dir, "config", "user.email", "t@t"), git(dir, "config", "core.autocrlf", "false");
const docs = work("docs", { "shop.md": "# Shop\n" });
const write = (file, content) => use("write_file", { path: file, content });
const read = (dir, f) => fs.readFileSync(path.join(dir, f), "utf8");
const log = (dir, branch = "mun/ada") => git(dir, "log", "--format=%s", branch).trim().split("\n");
const get = async (id) => (await api("GET", `/api/agents/${id}`)).agent;
let ada;

test("extra git repos get their own branch and plain folders are used as they are", async () => {
  ada = await add("Ada", "", { repo: shop, full: true, more: [server, "", docs] });
  assert.deepEqual(ada.more.map((m) => [m.name, m.git && path.normalize(m.git.repo), m.git?.branch]), [["server", server, "mun/ada"], ["docs", undefined, undefined]]);
  assert.deepEqual(ada.repos.map((r) => r.name), ["shop", "server", "docs"]);
  assert.equal(ada.more[1].folder, docs);
  assert.ok(store.within(store.home, ada.more[0].folder));
  assert.equal(read(ada.more[0].folder, "api.js"), "one\n");
  const saved = JSON.parse(read(store.home, "agents.json")).find((a) => a.id === ada.id);
  assert.deepEqual([saved.folder, saved.git, saved.more], [ada.folder, ada.git, ada.more]);
  assert.equal(saved.repos, undefined);
});

test("the model hears the names only when there's more than one folder", async () => {
  await run(ada);
  const [body] = bodies("Ada");
  const text = JSON.stringify(body.system);
  assert.match(text, /You work in 3 folders/);
  assert.match(text, /- server: /);
  const runTool = body.tools.find((t) => t.name === "run_command").input_schema.properties.repo;
  assert.deepEqual(runTool.enum, ["shop", "server", "docs"]);
  const one = await add("Solo", folder({ "a.txt": "a" }));
  await run(one);
  const [solo] = bodies("Solo");
  assert.match(JSON.stringify(solo.system), /Your folder is /);
  assert.doesNotMatch(JSON.stringify(solo), /folders, and each one|"repo"/);
  const { repos, more } = await get(one.id);
  assert.deepEqual([repos, more], [undefined, undefined]);
  assert.equal((await api("GET", `/api/agents/${one.id}`)).commands, undefined);
});

test("one job changes both, each on its own branch, and one undo puts both back", async () => {
  await run(ada, write("cart.js", "two\n"), write("server:api.js", "two\n"), use("run_command", { command: "echo hi> made.txt", repo: "docs", reason: "x" }));
  const { events } = await api("GET", `/api/agents/${ada.id}`);
  assert.deepEqual(events.filter((e) => e.type === "tool").map((e) => e.label), ["shop:cart.js", "server:api.js", "docs: echo hi> made.txt"]);
  assert.deepEqual(log(shop), ["write cart.js", "first"]);
  assert.deepEqual(log(server), ["write api.js", "first"]);
  assert.equal(read(shop, "cart.js"), "one\n");
  const g = await api("GET", `/api/agents/${ada.id}/git/server`);
  assert.deepEqual([g.branch, g.ahead], ["mun/ada", 1]);
  assert.match((await api("GET", `/api/agents/${ada.id}/git/docs`)).error, /doesn't use a git branch/);
  assert.match((await api("GET", `/api/agents/${ada.id}/git/nope`)).error, /isn't there anymore/);
  const { changes } = await api("GET", `/api/agents/${ada.id}/changes`);
  assert.deepEqual(changes.flatMap((c) => c.files.map((f) => f.show)), ["shop:cart.js", "server:api.js", "docs:made.txt"]);
  const { job } = await api("GET", `/api/agents/${ada.id}/job`);
  assert.deepEqual([job.count, job.repos], [3, ["shop", "server", "docs"]]);
  const out = await api("POST", `/api/agents/${ada.id}/undo`, { change: job.change, back: true });
  assert.deepEqual([out.done, out.skipped], [3, []]);
  assert.equal(git(shop, "show", "mun/ada:cart.js"), "one\n");
  assert.equal(git(server, "show", "mun/ada:api.js"), "one\n");
  assert.ok(!fs.existsSync(path.join(docs, "made.txt")));
  assert.equal((await api("GET", `/api/agents/${ada.id}/job`)).job, null);
});

test("a merge touches only the repo you pick", async () => {
  await run(ada, write("shop:cart.js", "2\n"), write("server:api.js", "2\n"));
  const g = await api("POST", `/api/agents/${ada.id}/git/merge`, { spot: "server" });
  assert.equal(g.error, undefined);
  assert.equal(g.ahead, 0);
  assert.equal(read(server, "api.js"), "2\n");
  assert.equal(read(shop, "cart.js"), "one\n");
});

test("a comment on a second repo's line names it for the agent", async () => {
  await run(ada, write("server:api.js", "2\nfour\n"));
  const b = await api("GET", `/api/agents/${ada.id}/branch/server`);
  assert.deepEqual(b.files.map((f) => f.path), ["api.js"]);
  const lines = await api("GET", `/api/agents/${ada.id}/branch/${b.id}/0`);
  assert.equal(lines.key, "branch/server:api.js");
  const at = lines.lines.findIndex((l) => l.text === "four");
  const c = await api("POST", `/api/agents/${ada.id}/comments`, { path: lines.path, key: lines.key, at, rows: lines.lines.map((l, i) => ({ ...l, on: i === at })), text: "Say why" });
  assert.equal(c.error, undefined);
  assert.equal(c.show, "server:api.js");
  script("Ada", done);
  await api("POST", `/api/agents/${ada.id}/comments/send`);
  await until(() => /server:api\.js/.test(sent("Ada")) && /Say why/.test(sent("Ada")));
  await idle(ada);
});

test("work until a test passes runs it in the folder you pick", async () => {
  const { commands } = await api("GET", `/api/agents/${ada.id}`);
  assert.equal(commands.server, "npm test");
  script("Ada", write("server:api.js", "wrong\n"), done, write("server:api.js", "three\n"), done);
  await api("POST", `/api/agents/${ada.id}/goal`, { text: "Fix it", command: "node check.js", spot: "server" });
  const g = await until(async () => (await api("GET", "/api/state")).goals.find((x) => x.agentId === ada.id && ["pass", "stop"].includes(x.state)), 45000);
  assert.deepEqual([g.state, g.try, g.repo], ["pass", 2, "server"]);
  const { events } = await api("GET", `/api/agents/${ada.id}`);
  assert.deepEqual(events.filter((e) => e.name === "test").slice(-2).map((e) => e.label), ["server: node check.js", "server: node check.js"]);
  assert.match(events.at(-1).text, /^node check\.js in server passed on try 2 of 5/);
  await idle(ada);
});

test("a job goes on hold when the folder its test ran in is moved away", async () => {
  const [old, extra, fresh] = [work("old", {}), work("extra", {}), work("fresh", {})];
  const hal = await add("Hal", old, { full: true, more: [extra] });
  script("Hal", use("run_command", { command: "node -e \"setTimeout(() => {}, 1500)\"", reason: "x" }), done);
  await api("POST", `/api/agents/${hal.id}/goal`, { text: "Fix it", command: "node -e 0", spot: "old" });
  assert.equal((await api("PATCH", `/api/agents/${hal.id}`, { folder: fresh })).error, undefined);
  const g = await until(async () => (await api("GET", "/api/state")).goals.find((x) => x.agentId === hal.id && x.state === "hold"));
  assert.equal(g.why, "Hal doesn't work in old anymore.");
  await idle(hal);
});

test("each repo's AGENTS.md is asked for and named on its own", async () => {
  const [one, two] = [work("one", { "AGENTS.md": "Use tabs." }, true), work("two", { "AGENTS.md": "Use spaces.", "web/AGENTS.md": "Use React.", "web/a.js": "1" }, true)];
  const cy = await add("Cy", one, { more: [two] });
  script("Cy", use("read_file", { path: "two:web/a.js" }), done);
  await say("Cy");
  const seen = [];
  for (let i = 0; i < 3; i++) {
    const r = await until(async () => (await api("GET", "/api/state")).requests.find((x) => !seen.some((s) => s.id === x.id)));
    seen.push(r);
    await answer("once", r.id);
  }
  await idle(cy);
  assert.deepEqual(seen.map((r) => r.target), ["one:AGENTS.md", "two:AGENTS.md", "two:web/AGENTS.md"]);
  for (const t of ["Use tabs", "Use spaces", "Use React"]) assert.match(sent("Cy"), new RegExp(`> ${t}`));
  const { guide } = await api("GET", `/api/agents/${cy.id}`);
  assert.deepEqual([guide.name, guide.more.map((m) => m.name)], ["one", ["two"]]);
  await api("DELETE", `/api/agents/${cy.id}`);
});

test("a race can run in a second repo and lands there", async () => {
  const bo = await add("Bo", folder());
  const at = (await get(ada.id)).more[0].folder;
  mock.queue.by.Ada = [write("api.js", "raced\n"), done];
  mock.queue.by.Bo = [done];
  const r = await api("POST", "/api/races", { job: "Race", ids: [ada.id, bo.id], folder: at });
  assert.equal(r.error, undefined);
  await until(async () => (await api("GET", "/api/state")).races.find((x) => x.id === r.id).lanes.every((l) => l.state === "done" && l.count !== undefined));
  await api("POST", `/api/races/${r.id}/0/keep`);
  assert.equal(git(server, "show", "mun/ada:api.js"), "raced\n");
  assert.equal(log(server)[0], "race: Race");
  assert.notEqual(log(shop)[0], "race: Race");
  assert.equal((await api("GET", `/api/agents/${ada.id}/changes`)).changes.at(-1).files[0].show, "server:api.js");
});

test("a shared run shows names and no folder paths", async () => {
  await run(ada, use("read_file", { path: path.join((await get(ada.id)).more[0].folder, "api.js") }), use("run_command", { command: process.platform === "win32" ? "cd" : "pwd", repo: "server", reason: "x" }));
  const page = JSON.stringify(await api("POST", `/api/agents/${ada.id}/share`, { run: -1, output: true }));
  assert.match(page, /server:api\.js/);
  assert.ok(!page.includes(top) && !page.includes(JSON.stringify(top).slice(1, -1)));
});

test("folders that can't be added leave the agent as it was", async () => {
  const before = (await get(ada.id)).more;
  const tries = [[server, /already works in/], [path.join(shop, "nope"), /no folder at/], [path.dirname(shop), /overlap/], [store.home, /its own files/], ["docs", /full folder path/], [top, /too much/]];
  for (const [dir, want] of tries) assert.match((await api("POST", `/api/agents/${ada.id}/folders`, { folder: dir })).error, want, dir);
  assert.deepEqual((await get(ada.id)).more, before);
  assert.match((await api("PATCH", `/api/agents/${ada.id}`, { folder: server })).error || "", /already works in|overlap|branch/);
  const count = store.listAgents().length;
  assert.match((await api("POST", "/api/agents", { keyId: store.listKeys()[0].id, name: "Nope", model: "claude-test", repo: shop, more: [path.join(shop, "nope")] })).error, /no folder at/);
  assert.equal(store.listAgents().length, count);
  await until(() => !git(shop, "worktree", "list").includes("nope"));
});

test("removing a folder takes its rules and access, and leaves the branch and the files", async () => {
  await api("PATCH", `/api/agents/${ada.id}`, { full: false });
  script("Ada", use("run_command", { command: "echo 1", repo: "server", reason: "x" }), done);
  await say("Ada");
  const r = await ask();
  assert.equal(r.repo, "server");
  await answer("always", r.id);
  await idle(ada);
  assert.deepEqual(store.rulesFor(ada.id).map((x) => x.repo), ["server"]);
  const was = (await get(ada.id)).more[0].folder;
  for (const name of ["server", "docs"]) await api("DELETE", `/api/agents/${ada.id}/folders/${name}`);
  const now = await get(ada.id);
  assert.deepEqual([now.more, now.repos, store.rulesFor(ada.id)], [undefined, undefined, []]);
  await until(() => !fs.existsSync(was));
  assert.ok(git(server, "branch").includes("mun/ada"));
  assert.equal(read(docs, "shop.md"), "# Shop\n");
  assert.match((await api("DELETE", `/api/agents/${ada.id}/folders/server`)).error, /isn't there anymore/);
  assert.match((await api("POST", `/api/agents/${ada.id}/goal/again`)).error || "", /doesn't work in server anymore|nothing to go on/);
  await run(ada, write("cart.js", "last\n"));
  assert.equal(log(shop)[0], "write cart.js");
});

test("deleting an agent takes its copies and keeps every branch with work on it", async () => {
  const di = await add("Di", "", { repo: shop, more: [server] });
  const all = [di.folder, di.more[0].folder];
  assert.ok(all.every((d) => fs.existsSync(d)));
  for (const d of all) fs.writeFileSync(path.join(d, "own.txt"), "mine\n");
  await api("DELETE", `/api/agents/${di.id}`);
  await until(() => all.every((d) => !fs.existsSync(d)));
  for (const dir of [shop, server]) assert.ok(git(dir, "branch").includes("mun/di"));
  await new Promise((r) => setTimeout(r, 300));
  for (const dir of [shop, server]) assert.equal(git(dir, "show", "mun/di:own.txt").trim(), "mine");
});

test("an agent saved before this opens as it was", () => {
  const old = put(folder(), { "a.txt": "a" });
  const a = store.addAgent({ keyId: "k", name: "Old", model: "claude-test", folder: old, project: "main" });
  assert.equal(agents.get(a.id)?.data.more, undefined);
  assert.equal("more" in JSON.parse(read(store.home, "agents.json")).find((x) => x.id === a.id), false);
});
