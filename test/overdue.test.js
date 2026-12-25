import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-overdue-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const put = (name, data) => fs.writeFileSync(path.join(home, name), JSON.stringify(data));
put("keys.json", [{ id: "k1", provider: "anthropic", label: "k", secret: "sk-ant-test-123456", added: 1 }]);
put("agents.json", [{ id: "a1", keyId: "k1", name: "Ann", model: "claude-test", role: "", folder: home, mcp: ["m1"], added: 1 }]);
put("mcp.json", [{ id: "m1", name: "Slow", env: { DELAY: "700" }, headers: {}, command: `"${process.execPath}" "${path.resolve("test/files/many-mcp.js")}"` }]);
put("schedules.json", [{ id: "s1", agentId: "a1", text: "check the shop", repeat: "day", time: "09:00", day: 0, at: 0, next: Date.now() - 60000 }]);
mock.queue.by.Ann = [[{ text: "Checked." }]];
const { start } = await import("../src/server.js");
const mcp = await import("../src/mcp.js");
const server = await start({ port: 0 });

test.after(() => {
  mcp.remove("m1");
  server.close();
  mock.server.close();
});

test("a scheduled run that was due while mun was closed waits for the agent's MCP tools", async () => {
  const steps = () => mock.seen.filter((s) => s.url.startsWith("/v1/messages") && s.body.tools);
  for (let i = 0; i < 400 && !steps().length; i++) await new Promise((r) => setTimeout(r, 25));
  assert.match(JSON.stringify(steps()[0].body.messages), /check the shop/);
  assert.ok(steps()[0].body.tools.some((t) => t.name === "mcp_slow_last"));
});

test("an odd address gets an answer", async () => {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/plugins/x/%E0`, { headers: { "x-mun-token": server.token }, signal: AbortSignal.timeout(2000) });
  assert.equal(res.status, 404);
});
