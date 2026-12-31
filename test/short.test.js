import test from "node:test";
import assert from "node:assert/strict";

const box = { getItem: () => "key", setItem() {}, removeItem() {} };
Object.assign(globalThis, { window: globalThis, localStorage: box, sessionStorage: box, location: { hash: "", pathname: "/" }, history: { replaceState() {} }, document: { querySelector: () => ({}) }, addEventListener() {} });
const { app, short } = await import("../web/state.js");

test("only what is in your home folder is written with ~", () => {
  app.home = "/Users/ben";
  assert.deepEqual(["/Users/ben", "/Users/ben/work", "/Users/benny/work", "/srv"].map(short), ["~", "~/work", "/Users/benny/work", "/srv"]);
  app.home = "C:\\Users\\ben";
  assert.deepEqual(["C:\\Users\\ben\\work", "C:\\Users\\benny"].map(short), ["~\\work", "C:\\Users\\benny"]);
});
