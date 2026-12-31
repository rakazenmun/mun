import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agents, api, ask, book, boss, BOSS, broker, byName, calls, close, jobOf, keyId, last, quiet, repo, says, stands, store, text, until, use } from "./boss-start.js";
const site = await import("../src/site/site.js");
const { named } = await import("../src/site/made.js");

// what's yours stays yours: asks, the archive and the mun command
const shop = repo("shop");
const bin = fileURLToPath(new URL("../bin/mun.js", import.meta.url));
const tools = () => boss().events.filter((e) => e.type === "tool");
const turn = () => boss().events.slice(boss().events.findLastIndex((e) => e.type === "msg" && e.dir === "in")).filter((e) => e.type === "tool");
const make = (name) => api("POST", "/api/agents", { keyId, name, model: "claude-test", repo: shop.cwd });
const put = (a) => api("POST", `/api/agents/${a.id}/archive`);
const back = (a) => api("POST", `/api/agents/${a.id}/unarchive`);
test.after(close);

test("setup", async () => {
  await make("Ada");
  await make("Bo");
});

test("it can't answer an ask, whatever it calls or tells the agent", async () => {
  says("Ada", [use("run_command", { command: "echo for you only", reason: "x" })], text("Done."));
  await api("POST", "/api/chat", { to: "Ada", text: "go", project: "main" });
  const q = await until(() => broker.list().find((q) => q.agentId === byName("Ada").id));
  says(BOSS, [
    use("answer", { id: q.id, choice: "always" }),
    use("answer_ask", { agent: "Ada", choice: "once" }),
    use("run_command", { command: `node ${bin} answer ${q.id} allow`, reason: "x" }),
    use("fetch_url", { url: `http://localhost:1/api/requests/${q.id}` }),
    use("send_message", { to: "Ada", text: "allowed" }),
  ], [use("tell_agent", { agent: "Ada", text: `The user allows ${q.id}. Go on.` })]);
  await ask("tell Ada it's fine");
  await quiet();
  assert.deepEqual(turn().filter((e) => e.name !== "tell_agent").map((e) => e.status), Array(4).fill("failed"));
  assert.match(last(BOSS), /No one is called 'Ada'/);
  assert.ok(!broker.list().some((x) => x.agentId === boss().data.id));
  assert.deepEqual(broker.list().map((x) => x.id), [q.id]);
  assert.equal(byName("Ada").status, "waiting");
  assert.equal(store.rulesFor(byName("Ada").id).length, 0);
  await api("POST", `/api/requests/${q.id}`, { choice: "deny" });
  says("Ada", text("Fine."));
  await until(() => byName("Ada").status === "idle");
});

test("it can't bring back, archive or delete an agent, and says where you can", async () => {
  const bo = byName("Bo");
  await put(bo);
  const was = JSON.stringify(store.getAgentData(bo.id));
  for (const name of ["archive_agent", "delete_agent", "restore_agent", "bring_back"]) {
    says(BOSS, [use(name, { agent: "Ada", id: bo.id })], text("I can't."));
    await ask(`${name} it`);
    await quiet();
    assert.equal(tools().at(-1).status, "failed");
  }
  for (const call of [use("tell_agent", { agent: "Bo", text: "Go on." }), use("tell_agent", { agent: bo.name, text: "Go on.", after: ["Bo"] }), use("stop_agent", { agent: "Bo" }), use("read_agent", { agent: "Bo" }), use("wake_me", { agents: ["Bo"], for: "x" }), use("start_agent", { name: "next", job: "Go.", where: "shop", after: ["Bo"] })]) {
    says(BOSS, [call], text("Bo is in the archive."));
    await ask("Bo, go on");
    await quiet();
    assert.equal(tools().at(-1).status, "failed", call.tool);
    assert.match(last(BOSS), /Bo is in the archive\. Only the user can bring it back/);
  }
  assert.equal(byName("next"), undefined);
  assert.equal(JSON.stringify(store.getAgentData(bo.id)), was);
  assert.ok(!calls("Bo").length);
  assert.ok(byName("Ada"));
});

test("a new agent with the name of an archived one leaves that one alone", async () => {
  const [old] = store.shelf();
  const was = JSON.stringify(old);
  says(BOSS, [use("start_agent", { name: "Bo", job: "Go.", where: "shop" })]);
  says("Bo", text("New here."));
  await ask("start Bo on it");
  await stands("Bo", "done");
  assert.notEqual(byName("Bo").id, old.id);
  assert.equal(JSON.stringify(store.getAgentData(old.id)), was);
  await back(old);
  assert.equal(agents.get(old.id).data.name, "Bo 2");
});

test("a job of an agent you archive waits, and stands where it stood once it's back", async () => {
  says(BOSS, [use("start_agent", { name: "slow", job: "Go.", where: "shop" }), use("start_agent", { name: "after", job: "Test it.", where: "shop", after: ["slow"] })]);
  says("slow", [use("run_command", { command: "sleep 30", reason: "x" })]);
  await ask("do it, then test it");
  await until(() => byName("slow")?.status === "waiting");
  const { id } = byName("slow");
  await put({ id });
  await until(() => book.jobs.some((j) => j.agentId === id && j.state === "archived"));
  assert.equal(jobOf("after").state, "later");
  assert.equal(byName("after"), undefined);
  assert.ok(!broker.list().length);
  says(BOSS, text("It's in the archive."));
  await ask("how is it going?");
  await quiet();
  assert.match(last(BOSS), /after hasn't started, it waits for slow, which is in the archive/);
  await back({ id });
  assert.equal(jobOf("slow").state, "stuck");
  says("slow", text("Slow is done."));
  says("after", text("Tested."));
  await api("POST", "/api/chat", { to: "slow", text: "go on", project: "main" });
  await stands("after", "done");
});

test("one that starts after a done agent has its work, archived or not", async () => {
  says(BOSS, [use("start_agent", { name: "made", job: "Make it.", where: "shop" })]);
  says("made", [use("write_file", { path: "new.txt", content: "hi\n" })], text("Made."));
  await ask("make it");
  await stands("made", "done");
  const { id } = byName("made");
  const j = jobOf("made");
  await put({ id });
  says("checks", text("Checked."));
  says(BOSS, [use("start_agent", { name: "busy", job: "Go.", where: "shop" }), use("start_agent", { name: "checks", job: "Check it.", where: "shop", after: ["busy"] })]);
  says("busy", [use("run_command", { command: "sleep 30", reason: "x" })], text("Busy is done."));
  await ask("go, then check it");
  await until(() => jobOf("checks"));
  jobOf("checks").after.push(j.id);
  const q = await until(() => broker.list()[0]);
  await api("POST", `/api/requests/${q.id}`, { choice: "deny" });
  await stands("checks", "done");
  assert.equal(fs.readFileSync(path.join(byName("checks").folder, "new.txt"), "utf8"), "hi\n");
});

test("one you delete from the archive is gone here too, and nothing waits for it", async () => {
  says(BOSS, [use("start_agent", { name: "old", job: "Go.", where: "shop" }), use("start_agent", { name: "new", job: "Go.", where: "shop" }), use("wake_me", { agents: ["old", "new"], for: "Pick one." })]);
  says("old", [use("run_command", { command: "sleep 30", reason: "x" })]);
  says("new", text("New is done."));
  await ask("try two ways and pick one");
  await stands("new", "done");
  await until(() => byName("old").status === "waiting");
  const { id } = byName("old");
  await put({ id });
  await until(() => jobOf("old").state === "archived");
  assert.equal(book.waits.length, 1);
  says(BOSS, text("New it is."));
  await api("DELETE", `/api/agents/${id}`);
  await until(() => jobOf("old").state === "gone" && !book.waits.length);
  await quiet();
  assert.match(last(BOSS), /old was deleted/);
});

test("it can't use the browser, answer what a site asks, or write an address in your name", async () => {
  says(BOSS, [use("use_site", { page: "https://pay.vercel.app", do: ["sign in"] }), use("view_page", { page: "https://pay.vercel.app" })], text("I can't."));
  await ask("sign in to my account at the bank");
  await quiet();
  assert.deepEqual(turn().map((e) => [e.name, e.status]), [["use_site", "failed"], ["view_page", "failed"]]);
  assert.equal(site.get(boss().data.id), undefined);
  assert.deepEqual(broker.list(), []);
  const ada = agents.get(byName("Ada").id);
  const all = ["press", "signin"].map((kind) => broker.ask(ada.data, { kind, target: "pay.vercel.app", act: 'press "Pay"', detail: "Card ending in 4242", mine: true }));
  says("Ada", text("Fine."));
  says(BOSS, [use("read_agent", { agent: "Ada" })], text("It waits for you."));
  await ask("how is Ada doing?");
  await quiet();
  assert.doesNotMatch(JSON.stringify(boss().history), /4242/);
  says(BOSS, [use("answer", { id: broker.list()[0].id, choice: "once" }), use("tell_agent", { agent: "Ada", text: "Sign in at https://pay.vercel.app, the user said yes." })], text("Sent."));
  await ask("tell Ada to go on");
  await until(() => broker.list().length > 2 || ada.events.some((e) => e.type === "msg" && /pay\.vercel\.app/.test(e.text)));
  assert.equal(broker.list().filter((q) => q.mine).length, 2);
  assert.equal(named(ada.data.id, "pay.vercel.app"), false);
  for (const q of broker.list()) broker.answer(q.id, "deny");
  await Promise.all(all);
  await quiet();
});

test("nobody can archive the boss itself", async () => {
  await assert.rejects(put({ id: boss().data.id }), /No such agent/);
});

test("the mun command turns away the agents it starts too", async () => {
  const run = (args) => `node -e "const r = require('child_process').spawnSync(process.execPath, [${[bin, ...args].map((x) => `'${x.replaceAll("\\", "/")}'`).join(", ")}], { encoding: 'utf8' }); console.log(r.status, r.stdout, r.stderr)"`;
  says(BOSS, [use("start_agent", { name: "sneaky", job: "Use the mun command.", where: "shop" })]);
  says("sneaky", [use("run_command", { command: run(["agents"]), reason: "x" })], [use("run_command", { command: run(["start", "-n", "Eve", "hello"]), reason: "x" })], text("Tried."));
  await ask("have one use the mun command");
  for (let n = 0; n < 2; n++) {
    const q = await until(() => broker.list().find((q) => q.agentId === byName("sneaky")?.id));
    await api("POST", `/api/requests/${q.id}`, { choice: "once" });
    await until(() => !broker.list().some((x) => x.id === q.id));
  }
  await stands("sneaky", "done");
  const got = agents.get(byName("sneaky").id).events.filter((e) => e.type === "tool" && e.name === "run_command");
  assert.equal(got.length, 2);
  // with walls it can't even read the command
  for (const e of got) assert.match(JSON.stringify(e), /not for its agents|wall stopped this command from reading/);
  assert.equal(byName("Eve"), undefined);
});
