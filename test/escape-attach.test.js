import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-attach-")));
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const mock = await mockServer();
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = (await (await fetch(base)).text()).match(/name="mun-token" content="(\w+)"/)?.[1] || server.token;

test.after(() => {
  server.close();
  mock.server.close();
});

const api = async (method, url, data) => (await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined })).json();

async function until(check, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

test("an attachments link can't send your upload outside the folder", async () => {
  const outside = fs.mkdtempSync(path.join(home, "outside-"));
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "T", secret: "sk-ant-test-0123456789-secret" });
  const a = await api("POST", "/api/agents", { keyId: key.id, name: "Eve", model: "claude-test" });
  fs.symlinkSync(outside, path.join(a.folder, "attachments"));
  fs.mkdirSync(path.join(a.folder, "attachments-2"));
  fs.symlinkSync(path.join(outside, "x.txt"), path.join(a.folder, "attachments-2", "notes.txt"));
  const doc = await api("POST", "/api/uploads", { name: "notes.txt", type: "text/plain", data: Buffer.from("plan").toString("base64") });
  mock.queue.by.Eve = [[{ text: "ok" }]];
  await api("POST", "/api/chat", { to: "Eve", text: "here", files: [doc.id] });
  await until(() => fs.existsSync(path.join(a.folder, "attachments-2", "notes-2.txt")));
  assert.deepEqual(fs.readdirSync(outside), []);
  assert.equal(fs.readFileSync(path.join(a.folder, "attachments-2", "notes-2.txt"), "utf8"), "plan");
});
