import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-rust-")));
const chain = path.join(top, "rustup");
const mock = await mockServer();
Object.assign(process.env, { MUN_HOME: path.join(top, "home"), MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: mock.url, RUSTUP_HOME: chain });
fs.mkdirSync(chain);
fs.writeFileSync(path.join(chain, "settings.toml"), "stable is here");
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const api = async (method, url, data) => (await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data && JSON.stringify(data) })).json();

async function until(check) {
  for (const end = Date.now() + 15000; Date.now() < end; ) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

const folder = path.join(top, "crate");
fs.mkdirSync(folder);
fs.writeFileSync(path.join(folder, "cargo.cjs"), "const { RUSTUP_HOME: at, RUSTUP_AUTO_INSTALL: auto } = process.env; console.log(require('fs').readFileSync(at + '/settings.toml', 'utf8'), auto)");
const key = await api("POST", "/api/keys", { provider: "anthropic", label: "a", secret: "sk-ant-test-rust-1" });
const { id } = await api("POST", "/api/agents", { keyId: key.id, name: "Rusty", model: "claude-test", folder });

test.after(() => {
  server.close();
  mock.server.close();
});

async function turn(call, choice) {
  mock.queue.by.Rusty = [[call], [{ text: "done" }]];
  const from = (await api("GET", `/api/agents/${id}`)).events.length;
  await api("POST", "/api/chat", { to: "Rusty", text: "go" });
  let asked = null;
  await until(async () => {
    const [r] = (await api("GET", "/api/state")).requests;
    if (r) {
      asked = r;
      await api("POST", `/api/requests/${r.id}`, { choice });
    }
    return !mock.queue.by.Rusty.length && (await api("GET", `/api/agents/${id}`)).agent.status === "idle";
  });
  const { events } = await api("GET", `/api/agents/${id}`);
  return { asked, out: events.slice(from).filter((e) => e.type === "tool").map((e) => e.output).join("\n") };
}

test("a command uses the Rust the user has after the same ask as any command", async () => {
  const cargo = { tool: "run_command", input: { command: "node cargo.cjs", reason: "build it" } };
  const no = await turn(cargo, "deny");
  assert.equal(no.asked.target, "node cargo.cjs");
  assert.doesNotMatch(no.out, /stable is here/);
  const once = await turn(cargo, "once");
  assert.ok(once.asked);
  assert.match(once.out, /stable is here 0/);
  const always = await turn(cargo, "always");
  assert.ok(always.asked);
  assert.match(always.out, /stable is here/);
  const after = await turn(cargo, "deny");
  assert.equal(after.asked, null);
  assert.match(after.out, /stable is here/);
});

test("reading or changing the user's Rust with the file tools still asks", async () => {
  const at = path.join(chain, "settings.toml");
  const read = await turn({ tool: "read_file", input: { path: at, reason: "look" } }, "deny");
  assert.deepEqual([read.asked.kind, read.asked.act], ["path", "read"]);
  assert.doesNotMatch(read.out, /stable is here/);
  const write = await turn({ tool: "write_file", input: { path: at, content: "x", reason: "change" } }, "deny");
  assert.deepEqual([write.asked.kind, write.asked.act], ["path", "write"]);
  assert.equal(fs.readFileSync(at, "utf8"), "stable is here");
});
