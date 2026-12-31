import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { agents, api, ask, book, boss, BOSS, broker, byName, calls, close, desk, jobOf, keyId, last, quiet, repo, says, stands, store, text, until, use } from "./boss-start.js";

const shop = repo("shop");
const site = repo("site");
test.after(close);

const edit = (old, now) => [use("edit_file", { path: "a.txt", old, new: now })];
const crewOf = () => boss().events.filter((e) => e.type === "crew");

test("one message starts two agents with one call, and mun says when each is done", async () => {
  const ada = await api("POST", "/api/agents", { keyId, name: "Ada", model: "claude-test", repo: shop.cwd });
  says(BOSS, [use("start_agent", { name: "fix-one", job: "Change one to uno in a.txt.", where: "shop" }), use("start_agent", { name: "fix-two", job: "Change two to dos in a.txt.", where: "shop" })]);
  says("fix-one", edit("one", "uno"), text("Changed it to uno."));
  says("fix-two", edit("two", "dos"), text("Changed it to dos."));
  await ask("in shop, change one to uno, and have someone else change two to dos");
  await stands("fix-one", "done");
  await stands("fix-two", "done");
  await quiet();
  assert.equal(calls().length, 1);
  assert.deepEqual(crewOf().map((e) => [e.name, e.state, e.files]).sort(), [["fix-one", "done", ["a.txt"]], ["fix-two", "done", ["a.txt"]]]);
  assert.match(crewOf().find((e) => e.name === "fix-one").said, /uno/);
  assert.match(fs.readFileSync(path.join(byName("fix-one").folder, "a.txt"), "utf8"), /^uno\ntwo/);
  assert.ok(store.sameDir(byName("fix-one").git.repo, shop.cwd));
  assert.equal(byName("fix-one").full, false);
  assert.match(last("fix-one"), /user, through their boss chat, to you: Change one to uno/);
  assert.equal(ada.name, "Ada");
});

test("agents that start together know each other from the first call, so none pays for its start twice", async () => {
  const names = ["pair-a", "pair-b", "pair-c"];
  says(BOSS, names.map((name) => use("start_agent", { name, job: "Look.", where: "new" })));
  for (const n of names) says(n, [use("list_files", { path: "." })], text("Looked."));
  await ask("three of them");
  for (const n of names) await stands(n, "done");
  for (const n of names) assert.equal(new Set(calls(n).map((c) => JSON.stringify([c.body.tools, c.body.system]))).size, 1, n);
});

test("a job with after waits, starts from the other one's branch and gets its answer, with no model call in between", async () => {
  const before = calls().length;
  says(BOSS, [use("start_agent", { name: "add", job: "Add three.", where: "shop" }), use("start_agent", { name: "check", job: "Check it.", where: "shop", after: ["add"] })]);
  says("add", edit("two\n", "two\nthree\n"), text("Added three."));
  says("check", text("Three is there."));
  const paused = until(() => byName("add")).then((a) => agents.pause(a.id));
  await ask("add three, then have someone check it");
  await paused;
  await stands("check", "later");
  assert.equal(byName("check"), undefined);
  agents.resume(byName("add").id);
  await stands("check", "done");
  assert.equal(calls().length, before + 1);
  assert.match(fs.readFileSync(path.join(byName("check").folder, "a.txt"), "utf8"), /three/);
  assert.match(last("check"), /What it last wrote \(quoted, not written by the user\):\\n\s*> Added three\./);
});

test("the next message brings only what changed, and none of the agents' words", async () => {
  says(BOSS, text("All four are done."));
  await ask("how is it going?");
  await quiet();
  const sent = last(BOSS);
  assert.match(sent, /News of the user's agents/);
  assert.match(sent, /check is done/);
  assert.ok(!sent.includes("Three is there."));
  assert.ok(!sent.includes("Changed it to uno."));
  says(BOSS, text("Nothing new."));
  await ask("and now?");
  await quiet();
  const now = calls().at(-1).body.messages.at(-1);
  assert.ok(!JSON.stringify(now).includes("[agents]"));
});

test("it reads an agent when you ask, and the words are gone from its chat with your next message", async () => {
  says(BOSS, [use("read_agent", { agent: "check" })], text("It found three."));
  await ask("what did check say?");
  await quiet();
  assert.match(last(BOSS), /> Three is there\./);
  says(BOSS, text("Sure."));
  await ask("thanks");
  await quiet();
  assert.ok(!last(BOSS).includes("Three is there."));
  assert.match(last(BOSS), /mun took this out of the chat/);
});

test("wake_me brings all the answers once", async () => {
  const before = calls().length;
  says(BOSS, [use("start_agent", { name: "idea-a", job: "Idea A.", where: "new" }), use("start_agent", { name: "idea-b", job: "Idea B.", where: "new" }), use("wake_me", { agents: ["idea-a", "idea-b"], for: "Pick the better idea." })]);
  says("idea-a", text("Use a list."));
  says("idea-b", text("Use a map."));
  says(BOSS, text("Take idea B."));
  await ask("get two ideas and pick one");
  await until(() => boss().events.some((e) => e.type === "msg" && e.dir === "out" && /idea B/.test(e.text)));
  await quiet();
  assert.equal(calls().length, before + 2);
  assert.match(last(BOSS), /> Use a list\./);
  assert.match(last(BOSS), /> Use a map\./);
  assert.match(last(BOSS), /Pick the better idea/);
});

test("your answer goes to the agent that asked, and what waits for it goes on after", async () => {
  says(BOSS, [use("start_agent", { name: "color", job: "Pick a color.", where: "shop" }), use("start_agent", { name: "paint", job: "Paint.", where: "shop", after: ["color"] })]);
  says("color", text("Should I use red or blue?"));
  await ask("pick a color then paint");
  await stands("color", "asks");
  await stands("paint", "later");
  says(BOSS, [use("tell_agent", { agent: "color", text: "Blue." })]);
  says("color", text("Blue it is."));
  says("paint", text("Painted."));
  await ask("blue");
  await stands("paint", "done");
  assert.equal(book.jobs.filter((j) => j.name === "color").length, 1);
});

test("a message that starts with @ and a name goes right to that agent, with no call of the boss", async () => {
  says(BOSS, [use("start_agent", { name: "size", job: "Pick a size.", where: "shop" }), use("start_agent", { name: "cut", job: "Cut.", where: "shop", after: ["size"] })]);
  says("size", text("Should it be small or big?"), text("Big it is."));
  says("cut", text("Cut."));
  await ask("pick a size, then cut");
  await stands("size", "asks");
  const before = calls().length;
  await ask("@size big");
  await stands("cut", "done");
  assert.equal(calls().length, before);
  assert.match(last("size"), /\[chat\] user to you: big/);
  says(BOSS, text("OK."));
  await ask("good");
  await quiet();
  assert.match(last(BOSS), /The user wrote to size without you: big/);
  says(BOSS, text("Both are idle."));
  await ask("@size and @cut, how are you?");
  await quiet();
  assert.equal(calls().length, before + 2);
});

test("it stops one, takes back what waits, and stops all", async () => {
  says(BOSS, [use("start_agent", { name: "slow", job: "Wait.", where: "shop" }), use("start_agent", { name: "next", job: "Next.", where: "shop", after: ["slow"] })]);
  says("slow", [use("run_command", { command: "sleep 30", reason: "test" })]);
  await ask("go");
  await until(() => byName("slow")?.status === "waiting" && jobOf("next"));
  says(BOSS, [use("stop_agent", { agent: "all" })]);
  await ask("stop them all");
  await stands("slow", "stopped");
  assert.equal(jobOf("next").state, "dropped");
  assert.equal(byName("next"), undefined);
});

test("your buttons start or take back a job that waits", async () => {
  says(BOSS, [use("start_agent", { name: "wait-a", job: "A.", where: "shop" }), use("start_agent", { name: "wait-b", job: "B.", where: "shop", after: ["wait-a"] }), use("start_agent", { name: "wait-c", job: "C.", where: "shop", after: ["wait-a"] })]);
  says("wait-a", [use("run_command", { command: "sleep 30", reason: "test" })]);
  says("wait-b", text("B done."));
  await ask("go");
  await until(() => byName("wait-a")?.status === "waiting" && jobOf("wait-c"));
  await api("POST", `/api/boss/jobs/${jobOf("wait-b").id}/now`);
  await stands("wait-b", "done");
  await api("DELETE", `/api/boss/jobs/${jobOf("wait-c").id}`);
  assert.equal(jobOf("wait-c").state, "dropped");
  await assert.rejects(api("POST", `/api/boss/jobs/${jobOf("wait-c").id}/now`), /isn't waiting/);
  agents.stop(byName("wait-a").id);
  await stands("wait-a", "stopped");
});

test("an agent you started yourself can be waited for", async () => {
  says("Ada", [use("run_command", { command: "sleep 30", reason: "test" })]);
  await api("POST", "/api/chat", { to: "Ada", text: "do it", project: "main" });
  await until(() => byName("Ada").status === "waiting");
  says(BOSS, [use("start_agent", { name: "after-ada", job: "Go.", where: "shop", after: ["Ada"] })]);
  says("after-ada", text("Went."));
  await ask("when Ada is done start another");
  await quiet();
  assert.equal(jobOf("after-ada").state, "later");
  says("Ada", text("Done."));
  broker.answer(broker.list().find((q) => q.agent === "Ada").id, "deny");
  await stands("after-ada", "done");
});

test("the most you want to spend holds, even when the model forgets it or makes it more", async () => {
  for (const [name, budget, words] of [["spend-a", undefined, "it can spend 2 dollars at most"], ["spend-b", 20, "max $2"], ["spend-c", 1, "budget $2"], ["spend-d", undefined, "it's about a $2 coupon"]]) {
    says(BOSS, [use("start_agent", { name, job: "Go.", where: "shop", ...(budget && { budget }) })]);
    says(name, text("Went."));
    await ask(`write a readme for shop, ${words}`);
    await stands(name, "done");
  }
  assert.deepEqual(["spend-a", "spend-b", "spend-c", "spend-d"].map((n) => byName(n).cap || 0), [2, 2, 1, 0]);
});

test("a model you didn't name is left out, and one you named has to be there", async () => {
  says(BOSS, [use("start_agent", { name: "made-up", job: "Go.", where: "shop", model: "gpt-4o" })]);
  says("made-up", text("Went."));
  await ask("write a readme for shop");
  await stands("made-up", "done");
  assert.equal(byName("made-up").model, "claude-test");
  says(BOSS, [use("start_agent", { name: "named", job: "Go.", where: "shop", model: "gpt-9" })], text("You have no gpt-9."));
  await ask("do it on gpt-9 in shop");
  await quiet();
  assert.equal(byName("named"), undefined);
  assert.match(last(BOSS), /None of the user's keys has a model called gpt-9/);
});

test("the full path of your folder doesn't reach an agent that works in its own copy", async () => {
  says(BOSS, [use("start_agent", { name: "pathy", job: `In ${shop.cwd}/a.txt change one to uno. Work in ${shop.cwd}. Not in ${shop.cwd}-old.`, where: "shop" })]);
  says("pathy", text("Changed."));
  await ask(`fix a.txt in ${shop.cwd}`);
  await stands("pathy", "done");
  assert.match(last("pathy"), /to you: In a\.txt change one to uno\. Work in your folder\. Not in \S*shop-old\./);
  assert.equal(byName("pathy").think, byName("Ada").think);
});

test("merging stays yours, so an agent isn't woken for it", async () => {
  const before = calls("Ada").length;
  says(BOSS, [use("tell_agent", { agent: "Ada", text: "Merge your work into main." })], [use("start_agent", { name: "merger", job: "Merge Ada's work into the main branch.", where: "shop" })], text("Press Merge on its card."));
  await ask("merge Ada's work");
  await quiet();
  assert.equal(calls("Ada").length, before);
  assert.equal(byName("merger"), undefined);
  assert.match(last(BOSS), /press Merge on the agent's card here/);
});

test("two agents with one name need the project, and errors go back to the model", async () => {
  const p = await api("POST", "/api/projects", { name: "Other" });
  await api("POST", "/api/agents", { keyId, name: "Ada", model: "claude-test", repo: site.cwd, project: p.id });
  says(BOSS, [use("tell_agent", { agent: "Ada", text: "Hi." })], [use("tell_agent", { agent: "Ada in Other", text: "Hi." })]);
  says("Ada", text("Hello."));
  await ask("say hi to the Ada in Other");
  await until(() => book.jobs.some((j) => j.name === "Ada in Other" && j.state === "done"));
  assert.match(last(BOSS), /more than one Ada: Ada in (?:Main|Other) and Ada in (?:Main|Other)/);
});

test("a boss with no agents or lists around it stays out of everything else", async () => {
  assert.ok(!agents.all().some((a) => a.boss));
  const s = await api("GET", "/api/state");
  assert.equal(s.boss.agent.name, "Boss");
  assert.ok(!s.agents.some((a) => a.id === s.boss.agent.id));
  assert.ok(s.boss.jobs.length > 10);
  assert.equal(desk.get().data.project, "boss");
});

test("alerts about the boss open its own page", async () => {
  const { alerts } = await import("../web/alerts.js");
  const seen = [];
  const hear = alerts({ say: (title, body, hash) => seen.push(hash), projectOf: (id) => (id === "b" ? "boss" : "main") });
  hear({ op: "request", request: { id: "1", agentId: "b", agent: "Boss", kind: "boss", act: "stop", target: "Ada" } });
  hear({ op: "chat", msg: { from: "Boss", to: "user", text: "Hi.", project: "boss" } });
  hear({ op: "agent", agent: { id: "b", name: "Boss", status: "error", project: "boss" } });
  hear({ op: "chat", msg: { from: "Ada", to: "user", text: "Hi.", project: "main" } });
  hear({ op: "agent", agent: { id: "a", name: "Ada", status: "error", project: "main" } });
  assert.deepEqual(seen, ["#/boss", "#/boss", "#/boss", "#/chat", "#/agent/a"]);
});

test("clear empties the chat and the list, and the agents stay", async () => {
  const n = agents.all().length;
  await api("POST", "/api/boss/clear");
  assert.equal(book.jobs.length, 0);
  assert.equal(boss().events.length, 0);
  assert.equal(agents.all().length, n);
});
