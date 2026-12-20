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
