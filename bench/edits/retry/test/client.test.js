import test from "node:test";
import assert from "node:assert/strict";
import { Client, HttpError } from "../src/client.js";

function fake(...answers) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    const [status, body] = answers.length > 1 ? answers.shift() : answers[0];
    if (status === 0) throw new TypeError("network down");
    return { status, text: async () => (body === undefined ? "" : JSON.stringify(body)) };
  };
  return { fetch, calls };
}

test("a good answer needs one call", async () => {
  const f = fake([200, { a: 1 }]);
  const c = new Client({ base: "http://x.test", fetch: f.fetch });
  assert.deepEqual(await c.get("/a", { b: [1, 2], c: null }), { a: 1 });
  assert.equal(f.calls[0].url, "http://x.test/a?b=1&b=2");
  assert.equal(f.calls.length, 1);
});

test("a 503 and a lost connection are tried again", async () => {
  const f = fake([503], [0], [200, { ok: true }]);
  const c = new Client({ base: "http://x.test", fetch: f.fetch });
  assert.deepEqual(await c.get("/a"), { ok: true });
  assert.equal(f.calls.length, 3);
  assert.equal(c.sent, 3);
});

test("a 404 is not tried again", async () => {
  const f = fake([404, { why: "gone" }]);
  const c = new Client({ base: "http://x.test", fetch: f.fetch });
  await assert.rejects(c.get("/a"), (e) => e instanceof HttpError && e.status === 404 && e.body.why === "gone");
  assert.equal(f.calls.length, 1);
});

test("it gives up after the tries it was given", async () => {
  const f = fake([500, "no"]);
  const c = new Client({ base: "http://x.test", fetch: f.fetch, tries: 2 });
  await assert.rejects(c.get("/a"), (e) => e.status === 500);
  assert.equal(f.calls.length, 2);
});

test("a post is never sent twice", async () => {
  const f = fake([503]);
  const c = new Client({ base: "http://x.test", fetch: f.fetch });
  await assert.rejects(c.post("/a", { a: 1 }), (e) => e.status === 503);
  assert.equal(f.calls.length, 1);
});
