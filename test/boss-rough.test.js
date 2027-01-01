import test from "node:test";
import assert from "node:assert/strict";
import { agents, api, ask, boss, BOSS, byName, close, jobOf, quiet, repo, says, stands, store, text, until, use } from "./boss-start.js";

// what you do while the agents are still at it
const shop = repo("shop");
test.after(close);

const slow = (...steps) => {
  let go;
  const s = [...steps];
  s.when = new Promise((done) => (go = done));
  return Object.assign(s, { go });
};

test("a job that waits for another agent doesn't hide the one its own agent is on", async () => {
  const [one, two] = [slow({ text: "One is done." }), slow({ text: "B is written." })];
  says("first", one, text("Two is done."));
  says("second", two);
  says("third", text("Tested."));
  says(BOSS, [use("start_agent", { name: "first", job: "Fix a.txt.", where: shop.cwd }), use("start_agent", { name: "second", job: "Write b.txt.", where: shop.cwd }), use("start_agent", { name: "third", job: "Test it.", where: shop.cwd, after: ["first"] })]);
  await ask(`In ${shop.cwd}, fix it, write b and test the fix`);
  await quiet();
  const job = jobOf("first");
  says(BOSS, [use("tell_agent", { agent: "first", text: "Do two.", after: ["second"] })]);
  await ask("once b is written, first should do two");
  await quiet();
  assert.equal(jobOf("first").state, "later");
  one.go();
  await stands("third", "done");
  assert.equal(job.state, "done");
  assert.equal(jobOf("first").state, "later");
  two.go();
  await stands("first", "done");
  assert.match(jobOf("first").said, /Two is done/);
});

test("a job you take back while its folder is being made starts no agent", async () => {
  says(BOSS, [use("start_agent", { name: "holds", job: "A.", where: shop.cwd }), use("start_agent", { name: "never", job: "B.", where: shop.cwd, after: ["holds"] })]);
  const hold = slow({ text: "A." });
  says("holds", hold);
  await ask("a, then b");
  await quiet();
  const { id } = await stands("never", "later");
  const now = api("POST", `/api/boss/jobs/${id}/now`);
  await until(() => jobOf("never").going || jobOf("never").state !== "later");
  await api("DELETE", `/api/boss/jobs/${id}`);
  await now;
  assert.equal(jobOf("never").state, "dropped");
  assert.equal(byName("never"), undefined);
  hold.go();
  await stands("holds", "done");
  assert.equal(byName("never"), undefined);
});

test("a folder you named goes into the job, also when the boss forgets it", async () => {
  const other = repo("other");
  for (const input of [{}, { where: "" }]) {
    const name = `in-other-${Object.keys(input).length}`;
    says(BOSS, [use("start_agent", { name, job: "Fix it.", ...input })], [use("start_agent", { name, job: "Fix it.", where: other.cwd })]);
    says(name, text("Fixed."));
    await ask(`fix the typos in ${other.cwd}.`);
    const j = await stands(name, "done");
    assert.match(boss().events.findLast((e) => e.status === "failed").output, /The user named .*other\. Give that as where/);
    assert.ok(store.sameDir(j.place, other.cwd));
  }
  says(BOSS, [use("start_agent", { name: "nowhere", job: "Fix it." })], text("Which folder?"));
  await ask("fix the typos in /no/such/place");
  await quiet();
  assert.match(boss().events.findLast((e) => e.status === "failed").output, /Say where it should work/);
});
