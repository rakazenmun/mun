import test from "node:test";
import assert from "node:assert/strict";
import { Cache } from "../src/cache.js";

const clock = () => {
  const now = () => now.at;
  now.at = 1000;
  return now;
};

test("keeps and counts", () => {
  const c = new Cache();
  c.set("a", 1);
  assert.equal(c.get("a"), 1);
  assert.equal(c.get("b"), undefined);
  assert.deepEqual(c.stats(), { size: 1, hits: 1, misses: 1, rate: 0.5 });
});

test("keys can be numbers and keep their order", () => {
  const c = new Cache({ max: 2 });
  c.set(9, "nine");
  c.set(1, "one");
  c.set(5, "five");
  assert.equal(c.has(9), false);
  assert.equal(c.has(1), true);
  assert.equal(c.get("1"), undefined);
});

test("reading a key makes it the newest", () => {
  const c = new Cache({ max: 2 });
  c.set("a", 1);
  c.set("b", 2);
  c.get("a");
  c.set("c", 3);
  assert.equal(c.has("a"), true);
  assert.equal(c.has("b"), false);
});

test("items end after ttl", () => {
  const now = clock();
  const c = new Cache({ ttl: 50, now });
  c.set("a", 1);
  now.at += 49;
  assert.equal(c.get("a"), 1);
  now.at += 2;
  assert.equal(c.has("a"), false);
  assert.equal(c.get("a"), undefined);
  assert.equal(c.size, 0);
});

test("wrap makes a value once, even for calls at the same time", async () => {
  const c = new Cache();
  let made = 0;
  const make = async () => ++made;
  assert.deepEqual(await Promise.all([c.wrap("a", make), c.wrap("a", make)]), [1, 1]);
  assert.equal(await c.wrap("a", make), 1);
  assert.equal(made, 1);
});
