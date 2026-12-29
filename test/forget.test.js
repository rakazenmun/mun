import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import v8 from "node:v8";
import vm from "node:vm";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-forget-")));
process.env.MUN_HOME = path.join(top, "mun");
const undo = await import("../src/undo.js");
const store = await import("../src/store.js");
const agents = await import("../src/agent.js");
v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc");

const used = () => {
  gc();
  return process.memoryUsage().heapUsed / 1e6;
};

test("an agent you delete doesn't leave its files in memory", async () => {
  const folder = path.join(top, "work");
  for (let d = 0; d < 40; d++) {
    fs.mkdirSync(path.join(folder, `part${d}`), { recursive: true });
    for (let n = 0; n < 100; n++) fs.writeFileSync(path.join(folder, `part${d}`, `a-file-with-a-long-name-${n}.txt`), `${d} ${n}`);
  }
  const keyId = store.addKey({ provider: "anthropic", label: "a", secret: "sk-ant-test-1" });
  const once = async () => {
    const { id } = agents.create({ name: "Ada", keyId, model: "claude-test", folder });
    const done = await undo.watch({ ...agents.get(id)?.data, id, folder });
    await done("ls");
    agents.remove(id);
    await new Promise((r) => setTimeout(r, 100));
  };
  await once();
  const before = used();
  for (let n = 0; n < 10; n++) await once();
  const grew = used() - before;
  assert.ok(grew < 4, `${grew.toFixed(1)} MB stayed`);
});

test.after(() => fs.rmSync(top, { recursive: true, force: true }));
