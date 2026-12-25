import test from "node:test";
import assert from "node:assert/strict";
import { Board } from "../src/board.ts";

function full() {
  const b = new Board();
  b.add("Paint the fence", ["home"]);
  b.add("Send the invoice", ["work", "money"]);
  b.add("Call Sam", ["work"]);
  return b;
}

test("still adds and moves", () => {
  const b = full();
  b.move(2, "done");
  assert.deepEqual(b.list("done").map((t) => t.id), [2]);
  assert.throws(() => b.find(9), /No task 9/);
});

test("undo takes back the last change, one at a time", () => {
  const b = full();
  b.move(1, "doing");
  b.remove(3);
  b.undo();
  assert.equal(b.find(3).title, "Call Sam");
  assert.equal(b.find(1).status, "doing");
  b.undo();
  assert.equal(b.find(1).status, "todo");
  for (let i = 0; i < 3; i++) b.undo();
  assert.equal(b.tasks.length, 0);
  assert.equal(b.undo(), false);
});

test("search looks in titles and tags", () => {
  const b = full();
  assert.deepEqual(b.search("WORK").map((t) => t.id), [2, 3]);
  assert.deepEqual(b.search("fence").map((t) => t.id), [1]);
  assert.deepEqual(b.search("  "), []);
});

test("counts per status and tag", () => {
  const b = full();
  b.move(3, "done");
  assert.deepEqual(b.counts(), { status: { todo: 2, doing: 0, done: 1 }, tags: { home: 1, work: 2, money: 1 } });
});
