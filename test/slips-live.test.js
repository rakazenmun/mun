import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-slips-live-")));
const mock = await mockServer();
const { python } = await import("../src/slips/py.js");
const long = `(${"for ".repeat(97000)})\n`;
const took = [1, 2].map(() => {
  const at = performance.now();
  python(long);
  return performance.now() - at;
});
const limit = Math.ceil(Math.min(...took) / 2);
Object.assign(process.env, { MUN_HOME: path.join(top, ".mun"), MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: mock.url, MUN_CHECK_LIMIT: String(limit) });
const { start } = await import("../src/server.js");
const { tell } = await import("../src/slips.js");
const server = await start({ port: 0 });

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check) {
  const end = Date.now() + 30000;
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
  fs.rmSync(top, { recursive: true, force: true });
});

const edit = (full, now) => ({ full, show: path.basename(full), was: null, now, id: "c", tool: { output: "", note: "" } });

test("a file that takes too long is left alone and the next one works", async () => {
  const folder = path.join(top, "slow");
  fs.mkdirSync(folder);
  const check = async (e) => {
    await tell({ id: "s", folder }, [e], [{ id: "c", output: "" }]);
    return e.tool.note;
  };
  await until(async () => (await check(edit(path.join(folder, "a.js"), "let a = ;\n"))).includes("1 error"));
  const at = Date.now();
  assert.equal(await check(edit(path.join(folder, "b.py"), long)), "");
  assert.ok(Date.now() - at < 5000);
  assert.equal(await check(edit(path.join(folder, "b.py"), "x = (\n")), "");
  await until(async () => (await check(edit(path.join(folder, "c.py"), "x = (\n"))).includes("1 error"));
});

test("the agent and the live view get the error with the edit", async () => {
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-slips-112233" });
  const folder = path.join(top, "Ada");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "a.js"), "export function a() {\n  return 1;\n}\n");
  const ada = await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-test", folder });
  mock.queue.by.Ada = [
    [{ tool: "edit_file", input: { path: "a.js", old: "return 1;", new: "return (1;" } }],
    [{ tool: "edit_file", input: { path: "a.js", old: "return (1;", new: "return b;" } }, { tool: "read_file", input: { path: "a.js" } }],
    [{ tool: "edit_file", input: { path: "a.js", old: "return b;", new: "return 2;" } }],
    [{ tool: "send_message", input: { to: "user", text: "ok" } }],
  ];
  await api("POST", "/api/chat", { to: "Ada", text: "go" });
  const seen = await until(() => {
    const got = mock.seen.filter((s) => s.body?.stream && JSON.stringify(s.body.system).includes("You are Ada,"));
    return got.length === 4 && got.map((s) => JSON.stringify(s.body.messages.at(-1)));
  });
  assert.match(seen[1], /Changed 1 place in a\.js, line 2\.\\na\.js has 1 error now:\\nLine 2: Unexpected token, expected \\",\\"\. It looks like the \( on line 2 is never closed\.\\n2: {3}return \(1;/);
  assert.match(seen[2], /line 2\.\\na\.js has 1 error now:\\nLine 2: b isn't defined or imported in this file\./);
  assert.doesNotMatch(seen[3], /error now/);
  const events = (await api("GET", `/api/agents/${ada.id}`)).events.filter((e) => e.name === "edit_file");
  assert.deepEqual(events.map((e) => e.note), ["edit · 1 place · 1 error", "edit · 1 place · 1 error", "edit · 1 place"]);
  assert.match(events[0].output, /a\.js has 1 error now/);
});
