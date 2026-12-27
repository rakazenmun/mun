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
let flood = null;
let poured = 0;
async function pour(res, { code = 200, type = "text/event-stream", piece, most = 1.5e8 }) {
  res.writeHead(code, { "content-type": type });
  for (poured = 0; !res.destroyed && poured < most; poured += piece.length) if (!res.write(piece)) await new Promise((r) => ["drain", "close"].forEach((e) => res.once(e, r)));
  res.end();
}
const listen = (seen) => new Promise((done) => {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      seen.push({ url: req.url, key: req.headers.authorization, body });
      const to = move?.(req.url);
      if (to) return res.writeHead(307, { location: to }).end();
      if (flood?.(req.url)) return pour(res, flood(req.url));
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

test("a reply that never ends is stopped, and a long one isn't", async () => {
  const { chat } = await import("../src/providers/chat.js");
  const { ollama } = await import("../src/providers/ollama.js");
  const bit = Array.from({ length: 20000 }, (_, i) => `w${i} `).join("").slice(0, 100000);
  const sse = (delta) => ({ piece: `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n` });
  const line = (message) => ({ piece: `${JSON.stringify({ message })}\n` });
  const file = { type: "application/json", piece: " ".repeat(100000) };
  const step = (p, heard = () => {}) => p.step({ model: "m", system: "", history: [{ role: "user", content: "hi" }], tools: [{ name: "write_file", description: "", params: {} }], on: heard });
  const over = async (p, url, what, limit) => {
    flood = (u) => u.endsWith(url) && what;
    await assert.rejects(p, { code: "endless" }, JSON.stringify(what).slice(0, 60));
    assert.ok(poured < limit, `${poured} read`);
  };
  const c = chat("custom", "", `${bad.url}/v1`);
  for (const d of [{ reasoning: bit }, { content: bit }, { tool_calls: [{ index: 0, function: { name: "write_file", arguments: bit } }] }, { tool_calls: Array(2000).fill({ function: { name: "x" } }) }, { reasoning_details: [{ type: "reasoning.text", text: bit }] }]) await over(() => step(c), "/completions", sse(d), 4e7);
  for (const what of [{ piece: bit }, file, { ...file, code: 400 }]) await over(() => step(c), "/completions", what, 6e7);
  await over(() => c.models(), "/models", file, 6e7);
  const o = ollama("", bad.url);
  for (const m of [{ thinking: bit }, { content: bit }, { tool_calls: Array(2000).fill({ function: { name: "x" } }) }]) await over(() => step(o), "/chat", line(m), 4e7);
  for (const what of [{ piece: bit }, { ...file, code: 400 }]) await over(() => step(o), "/chat", what, 6e7);
  await over(() => o.models(), "/tags", file, 6e7);
  flood = (u) => u.endsWith("/completions") && { ...sse({ content: bit.slice(0, 5000) }), most: 3e6 };
  const long = await step(c);
  assert.ok(long.text.length > 1.9e6 && long.text.endsWith(bit.slice(4900, 5000)));
  flood = null;

  usage = {};
  const a = await api("POST", "/api/agents", { keyId: key.id, name: "Cy", model: "m" });
  flood = (u) => u.endsWith("/completions") && sse({ reasoning: bit });
  const d = await say(a, "think");
  assert.equal(d.agent.status, "error");
  assert.equal(d.events.at(-1).text, "m's reply didn't end, so mun stopped it.");
  flood = null;
});
