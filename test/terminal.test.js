import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-term-"));
const { command } = await import("../src/terminal.js");

test("a terminal opens in the agent's folder on each system", () => {
  assert.deepEqual(command("/a b", { platform: "darwin" }), ["/usr/bin/open", ["-a", "Terminal", "/a b"]]);
  const [bin, args] = command("C:\\a & b", { platform: "win32" });
  assert.equal(bin, "powershell.exe");
  assert.ok(!args.join(" ").includes("a & b"));
  assert.deepEqual(command("/a", { platform: "linux", has: (p) => p === "/usr/bin/konsole" }), ["/usr/bin/konsole", []]);
  assert.throws(() => command("/a", { platform: "linux", has: () => false }), /didn't find a terminal/);
});
