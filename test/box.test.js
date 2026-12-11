import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-box-"));
process.env.MUN_HOME = home;
process.env.MUN_BOX_ENGINE ||= "docker";
process.env.MUN_BOX_IMAGE ||= "mirror.gcr.io/library/alpine:3.20";

let skip = false;
try {
  execFileSync(process.env.MUN_BOX_ENGINE.split(" ")[0], ["image", "inspect", process.env.MUN_BOX_IMAGE], { stdio: "ignore" });
} catch {
  skip = "no container engine or image here";
}

const store = await import("../src/store.js");
const box = await import("../src/box.js");
const { runTool } = await import("../src/tools.js");

test("a boxed command sees only its folder and no internet", { skip }, async () => {
  store.setSettings({ boxes: true, boxMemory: 0.25 });
  const folder = fs.mkdtempSync(path.join(home, "work-"));
  fs.writeFileSync(path.join(folder, "note.txt"), "hello");
  const agent = { id: "boxtest1", name: "Tess", folder };
  const asked = [];
  const ctx = { signal: new AbortController().signal, ask: async (r) => (asked.push(r), "deny") };

  let res = await runTool(agent, "run_command", { command: "pwd; cat note.txt; ls /home /root 2>&1 | head -3; echo made > out.txt", reason: "test" }, ctx);
  assert.match(res.output, /^\[box\]/);
  assert.match(res.output, /\/work\nhello/);
  assert.equal(asked.length, 0);
  assert.equal(fs.readFileSync(path.join(folder, "out.txt"), "utf8").trim(), "made");

  res = await runTool(agent, "run_command", { command: "wget -q -T 3 -O- http://example.com >/dev/null 2>&1 && echo NET || echo NONET", reason: "test" }, ctx);
  assert.match(res.output, /NONET/);

  await assert.rejects(runTool(agent, "run_command", { command: "echo hi", reason: "needs npm", internet: true }, ctx), /denied internet/);
  assert.equal(asked[0].kind, "net");

  res = await runTool(agent, "run_command", { command: "cat /sys/fs/cgroup/memory/memory.limit_in_bytes 2>/dev/null || cat /sys/fs/cgroup/memory.max", reason: "test" }, ctx);
  assert.match(res.output, /268435456/);

  await box.measure();
  const mine = box.info().boxes.find((b) => b.name.startsWith("mun-boxtest1-"));
  assert.ok(mine && mine.size > 0);
  assert.ok(box.used() >= mine.size);

  await box.remove("boxtest1");
  const left = execFileSync("docker", ["ps", "-a", "--filter", "label=mun.agent=boxtest1", "--format", "{{.Names}}"]).toString().trim();
  assert.equal(left, "");
});
