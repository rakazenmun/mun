import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-holder-"));
process.env.MUN_HOME = home;
const { holder } = await import("../src/log.js");

test("the mun that's open is seen at every moment, also while it writes down its port", async () => {
  const log = new URL("../src/log.js", import.meta.url).href;
  const child = spawn(process.execPath, ["--input-type=module", "-e", `const { opened, door } = await import(${JSON.stringify(log)}); opened("", false, true); console.log("up"); for (const end = Date.now() + 1500; Date.now() < end; ) door({ port: 4000 + Math.floor(Math.random() * 1000) }); setInterval(() => {}, 1000);`], { env: process.env, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((done) => child.stdout.once("data", done));
  let looks = 0;
  let missed = 0;
  for (const end = Date.now() + 1200; Date.now() < end; looks++) if (!holder()) missed++;
  const over = new Promise((done) => child.on("exit", done));
  child.kill("SIGKILL");
  await over;
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  assert.equal(missed, 0, `${missed} of ${looks}`);
});
