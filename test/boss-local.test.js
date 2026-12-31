import test from "node:test";
import assert from "node:assert/strict";
import { api, ask, book, boss, byName, close, jobOf, keyId, last, mock, quiet, repo, says, stands, store, text, until, use } from "./boss-start.js";

// a small local model forgets half of what you said, so mun helps it
const shop = repo("shop");
const blog = repo("blog");
const local = (...steps) => mock.queue.ollama.push(...steps);
const calls = () => mock.seen.filter((s) => s.url === "/api/chat");
test.after(close);

test("setup", async () => {
  await api("POST", "/api/agents", { keyId, name: "Ada", model: "claude-test", repo: shop.cwd });
  await api("POST", "/api/agents", { keyId, name: "Leo", model: "claude-test", repo: blog.cwd });
  const { id } = await api("POST", "/api/keys", { provider: "ollama", label: "Local", url: mock.url });
  await api("POST", "/api/boss/open");
  await api("PATCH", `/api/agents/${boss().data.id}`, { keyId: id, model: "qwen3:8b", think: "off" });
});

test("one job in a message is one call", async () => {
  local([use("start_agent", { name: "one", job: "Make the cart in shop ignore qty.", where: "shop" })]);
  says("one", text("Fixed."));
  await ask("1. in shop the cart ignores qty, fix it. 2. say hi to me");
  await stands("one", "done");
  await quiet();
  assert.equal(calls().length, 1);
  assert.match(last("one"), /to you: in shop the cart ignores qty, fix it\\n *\\n *In other words: Make the cart in shop ignore qty\."/);
});

test("when it starts only the first of two, it's asked once for the second", async () => {
  const before = calls().length;
  local([use("start_agent", { name: "page", job: "Add it.", where: "shop" })], [use("start_agent", { name: "page-test", job: "Test it.", where: "shop", after: ["page"] })]);
  says("page", text("Added."));
  says("page-test", text("Tested."));
  await ask("add a page to shop, then test it");
  await stands("page-test", "done");
  await quiet();
  assert.equal(calls().length, before + 2);
  assert.match(JSON.stringify(calls().at(-1).body.messages), /start that now too with start_agent and after/);
});

test("told to compare, it gets both answers even when it forgot to ask for them", async () => {
  const before = calls().length;
  local([use("start_agent", { name: "slogan-a", job: "A slogan.", where: "new" }), use("start_agent", { name: "slogan-b", job: "A slogan.", where: "new" })], [{ text: "B is better." }]);
  says("slogan-a", text("Warm bread."));
  says("slogan-b", text("Baked at dawn."));
  await ask("have two agents each write a slogan, then tell me which is better");
  await until(() => boss().events.some((e) => e.dir === "out" && e.text === "B is better."));
  await quiet();
  assert.equal(calls().length, before + 2);
  assert.match(JSON.stringify(calls().at(-1).body.messages.at(-1)), /The user wrote: have two agents[\s\S]*> Warm bread\.[\s\S]*> Baked at dawn\./);
  assert.ok(boss().events.some((e) => e.type === "note" && e.text === "Boss answers you when slogan-a and slogan-b are done."));
  assert.equal(book.waits.length, 0);
});

test("a folder you didn't name is turned down, so it asks you", async () => {
  for (const where of ["blog", "new"]) {
    local([use("start_agent", { name: "typo", job: "Fix the typo.", where })], [{ text: "In shop or blog?" }]);
    boss().events.length = 0;
    await ask("fix the typo on the about page");
    await quiet();
    assert.equal(byName("typo"), undefined);
  }
  local([use("start_agent", { name: "typo", job: "Fix the typo.", where: "blog" })]);
  says("typo", text("Fixed."));
  await ask("blog");
  await stands("typo", "done");
  assert.ok(store.sameDir(jobOf("typo").place, blog.cwd));
});

test("a hello starts nothing", async () => {
  local([use("start_agent", { name: "busy", job: "Compare them.", where: "new" })], [{ text: "Hey." }]);
  await ask("hey");
  await quiet();
  assert.equal(byName("busy"), undefined);
});
