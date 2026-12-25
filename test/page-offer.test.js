import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-offer-"));
process.env.MUN_HOME = path.join(home, ".mun");
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const real = process.env.MUN_CHROME_BIN;
process.env.MUN_CHROME_BIN = "somewhere";
const mock = await mockServer();
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
const { find } = await import("../src/page/chrome.js");
const { shutAll } = await import("../src/page/view.js");
const server = await start({ port: 0 });
const say = (text) => [{ text }];

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error);
  return out;
}

const key = await api("POST", "/api/keys", { provider: "anthropic", label: "k", secret: "sk-ant-example-key" });
const sent = (name) => mock.seen.filter((s) => s.body?.stream && JSON.stringify(s.body.system).includes(`You are ${name},`)).map((s) => s.body);
const has = (body) => body.tools.some((t) => t.name === "view_page");

async function run(name, text, ...turns) {
  mock.queue.by[name] = turns;
  await api("POST", "/api/chat", { to: name, text });
  const r = agents.get((await api("GET", "/api/state")).agents.find((a) => a.name === name).id);
  for (let i = 0; i < 2400 && (r.status !== "idle" || mock.queue.by[name].length); i++) await new Promise((go) => setTimeout(go, 25));
  return sent(name);
}

const make = (name, more) => api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", ...more });

test.after(() => {
  shutAll();
  server.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("only agents that work on web pages pay for view_page", async () => {
  await make("Sam");
  assert.deepEqual((await run("Sam", "Sum up my notes", say("Done."))).map(has), [false]);
  await make("Wes");
  assert.deepEqual((await run("Wes", "Build me a landing page", say("Done."))).map(has), [true]);
  const folder = path.join(home, "site");
  fs.mkdirSync(path.join(folder, "src"), { recursive: true });
  fs.writeFileSync(path.join(folder, "src", "App.jsx"), "x");
  await make("Fay", { folder });
  assert.deepEqual((await run("Fay", "Look around", say("Done."))).map(has), [true]);
  await make("Zed");
  const write = [{ tool: "write_file", input: { path: "index.html", content: "<h1>Hi</h1>" } }];
  assert.deepEqual((await run("Zed", "Make a card for my mom", write, say("Done."))).map(has), [false, true]);
});

test("with no browser around the tool isn't there", async () => {
  process.env.MUN_CHROME_BIN = "";
  await make("Nia");
  assert.deepEqual((await run("Nia", "Build me a web page", say("Done."))).map(has), [false]);
});

test("before a plan is OKed a page can be looked at but not clicked", async (t) => {
  delete process.env.MUN_CHROME_BIN;
  if (real) process.env.MUN_CHROME_BIN = real;
  if (!find()) return t.skip("no Chrome here");
  const folder = path.join(home, "plan");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "index.html"), "<h1>Hi</h1><button>Go</button>");
  await make("Pat", { folder, plan: true });
  const view = (input) => [{ tool: "view_page", input }];
  const all = await run("Pat", "Fix the web page", view({ page: "index.html" }), view({ do: ["click Go"] }), say("Done."));
  const results = all.at(-1).messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === "tool_result").map((b) => JSON.stringify(b.content));
  assert.match(results[0], /\[1\] button Go/);
  assert.match(results[1], /Show your plan with show_plan/);
});
