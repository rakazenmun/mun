import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-restart-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mun-box-"));
fs.writeFileSync(path.join(home, "keys.json"), JSON.stringify([{ id: "k1", provider: "ollama", label: "Ollama", secret: "", url: mock.url, added: 1 }]));
fs.writeFileSync(path.join(home, "agents.json"), JSON.stringify([{ id: "a1", keyId: "k1", name: "Doall", model: "qwen3:8b", role: "", folder, full: false, added: 1 }]));
fs.mkdirSync(path.join(home, "agents", "a1"), { recursive: true });
const old = [
  { type: "msg", dir: "in", from: "user", to: "Doall", text: "hey", files: [], n: 1, at: 1 },
  { type: "msg", dir: "in", from: "user", to: "Doall", text: "think", files: [], n: 3, at: 3 },
  { type: "msg", dir: "in", from: "user", to: "Doall", text: "also this", files: [], n: 4, at: 4 },
  { type: "thinking", text: "long think", n: 2, at: 2, end: 5 },
];
fs.writeFileSync(path.join(home, "agents", "a1", "events.jsonl"), old.map((e) => JSON.stringify({ ...e, agentId: "a1" })).join("\n") + "\n");

const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = (await (await fetch(base)).text()).match(/name="mun-token" content="(\w+)"/)[1];

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

test.after(() => {
  server.close();
  mock.server.close();
});

test("events loaded out of order keep unique numbers", async () => {
  const first = await api("GET", "/api/agents/a1");
  assert.deepEqual(first.events.map((e) => e.n), [1, 2, 3, 4]);
  mock.queue.ollama.push([{ thinking: "x is 7/11" }, { tool: "send_message", input: { to: "user", text: "x = 14/11" } }], [{ text: "filler" }]);
  await api("POST", "/api/chat", { to: "Doall", text: "whats 88x+8=120" });
  const { events } = await until(async () => {
    const a = await api("GET", "/api/agents/a1");
    return a.events.some((e) => e.type === "msg" && e.dir === "out") && a;
  });
  const ns = events.map((e) => e.n);
  assert.equal(new Set(ns).size, ns.length);
  assert.ok(events.slice(4).every((e) => e.n > 4));
  assert.equal(events.find((e) => e.type === "thinking" && e.n > 4).text, "x is 7/11");
});
