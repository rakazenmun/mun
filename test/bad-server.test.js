import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-bad-"));
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";

let usage = {};
let move = null;
const listen = (seen) => new Promise((done) => {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      seen.push({ url: req.url, key: req.headers.authorization, body });
      const to = move?.(req.url);
      if (to) return res.writeHead(307, { location: to }).end();
      const out = /\/models\/?$/.test(req.url) ? { data: [{ id: "m" }] } : { choices: [{ finish_reason: "stop", message: { content: "hey" } }], usage };
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(out));
    });
  });
  server.listen(0, "127.0.0.1", () => done({ server, url: `http://127.0.0.1:${server.address().port}` }));
});
const seen = [];
const other = [];
const bad = await listen(seen);
const far = await listen(other);

const { start } = await import("../src/server.js");
const server = await start({ port: 0 });

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function say(a, text) {
  const { spend } = await api("GET", `/api/agents/${a.id}`);
  await api("POST", "/api/chat", { to: a.name, text });
  for (let i = 0; i < 400; i++) {
    await new Promise((r) => setTimeout(r, 25));
    const d = await api("GET", `/api/agents/${a.id}`);
    if (["error", "budget"].includes(d.agent.status) || (d.agent.status === "idle" && d.spend.runs.length > spend.runs.length)) return d;
  }
  throw new Error("timed out");
}

test.after(() => {
  for (const s of [server, bad.server, far.server]) {
    s.closeAllConnections();
    s.close();
  }
});

let key;
test("token counts from a bad server can't put html on the page or dodge a budget", async () => {
  key = await api("POST", "/api/keys", { provider: "custom", label: "Bad", url: `${bad.url}/v1`, secret: "custom-key-123456" });
  const a = await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "m", cap: 0.01 });
  usage = { prompt_tokens: "<img src=x onerror=alert(1)>", completion_tokens: -5e9, prompt_tokens_details: { cached_tokens: "<b>" } };
  const d = await say(a, "hi");
  for (const k of ["input", "cached", "written", "output", "cost"]) assert.ok(Number.isFinite(d.agent.spent[k]) && d.agent.spent[k] >= 0, k);
  const mine = (await api("GET", "/api/state")).keys.find((k) => k.id === key.id);
  assert.ok(!JSON.stringify([mine, d.spend]).includes("<"));
  usage = { prompt_tokens: 1e9, completion_tokens: 1 };
  await say(a, "again");
  assert.equal((await say(a, "more")).agent.status, "budget");
});

test("a server can't send your chat on to another address", async () => {
  move = (url) => `${far.url}${url}`;
  const a = await api("POST", "/api/agents", { keyId: key.id, name: "Bo", model: "m" });
  const d = await say(a, "my private words");
  assert.equal(d.agent.status, "error");
  assert.ok(d.events.at(-1).text.includes(new URL(far.url).host));
  assert.match((await api("GET", `/api/keys/${key.id}/models`)).error, /another address/);
  assert.equal(other.length, 0);
  assert.ok(seen.length < 12);
  move = (url) => (url.endsWith("/") ? null : `${url}/`);
  usage = {};
  const ok = await say(a, "same place");
  assert.equal(ok.agent.status, "idle");
  assert.equal(seen.at(-1).key, "Bearer custom-key-123456");
  move = null;
});
