import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";
import { night, busy, quiet, wrong, you, says, ran, goal as ends, error, note } from "./nights.js";
import { mun, wipe } from "./term-run.js";
import { asksYou, claims, costLine, filesLine, headline, rowsOf } from "../web/catchup.js";

const home = (process.env.MUN_HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-catchup-"))));
const mock = await mockServer();
Object.assign(process.env, { MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_TEST_GONE: "1500", MUN_TEST_MODEL: "1" });
const { start } = await import("../src/server.js");
const store = await import("../src/store.js");
const catchup = await import("../src/catchup.js");
const { main } = await import("../src/ends.js");
const { send } = await import("../src/bus.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const wait = (ms) => new Promise((go) => setTimeout(go, ms));

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data && JSON.stringify(data) });
  const out = await res.json();
  assert.ok(res.ok, `${url}: ${out.error}`);
  return out;
}

async function until(fn) {
  for (let i = 0; i < 400; i++) {
    const got = await fn();
    if (got) return got;
    await wait(25);
  }
  throw new Error("It never came.");
}

const state = () => api("GET", "/api/state");
const here = async () => (await api("POST", "/api/here")).catchup;
const live = async () => rowsOf((await state()).catchup, await state());
const rested = (id) => until(async () => {
  const s = await state();
  const g = s.goals.find((g) => g.agentId === id);
  return ["idle", "error", "budget"].includes(s.agents.find((a) => a.id === id).status) && !["work", "wait", "line", "running", "check"].includes(g?.state);
});
const { id: key } = await api("POST", "/api/keys", { provider: "anthropic", label: "Mock", secret: "mock-key-1" });
const make = async (name, more) => (await api("POST", "/api/agents", { name, keyId: key, model: "claude-opus-5-5", ...more })).id;
const tell = (to, text) => api("POST", "/api/chat", { to, text });
const answer = (name, ...turns) => (mock.queue.by[name] = turns);
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];
const row = (rows, name) => rows.find((r) => r.name === name);

test.after(() => {
  server.close();
  server.closeAllConnections();
  mock.server.close();
  wipe(home);
});

// jobs
const job = (...events) => catchup.jobsOf(events.map((e, i) => ({ at: i + 1, from: e.dir === "out" ? "Ada" : "user", to: e.dir === "out" ? "user" : "Ada", ...e })));
const hows = (...events) => job(...events).map((j) => j.how);

test("a job is only done when nothing after its answer says it isn't", () => {
  assert.deepEqual(hows(you(0, "fix it"), says(0, "Done!")), ["said"]);
  assert.deepEqual(hows(you(0, "fix it"), says(0, "Done!"), ends(0, true, "npm test passed on try 1 of 5.")), ["pass"]);
  assert.deepEqual(hows(you(0, "fix it"), says(0, "Done!"), ends(0, false, "npm test hasn't passed. It still fails after 5 tries.")), ["fail"]);
  assert.deepEqual(hows(you(0, "fix it"), says(0, "Done!"), ends(0, true, "npm test passed on try 1 of 5.", { files: [{ path: "a.test.js", how: "edit" }] })), ["bent"]);
  assert.deepEqual(hows(you(0, "fix it"), says(0, "Done!"), ends(0, true, "npm test passed on try 1 of 5.", { files: [{ path: "a.test.js", how: "add" }] })), ["pass"]);
  assert.deepEqual(hows(you(0, "fix it"), says(0, "Half of it works."), error(0, "Anthropic is down.")), ["error"]);
  assert.deepEqual(hows(you(0, "fix it"), error(0, "Anthropic is down."), note(0, "Trying again."), says(0, "Done!")), ["said"]);
  assert.deepEqual(hows(you(0, "fix it"), note(0, "Paused after 40 steps. Post a message to keep it going.")), ["long"]);
  assert.deepEqual(hows(you(0, "fix it"), note(0, "Ada did the same thing 5 times in a row, so its turn ended.")), ["loop"]);
  assert.deepEqual(hows(you(0, "fix it"), note(0, "Ada finished without a reply.")), ["silent"]);
  assert.deepEqual(hows(you(0, "fix it"), error(0, "Your limit is used up.", { until: 9 })), [""]);
});

test("the notes and errors this reads are still the ones mun writes", () => {
  const src = ["agent/run.js", "agent/spend.js", "agent/start.js", "agent/limits.js", "agent/pause.js", "goal.js"].map((f) => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8")).join("\n");
  for (const text of ["`Paused after ${MAX_STEPS} steps.", "did the same thing ${MAX_SAME} times in a row", "finished without a reply.${why}", "`Stopped: ${why}", '"Stopped."', '"Trying again."', '"Resumed."', "The limit has reset", "`mun closed while ${r.data.name}", '"You stopped it."', "is waiting for your OK on its plan."]) assert.ok(src.includes(text), text);
});

test("work handed to another agent goes on until the answer comes back", () => {
  const mail = [you(0, "fix it"), says(0, "Can you look?", { to: "Bo" }), you(0, "Looked, it's the cache.", { from: "Bo" }), says(0, "Bo found it, it's the cache.")];
  assert.deepEqual(job(...mail).map((j) => [j.how, j.text]), [["said", "fix it"]]);
  assert.deepEqual(hows(...mail.slice(0, 2)), ["passed"]);
  assert.deepEqual(hows(you(0, "one"), says(0, "ok"), you(0, "two"), says(0, "ok")), ["said", "said"]);
});

test("your own job stays the one that counts when another agent asks something later", () => {
  const list = job(you(0, "fix it"), says(0, "Done!"), ends(0, false, "npm test hasn't passed."), you(0, "What did you change?", { from: "Mia" }), says(0, "The tests now pass.", { to: "Mia" }));
  assert.deepEqual(list.map((j) => j.how), ["fail", "said"]);
  assert.equal(main(list).how, "fail");
  assert.equal(main(list.slice(1)).how, "said");
});

test("a command that failed last is told, also when it ran to its end", () => {
  assert.equal(job(you(0, "x"), ran(0, "npm test", "exit code 1"), says(0, "Done!"))[0].bad, "npm test");
  assert.equal(job(you(0, "x"), ran(0, "npm test", "exit code 1"), ran(0, "npm test"), says(0, "Done!"))[0].bad, "");
});

test("a reply that asks something isn't told as an answer", () => {
  assert.equal(asksYou("I looked at both. Should I use the old one?"), "I looked at both. Should I use the old one?");
  assert.equal(asksYou("**Which one** do you want?"), "Which one do you want?");
  assert.equal(asksYou("Is it slow? No, it was the cache."), "");
  assert.equal(asksYou("It's in a.js. Is there anything else you need?"), "");
  assert.equal(asksYou(undefined), "");
});

test("only a reply that says it did something is checked for changed files", () => {
  for (const s of ["Fixed.", "Done! The date is right now.", "I've updated src/a.js.", "I looked into it. I fixed the bug", "The bug has been fixed.", "**Fixed** the login page."]) assert.ok(claims(s), s);
  for (const s of ["I haven't changed anything.", "The cart is in src/cart.js.", "It was added in March.", "You could fix it with a loop.", "Hi", undefined]) assert.ok(!claims(s), s);
});

// words
test("the first line names one or two agents and counts more", () => {
  const list = (o) => Object.entries(o).flatMap(([group, names]) => names.split(" ").map((name) => ({ group, name })));
  assert.equal(headline(list({ done: "Rex" })), "Rex finished.");
  assert.equal(headline(list({ done: "Rex", wrote: "Mia Ada" })), "Rex finished, and Mia and Ada wrote back.");
  assert.equal(headline(list({ needs: "Zed", stuck: "Kit", done: "a b c", wrote: "d e f g" })), "Zed needs you, Kit isn't done, 3 agents finished, and 4 wrote back.");
});

test("every other end has its own words and its own group", () => {
  const agents = "Ada Bo Cy Di Ed Flo".split(" ").map((name) => ({ id: name, name, since: 1 }));
  const live = { agents, requests: [], races: [{ id: "r", status: "open" }, { id: "gone", status: "kept" }] };
  const one = (r) => ({ id: r.name, own: true, job: "Fix it", at: 2, jobs: 1, missed: 0, files: [], extra: 0, ...r });
  const told = (r) => rowsOf({ to: 9, rows: [one(r)] }, live).rows.map((x) => [x.group, `${x.name} ${x.text} ${x.more}`.trim()])[0];
  assert.deepEqual(told({ name: "Ada", how: "plan" }), ["needs", 'Ada has a plan for "Fix it" and waits for your OK.']);
  assert.deepEqual(told({ name: "Bo", how: "long", line: "Paused after 40 steps. Post a message to keep it going." }), ["stuck", 'Bo stopped partway through "Fix it". It used up its 40 steps. Send it a message to keep it going.']);
  assert.deepEqual(told({ name: "Cy", how: "loop" }), ["stuck", 'Cy got stuck on "Fix it". It did the same thing over and over.']);
  assert.deepEqual(told({ name: "Di", how: "silent" }), ["stuck", 'Di stopped on "Fix it" without an answer.']);
  assert.deepEqual(told({ name: "Ed", how: "limit", until: Date.now() })[0], "stuck");
  assert.deepEqual(told({ name: "Flo", how: "fail", line: "a-model found 2 problems." }), ["stuck", `Flo isn't done with "Fix it". a-model found 2 problems.`]);
  assert.deepEqual(told({ name: "Flo", how: "pass", line: "npm test passed on try 1 of 5.", missed: 1 }), ["stuck", `Flo finished "Fix it". npm test passed on try 1 of 5. One of its other jobs isn't done.`]);
  assert.deepEqual(told({ id: "r", how: "race" }), ["needs", 'The race is over, so pick the copy to keep. "Fix it"']);
  assert.equal(told({ name: "Ada", how: "loop", job: "Fix src/dates.js." })[1], 'Ada got stuck on "Fix src/dates.js". It did the same thing over and over.');
  assert.equal(told({ id: "gone", how: "race" }), undefined);
  assert.deepEqual(told({ id: "d", how: "debate", line: "Ada won." }), ["done", 'The debate is over. "Fix it". Ada won.']);
});

test("the cost line says free, plan, about and unknown when that's what it is", () => {
  const cost = { dollars: 0, tokens: 100, plan: 0, guess: false };
  assert.equal(costLine({ ...cost, tokens: 0 }), "");
  assert.equal(costLine(cost), "It was free.");
  assert.equal(costLine({ ...cost, plan: 100 }), "It ran on your plan.");
  assert.equal(costLine({ ...cost, guess: true }), "mun doesn't know what it cost.");
  assert.equal(costLine({ ...cost, dollars: 0.001 }), "It cost less than $0.01.");
  assert.equal(costLine({ ...cost, dollars: 4.1, most: "Rex", plan: 5, guess: true }), "It cost about $4.10, most of it Rex, and the rest ran on your plan.");
});

test("a long list of files is cut", () => {
  assert.equal(filesLine({ files: ["a", "b", "c"], extra: 0 }), "Changed a, b, c");
  assert.equal(filesLine({ files: ["a", "b", "c", "d"], extra: 40 }), "Changed a, b and 42 more");
});

test("an agent that says it fixed something and changed nothing is told apart", async () => {
  const id = await make("Moe", { full: true });
  const now = async () => (await state()).agents.find((a) => a.id === id).ended;
  const go = async (...turns) => {
    const n = (await state()).chat.length;
    answer("Moe", ...turns);
    await tell("Moe", "Fix the date");
    await until(async () => (await state()).chat.length >= n + 2);
    await rested(id);
    return now();
  };
  assert.equal(await now(), "new");
  assert.equal(await go(say("I fixed the date.")), "empty");
  assert.equal(await go(say("The date is made in src/date.js.")), "said");
  assert.equal(await go([{ tool: "write_file", input: { path: "date.js", content: "1" } }], say("I fixed the date.")), "said");
  assert.equal(await go([{ tool: "run_command", input: { command: "echo 2 > date.js", reason: "to fix it" } }], say("I fixed the date.")), "said");
  assert.equal(await go(say("Which date do you mean?")), "asked");
  const asks = (await api("GET", `/api/agents/${id}`)).events.filter((e) => e.type === "msg" && e.dir === "in").map((e) => e.n);
  const goBack = (n) => api("POST", `/api/agents/${id}/back`, { n });
  await goBack(asks.at(-1));
  assert.equal(await now(), "said");
  await goBack(asks[0]);
  assert.equal(await now(), "");
  await api("DELETE", `/api/agents/${id}`);
});

// a real night
test("a night with every kind of end is told right", async () => {
  await here();
  assert.equal((await state()).catchup.rows, undefined);
  const full = { full: true };
  const [rex, kit, bo, zed, ivy] = [await make("Rex", full), await make("Kit", full), await make("Bo", full), await make("Zed"), await make("Ivy", full)];
  await make("Idle");
  await wait(1520);
  answer("Rex", [{ tool: "write_file", input: { path: "ok.txt", content: "yes" } }], say("It's in."));
  await api("POST", `/api/agents/${rex}/goal`, { text: "Make ok.txt", command: "node -e \"require('fs').readFileSync('ok.txt')\"", tries: 2 });
  answer("Kit", [{ tool: "write_file", input: { path: "a.txt", content: "yes" } }], say("All done!"), say("Done now!"));
  await api("POST", `/api/agents/${kit}/goal`, { text: "Make the test pass", command: "node -e \"process.exit(1)\"", tries: 1 });
  answer("Bo", say("Two ways to do it. Which one do you want?"));
  await tell("Bo", "Pick a color");
  answer("Zed", [{ tool: "run_command", input: { command: "echo hi > hi.txt", reason: "to test" } }]);
  await tell("Zed", "Say hi");
  mock.queue.fail.anthropic = (b) => JSON.stringify(b.system).includes("You are Ivy,") && { status: 401, message: "invalid x-api-key" };
  await tell("Ivy", "Look at the logs");
  for (const id of [rex, kit, bo, ivy]) await rested(id);
  await until(async () => (await state()).requests.length);
  delete mock.queue.fail.anthropic;

  await here();
  const { rows, busy, helped } = await live();
  assert.deepEqual(rows.map((r) => r.name).sort(), ["Bo", "Ivy", "Kit", "Rex", "Zed"]);
  assert.deepEqual([busy, helped], [[], []]);
  assert.equal(row(rows, "Rex").text, 'finished "Make ok.txt".');
  assert.deepEqual(row(rows, "Rex").files, ["ok.txt"]);
  assert.equal(row(rows, "Kit").text, `isn't done with "Make the test pass".`);
  assert.match(row(rows, "Kit").more, /hasn't passed\. It still fails after 1 try\.$/);
  assert.equal(row(rows, "Bo").more, '"Two ways to do it. Which one do you want?"');
  assert.match(row(rows, "Zed").text, /^wants to run a command/);
  assert.match(row(rows, "Zed").more, /^It has waited since /);
  assert.equal(row(rows, "Ivy").group, "stuck");
  const ended = Object.fromEntries((await state()).agents.map((a) => [a.name, a.ended]));
  assert.deepEqual(ended, { Rex: "passed", Kit: "undone", Bo: "asked", Zed: "", Ivy: "", Idle: "new" });
  assert.match(headline(rows), /^(Zed and Bo|Bo and Zed) need you, (Ivy and Kit|Kit and Ivy) aren't done, and Rex finished\.$/);
  const { cost } = (await state()).catchup;
  assert.ok(cost.tokens > 0 && cost.dollars > 0 && !cost.guess);
});

test("what you dealt with since leaves on its own", async () => {
  const [ask] = (await state()).requests;
  answer("Zed", say("Then I won't."));
  await api("POST", `/api/requests/${ask.id}`, { choice: "deny" });
  answer("Bo", say("Blue it is."));
  await tell("Bo", "The first one");
  await until(async () => store.chatLog().some((m) => m.text === "Blue it is."));
  await rested(ask.agentId);
  const { rows } = await live();
  assert.deepEqual(rows.map((r) => r.name).sort(), ["Ivy", "Kit", "Rex"]);
  await api("DELETE", `/api/agents/${(await state()).agents.find((a) => a.name === "Ivy").id}`);
  assert.deepEqual((await live()).rows.map((r) => r.name).sort(), ["Kit", "Rex"]);
});

test("one nobody read goes on from where you left, one you read doesn't", async () => {
  const { from } = (await state()).catchup;
  await wait(1520);
  const again = await here();
  assert.equal(again.from, from);
  assert.ok(again.rows.some((r) => r.name === "Rex"));
  await api("POST", "/api/catchup/seen");
  await wait(1520);
  answer("Rex", say("Hello."));
  await tell("Rex", "Say hello");
  await rested(again.rows.find((r) => r.name === "Rex").id);
  const next = await here();
  assert.ok(next.from > from);
  assert.deepEqual(rowsOf(next, await state()).rows.map((r) => [r.name, r.text]), [["Rex", 'wrote back about "Say hello".']]);
});

test("closing it closes it everywhere and stays closed", async () => {
  const heard = [];
  const { bus } = await import("../src/bus.js");
  const on = (p) => p.op === "catchup" && heard.push(p.catchup);
  bus.on("out", on);
  const { to } = (await state()).catchup;
  await api("POST", "/api/catchup/close");
  await api("POST", "/api/catchup/close");
  bus.off("out", on);
  assert.deepEqual(heard, [{ read: to }]);
  assert.deepEqual((await state()).catchup, { read: to });
});

test("a night when nothing ended says nothing, and neither does a short break", async () => {
  await here();
  await wait(1520);
  assert.equal((await here()).rows, undefined);
  answer("Rex", say("Hello again."));
  await tell("Rex", "Say hello again");
  await until(() => store.chatLog().some((m) => m.text === "Hello again."));
  await rested(store.listAgents().find((a) => a.name === "Rex").id);
  assert.equal((await here()).rows, undefined);
});

test("only an ask is left to Needs You", async () => {
  await here();
  await wait(1520);
  answer("Zed", [{ tool: "run_command", input: { command: "echo hi > hi.txt", reason: "to test" } }]);
  await tell("Zed", "Say hi again");
  const [ask] = await until(async () => ((await state()).requests.length ? (await state()).requests : null));
  assert.equal((await here()).rows, undefined);
  answer("Zed", say("Then I won't."));
  await api("POST", `/api/requests/${ask.id}`, { choice: "deny" });
});

test("news from a pull request is told, and a merged one counts as done", async () => {
  const { id } = store.listAgents().find((a) => a.name === "Rex");
  // what the last test left was told here too on a slow machine
  await until(() => store.chatLog().filter((m) => m.text === "Then I won't.").length === 2);
  await rested(store.listAgents().find((a) => a.name === "Zed").id);
  await here();
  await api("POST", "/api/catchup/close");
  await wait(1520);
  send({ op: "pr", agentId: id, name: "Rex", text: "2 checks failed, 1 new comment" });
  send({ op: "pr", agentId: id, name: "Rex", text: "It was merged" });
  await here();
  const { rows } = await live();
  assert.deepEqual(rows.map((r) => [r.group, r.text, r.more]), [["needs", "has news on its pull request.", "2 checks failed, 1 new comment."], ["done", "has a pull request that was merged.", ""]]);
  await api("POST", "/api/catchup/close");
});

// made up nights
const places = [];
test.after(() => places.forEach(wipe));

function made(kind) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-night-")));
  places.push(dir);
  return { dir, ...night(dir, kind) };
}

const news = async (dir, ...more) => {
  const got = await mun(["news", ...more], { env: { MUN_HOME: dir, MUN_TEST_GONE: "" , MUN_OLLAMA_HOST: "http://127.0.0.1:9" } }).done;
  assert.equal(got.code, 0, got.err);
  return got.out;
};

test("mun news tells a quiet night, and tells it again when asked again", async () => {
  const { dir } = made(quiet);
  const out = await news(dir);
  assert.match(out, /Rex finished, and Mia wrote back\. It cost \$0\.52, most of it Rex\./);
  assert.match(out, /Changed src\/dates\.js, test\/dates\.test\.js/);
  assert.match(out, /No test ran on it\./);
  assert.equal((await news(dir)).split("\n").slice(1).join("\n"), out.split("\n").slice(1).join("\n"));
});

test("a night where things went wrong never says those are done", async () => {
  const { rows } = JSON.parse(await news(made(wrong).dir, "--json"));
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.agent, r.group])), { Zed: "needs", Sam: "stuck", Lou: "stuck", Kit: "stuck", Ivy: "stuck", Rex: "done", Uma: "wrote" });
  assert.equal(rows.find((r) => r.agent === "Uma").more, '"I fixed the typo on the about page." No files changed.');
  assert.equal(rows.find((r) => r.agent === "Sam").more, "mun closed while it was working.");
});

test("a night with 36 agents and hundreds of messages stays short", async () => {
  const { dir } = made(busy);
  assert.ok(JSON.parse(fs.readFileSync(path.join(dir, "chat.json"), "utf8")).length > 400);
  const out = await news(dir);
  assert.match(out, /Bo and Ines need you, 3 agents aren't done, 3 finished, and 16 wrote back\. It cost \$31\.40\./);
  assert.match(out, /Cy, Fay, Ida and 9 more helped and changed 72 files\./);
  assert.ok(out.split("\n").length < 50);
});

test("mun news with nothing to tell says since when", async () => {
  const { dir } = made({ agents: [{ name: "Ada", events: [you(-3, "old"), says(-2, "older")] }] });
  assert.match(await news(dir), /^Nothing new since .+\.\n$/);
});
