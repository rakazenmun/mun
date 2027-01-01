import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-pulling-"));
Object.assign(process.env, { MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_PULL_QUIET_MS: "150" });
let play;
const ollama = http.createServer((q, r) => {
  q.resume();
  r.writeHead(200, { "content-type": "application/x-ndjson" });
  play((x) => r.write(JSON.stringify(x) + "\n"), r);
});
await new Promise((ok) => ollama.listen(0, "127.0.0.1", ok));
const store = await import("../src/store.js");
const { bus } = await import("../src/bus.js");
const { pull, pulls } = await import("../src/pull.js");
const id = store.addKey({ provider: "ollama", label: "Mine", url: `http://127.0.0.1:${ollama.address().port}` });
const told = [];
bus.on("out", (p) => p.op === "pull" && told.push(p));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test.after(() => {
  ollama.closeAllConnections();
  ollama.close();
});

test("a download that stands still says so and keeps its place", async () => {
  let go;
  play = async (w, r) => {
    w({ status: "pulling manifest" });
    w({ status: "pulling aa", digest: "aa", total: 5e6, completed: 2e6 });
    await new Promise((ok) => (go = ok));
    w({ status: "pulling aa", digest: "aa", total: 5e6, completed: 2e6 });
    await wait(20);
    w({ status: "pulling aa", digest: "aa", total: 5e6, completed: 5e6 });
    w({ status: "verifying sha256 digest" });
    await wait(300);
    w({ status: "success" });
    r.end();
  };
  const done = pull(id, "q:4b");
  for (let i = 0; i < 100 && !told.at(-1)?.lost; i++) await wait(30);
  assert.deepEqual([told.at(-1).lost, told.at(-1).done, told.at(-1).total], [true, 2e6, 5e6]);
  assert.equal(pulls()[`${id} q:4b`].lost, true, "a page that opens now shows it too");
  go();
  await done;
  const after = told.slice(told.findLastIndex((p) => p.lost) + 1);
  assert.equal(after[0].done, 5e6, "no word that it goes on before it does");
  assert.ok(!after.some((p) => p.lost), "checking a big file is quiet too");
  assert.equal(after.at(-1).finished, true);
  assert.deepEqual(pulls(), {});
});

test("a break shows at once, and the bar doesn't start over", async () => {
  told.length = 0;
  let n = 0;
  play = (w, r) => {
    w({ status: "pulling manifest" });
    if (n++) w({ status: "success" });
    else {
      w({ status: "pulling aa", digest: "aa", total: 5e6, completed: 3e6 });
      w({ error: "max retries exceeded: unexpected EOF" });
    }
    r.end();
  };
  await pull(id, "q:4b");
  const at = told.findIndex((p) => p.lost);
  assert.ok(at > 0);
  assert.deepEqual([told[at + 1].status, told[at + 1].done], ["pulling manifest", 3e6]);
});

test("a full disk ends it with the reason", async () => {
  play = (w, r) => r.end(JSON.stringify({ error: "write /blobs/sha256-aa-partial: no space left on device" }) + "\n");
  await assert.rejects(pull(id, "q:4b"), /^Error: Your disk is full, so q:4b couldn't download\. Free up some space, then try again\./);
  assert.match(told.at(-1).error, /^Your disk is full/);
  assert.deepEqual(pulls(), {});
});
