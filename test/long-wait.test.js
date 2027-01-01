import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-long-wait-"));
let asks = 0;
let wait = {};
const server = http.createServer((q, r) => {
  asks++;
  q.resume().on("end", () => r.writeHead(429, { "content-type": "application/json", ...wait }).end(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "Too many tokens" } })));
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const { anthropic } = await import("../src/providers/anthropic.js");
const { openai } = await import("../src/providers/openai.js");
const { explain } = await import("../src/errors.js");

test.after(() => {
  server.closeAllConnections();
  server.close();
  fs.rmSync(process.env.MUN_HOME, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

for (const [name, make] of Object.entries({ anthropic, openai })) {
  test(`a long wait ${name} asks for comes back at once, so the limit shows`, { timeout: 15000 }, async () => {
    for (const [head, ms] of [[{ "retry-after": "2400" }, 2400e3], [{ "retry-after": "40" }, 40e3], [{ "retry-after": new Date(Date.now() + 300e3).toUTCString() }, 300e3]]) {
      [asks, wait] = [0, head];
      const p = make("made-up-key-12345", `http://127.0.0.1:${server.address().port}`);
      const err = await p.step({ model: "m", system: "s", history: [p.addUser ? { role: "user", content: "hi" } : "hi"], tools: [], on: () => {}, signal: AbortSignal.timeout(5000) }).catch((e) => e);
      assert.equal(err.status, 429, `${JSON.stringify(head)} ${err}`);
      assert.equal(asks, 1);
      const left = explain(err, { provider: name }, "m").until - Date.now();
      assert.ok(Math.abs(left - ms) < 5000, `${left} for ${ms}`);
    }
  });
}
