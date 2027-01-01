import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import electron from "electron";

const top = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-tabs-"));
Object.assign(process.env, { MUN_HOME: path.join(top, "home"), MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" });
const { start } = await import("../../src/server.js");
const server = await start({ port: 0 });

test.after(() => {
  server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

// playwright tells every page it's in sight, so this browser runs without it
test("eight tabs of mun in one browser all work, and one you come back to has what happened meanwhile", async () => {
  const env = { ...process.env, TABS_DIR: path.join(top, "browser"), TABS_URL: `http://localhost:${server.address().port}/?k=${server.token}` };
  const { stdout } = await promisify(execFile)(electron, [fileURLToPath(new URL("../files/tabs.cjs", import.meta.url)), ...(process.platform === "linux" ? ["--no-sandbox"] : [])], { env, timeout: 90000 });
  assert.deepEqual(JSON.parse(/GOT (.*)/.exec(stdout)[1]), ["No agents yet", 200, "Made in tab 8"]);
});
