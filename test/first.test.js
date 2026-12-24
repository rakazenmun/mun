import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-first-"));
process.env.MUN_HOME = home;
const store = await import("../src/store.js");
const { inside } = await import("../desktop/show.js");
const demo = await import("../src/demo.js");

test.after(() => fs.rmSync(home, { recursive: true, force: true }));

test("showing a file stays inside the agent's folder", () => {
  const a = store.addAgent({ keyId: "local", name: "Ada", model: "m" });
  assert.equal(inside(a.id), a.folder);
  fs.writeFileSync(path.join(a.folder, "todo.html"), "hi");
  assert.equal(inside(a.id, "todo.html"), path.join(a.folder, "todo.html"));
  assert.equal(inside(a.id), path.join(a.folder, "todo.html"));
  assert.equal(inside(a.id, "gone.html"), "");
  assert.equal(inside(a.id, "../"), "");
  assert.equal(inside(a.id, path.join(home, "agents.json")), "");
  assert.equal(inside("nope", "todo.html"), "");
});

test("the demo names the python this computer has", () => {
  const set = (three, two) => Object.assign(process.env, { MUN_PYTHON3_BIN: three, MUN_PYTHON_BIN: two });
  set("/opt/bin/python3", "/opt/bin/python");
  assert.equal(demo.python(), "python3");
  set("", "/opt/bin/python");
  assert.equal(demo.python(), "python");
  set("C:\\Users\\b\\AppData\\Local\\Microsoft\\WindowsApps\\python3.exe", "");
  assert.equal(demo.python(), "");
  set("", "");
  assert.equal(demo.python(), "");
});
