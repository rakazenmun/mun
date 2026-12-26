import test from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-busy-"));
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
test.after(() => (server.closeAllConnections(), server.close()));

test("a call gets through while mun is busy, also when the other address of a site doesn't work", async (t) => {
  t.mock.method(dns, "lookup", (host, o, done) => {
    done(null, [{ address: "127.0.0.1", family: 4 }, { address: "::1", family: 6 }]);
    process.nextTick(() => {
      for (const end = Date.now() + 400; Date.now() < end; );
    });
  });
  for (let i = 0; i < 4; i++) {
    const res = await fetch(`http://localhost:${server.address().port}/api/state`, { headers: { "x-mun-token": server.token, connection: "close" } });
    assert.equal(res.status, 200);
    await res.text();
  }
});
