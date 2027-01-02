import test from "node:test";
import assert from "node:assert/strict";

process.env.MUN_PAGE_MS = "1000";
const { Tab } = await import("../src/page/tab.js");

// stands in for chrome, and takes as long as it's told to read a page
async function chrome() {
  let hear;
  const c = { ms: 0, paused: false, catches: false };
  const line = {
    on: (fn) => (hear = fn),
    send: async (method) => {
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "f" } } };
      if (method === "Page.navigate") {
        hear("Page.frameNavigated", { frame: { id: "f", url: "http://shop.test/" } });
        hear("Page.frameStoppedLoading", { frameId: "f" });
      }
      if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (method === "Debugger.pause" && c.catches) {
        c.paused = true;
        hear("Debugger.paused", { callFrames: [{ functionName: "draw", location: { scriptId: "1", lineNumber: 5 } }] });
      }
      if (method === "Debugger.resume") c.paused = false;
      if (method !== "Runtime.evaluate") return {};
      await new Promise((done) => setTimeout(done, c.ms));
      for (let i = 0; i < 400 && c.paused; i++) await new Promise((done) => setTimeout(done, 20));
      return { result: { value: "read" } };
    },
  };
  c.tab = new Tab(line, { allow: async () => true, short: (url) => url, sent() {} });
  await c.tab.start("x");
  return c;
}

test("the first page after Chrome starts gets more time than the ones after it", async () => {
  const c = await chrome();
  assert.equal(await c.tab.run("() => 1"), "read");
  c.ms = 2000;
  await c.tab.goto("http://shop.test/");
  assert.equal(await c.tab.run("() => 1"), "read");
  c.ms = 9000;
  await c.tab.goto("http://shop.test/");
  await assert.rejects(c.tab.run("() => 1"), /The page froze\. Its code has been busy for 1 seconds/);
});

test("a first page that never answers still ends", async () => {
  const c = await chrome();
  c.ms = 9000;
  await c.tab.goto("http://shop.test/");
  await assert.rejects(c.tab.run("() => 1"), /The page froze\. Its code has been busy for 3 seconds/);
});

test("a page that's only late goes on, also when mun stopped it to look", async () => {
  for (const catches of [true, false]) {
    const c = await chrome();
    await c.tab.goto("http://shop.test/");
    await c.tab.run("() => 1");
    Object.assign(c, { catches, ms: catches ? 1100 : 3500 });
    assert.equal(await c.tab.run("() => 1"), "read");
    assert.equal(c.paused, false);
  }
});
