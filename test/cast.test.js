import test from "node:test";
import assert from "node:assert/strict";
import { cast, resize, sized } from "../src/page/cast.js";

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

// chrome refuses a second start while it films
function fake() {
  const p = { views: new Map(), n: 0 };
  let on = false;
  const send = async (method) => {
    await pause(2);
    if (method === "Page.startScreencast") {
      if (on) throw new Error("Screencast is already active");
      on = true;
      p.n++;
    }
    if (method === "Page.stopScreencast") on = false;
    return {};
  };
  p.tab = { send, line: { send } };
  p.filming = () => on;
  return p;
}

test("a new size while the picture starts doesn't start it twice", async () => {
  for (let wait = 0; wait < 12; wait++) {
    const p = fake();
    const go = cast(p, true);
    await pause(wait);
    await Promise.all([go, resize(p, sized({ w: 390, h: 700 + wait }))]);
    assert.equal(p.filming(), true);
  }
});

test("a picture that stops during a new size stays off, and comes back once", async () => {
  for (let wait = 0; wait < 12; wait++) {
    const p = fake();
    await cast(p, true);
    const sizing = resize(p, sized({ w: 500, h: 700 }));
    await pause(wait);
    await Promise.all([sizing, cast(p, false)]);
    assert.equal(p.filming(), false, `after ${wait}`);
    await cast(p, true);
    assert.equal(p.filming(), true);
  }
});
