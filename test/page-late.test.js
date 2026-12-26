import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mun-late-"));
const fake = path.join(dir, "browser");
process.env.MUN_CHROME_BIN = fake;
const { chrome } = await import("../src/page/chrome.js");

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("an answer from a browser that's already gone doesn't stop mun", { skip: process.platform === "win32" && "the browser here is a shell script" }, async () => {
  fs.writeFileSync(fake, `#!/bin/sh\n(sleep 0.3; printf '{"id":1,"result":{}}\\000' >&4) &\nexit 0\n`, { mode: 0o755 });
  await assert.rejects(chrome({ port: 9, scale: 1 }), /The browser closed/);
  await new Promise((r) => setTimeout(r, 900));
});
