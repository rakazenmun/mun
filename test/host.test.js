import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-host-"));
const { tools } = await import("../src/tools.js");

test("run_command tells the agent which shell host commands use", () => {
  const about = tools.find((t) => t.name === "run_command").description;
  if (process.platform === "win32") assert.match(about, /cmd\.exe on Windows/);
  else assert.match(about, /in sh on (macOS|Linux)/);
  if (process.platform === "darwin") assert.match(about, /python3/);
});

test("a host command that reads input gets none and finishes right away", async () => {
  const { runTool } = await import("../src/tools.js");
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mun-host-cmd-"));
  const started = Date.now();
  const res = await runTool({ id: "h1", name: "Host", folder }, "run_command", { command: process.platform === "win32" ? "findstr x" : "cat", reason: "test" }, { folder, ask: async () => "allow", signal: new AbortController().signal });
  assert.match(res.output, /exit code/);
  assert.ok(Date.now() - started < 10000, `took ${Date.now() - started}ms`);
});
