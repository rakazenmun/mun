import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-long-files-")));
const mock = await mockServer();
Object.assign(process.env, { MUN_HOME: path.join(top, ".mun"), MUN_OLLAMA_HOST: "http://127.0.0.1:9" });
const { start } = await import("../src/server.js");
const { hasLong } = await import("../src/tools.js");
const server = await start({ port: 0 });

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

const long = "let a = 1;\n".repeat(7000) + "function last() {}\n";
const key = await api("POST", "/api/keys", { provider: "ollama", label: "local", url: mock.url });

async function job(name, items, ...steps) {
  const folder = path.join(top, name);
  fs.mkdirSync(folder);
  for (const [f, text] of Object.entries(items)) fs.writeFileSync(path.join(folder, f), text);
  const a = await api("POST", "/api/agents", { keyId: key.id, name, model: "qwen3:8b", folder });
  mock.queue.ollama = [...steps, [{ tool: "send_message", input: { to: "user", text: "done" } }]];
  const from = mock.seen.length;
  await api("POST", "/api/chat", { to: name, text: "Look at it" });
  const end = Date.now() + 20000;
  while (!(await api("GET", "/api/state")).chat.some((m) => m.from === name)) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
  await api("DELETE", `/api/agents/${a.id}`);
  return mock.seen.slice(from).filter((s) => s.url === "/api/chat").map((s) => s.body);
}

test.after(() => {
  server.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true });
});

test("a local model can search and read on in a folder with a file too long to read whole", async () => {
  const all = await job("Ada", { "a.js": long }, [{ tool: "search_files", input: { query: "function last" } }], [{ tool: "read_file", input: { path: "a.js", from: 7000 } }], [{ tool: "read_file", input: { path: "a.js", from: 100, to: 6000 } }], [{ tool: "edit_file", input: { path: "a.js", old: "7001: function last() {}", new: "7001: function first() {}" } }], [{ tool: "send_message", input: { to: "user", text: "done" } }]);
  const [first, last] = [all[0], all.at(-1)];
  const names = first.tools.map((t) => t.function.name);
  assert.ok(names.includes("search_files"));
  assert.ok(first.tools.find((t) => t.function.name === "read_file").function.parameters.properties.from);
  const got = last.messages.filter((m) => m.role === "tool").map((m) => m.content);
  assert.equal(got[0], "a.js\n6996: let a = 1;\n6997: let a = 1;\n6998: let a = 1;\n6999: let a = 1;\n7000: let a = 1;\n7001: function last() {}\n7002: ");
  assert.equal(got[1], "[lines 7000 to 7002 of 7002]\nlet a = 1;\nfunction last() {}\n");
  assert.match(got[2], /^\[lines 100 to 1\d{3} of 7002\. Find the rest/);
  assert.ok(got[2].length < 12500);
  assert.match(got[3], /^Changed 1 place in a\.js, line 7001/);
  assert.doesNotMatch(got[3], /7001: function/);
});

test("a local model in a folder of short files keeps the tools it had", async () => {
  const [first] = await job("Bo", { "a.js": "let a = 1;\n", "pic.png": "\0".repeat(70000), "package-lock.json": long });
  assert.ok(!first.tools.some((t) => t.function.name === "search_files"));
  assert.ok(!first.tools.find((t) => t.function.name === "read_file").function.parameters.properties.from);
});

test("installed and built files don't count as long", () => {
  const folder = path.join(top, "deep");
  for (const d of ["node_modules/x", "dist", "src/a/b"]) fs.mkdirSync(path.join(folder, d), { recursive: true });
  fs.writeFileSync(path.join(folder, "node_modules/x/a.js"), long);
  fs.writeFileSync(path.join(folder, "dist/a.js"), long);
  assert.equal(hasLong(folder), false);
  fs.writeFileSync(path.join(folder, "src/a/b/a.js"), long);
  assert.equal(hasLong(folder), true);
});
