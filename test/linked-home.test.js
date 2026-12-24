import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const real = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-real-")));
const link = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mun-link-")), "home");
fs.symlinkSync(real, link);
process.env.MUN_HOME = link;
process.env.MUN_TEST_MODEL = "1";

const store = await import("../src/store.js");
const share = await import("../src/share.js");

test.after(() => {
  fs.rmSync(path.dirname(link), { recursive: true, force: true });
  fs.rmSync(real, { recursive: true, force: true });
});

test("a template from an agent in mun's own folder starts a new folder when the home is a link", () => {
  const agent = store.addAgent({ keyId: "test", name: "Lin", model: "mun-test" });
  assert.ok(agent.folder.startsWith(real));
  assert.equal(store.addTemplate(agent, "Lin kind").folder, "");
});

test("a shared run hides the real path behind a linked home", () => {
  const agent = store.addAgent({ keyId: "test", name: "Lou", model: "mun-test" });
  const out = share.page(agent, [{ type: "tool", name: "read_file", label: "x", status: "done", output: `read ${path.join(real, "keys.json")}`, at: Date.now() }]);
  assert.equal(out.html.includes(real), false);
});

test("Allow Always on a folder never covers mun's own files, even behind a link", async () => {
  const { allowed } = await import("../src/broker.js");
  const agent = store.addAgent({ keyId: "test", name: "Lee", model: "mun-test" });
  store.addRule(agent.id, { kind: "path", target: path.dirname(real), act: "read" });
  assert.equal(allowed(agent, "path", path.join(path.dirname(real), "other.txt"), "read"), true);
  assert.equal(allowed(agent, "path", path.join(real, "keys.json"), "read"), false);
});
