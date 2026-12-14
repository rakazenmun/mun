import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-box-"));
process.env.MUN_TEST_MODEL = "1";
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

test("a boxed command sees only its folder and has internet only while the switch is on", { skip }, async () => {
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

  res = await runTool({ ...agent, full: true }, "run_command", { command: "pwd", reason: "test", where: "box" }, ctx);
  assert.match(res.output, /^\[box\]\nexit code 0\n\/work/);

  res = await runTool(agent, "run_command", { command: "cat /proc/net/route | wc -l", reason: "test" }, ctx);
  assert.ok(Number(res.output.trim().split("\n").pop()) > 1, res.output);

  store.setSettings({ boxNet: false });
  res = await runTool(agent, "run_command", { command: "cat /proc/net/route | wc -l; cat note.txt", reason: "test" }, ctx);
  assert.match(res.output, /^\[box\]\nexit code 0\n1\nhello/, res.output);
  store.setSettings({ boxNet: true });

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
