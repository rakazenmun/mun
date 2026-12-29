import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-drafts-")));
process.env.MUN_HOME = home;
const store = await import("../src/store.js");
const drafts = await import("../src/drafts.js");
const { start } = await import("../src/server.js");
const file = path.join(home, "drafts.json");
const server = await start({ port: 0, quiet: true });
const api = async (method, url, data) => (await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data && JSON.stringify(data) })).json();
const keyId = store.addKey({ provider: "ollama", label: "x", url: "http://127.0.0.1:9" });

test.after(() => {
  server.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("a half typed message is kept with its files, and goes when it's empty again", async () => {
  const up = store.addUpload({ name: "a.txt", type: "text/plain", data: Buffer.from("hi").toString("base64") });
  await api("PUT", "/api/drafts", { at: "agent/a1", text: "half a", files: [{ id: up.id }, { text: "pasted\nlines" }, { id: "gone" }], until: { command: "npm test", tries: 5, spot: "" }, to: "Ada" });
  const kept = (await api("GET", "/api/state")).drafts["agent/a1"];
  assert.deepEqual([kept.text, kept.to, kept.until], ["half a", "Ada", { command: "npm test", tries: "5", spot: "" }]);
  assert.deepEqual(kept.files, [{ kind: "file", id: up.id, name: "a.txt", type: "text/plain", size: 2, image: false }, { kind: "paste", text: "pasted\nlines" }]);
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8"))["agent/a1"].text, "half a");
  await api("PUT", "/api/drafts", { at: "agent/a1" });
  assert.deepEqual((await api("GET", "/api/state")).drafts, {});
  assert.ok(!fs.existsSync(file));
});

test("a draft leaves nothing behind once it's sent, or its agent or project is gone", async () => {
  const a = await api("POST", "/api/agents", { name: "Ada", keyId, model: "m" });
  const p = await api("POST", "/api/projects", { name: "Side" });
  for (const at of [`agent/${a.id}`, `${p.id} chat`, "main chat"]) await api("PUT", "/api/drafts", { at, text: `my-secret-word for ${at}` });
  await api("POST", "/api/chat", { to: "Ada", text: "my-secret-word for main chat", project: "main" });
  assert.deepEqual(Object.keys(drafts.all()), [`agent/${a.id}`, `${p.id} chat`]);
  await api("DELETE", `/api/projects/${p.id}`);
  assert.deepEqual(Object.keys(drafts.all()), [`agent/${a.id}`]);
  await api("DELETE", `/api/agents/${a.id}`);
  assert.deepEqual(drafts.all(), {});
  assert.ok(!fs.existsSync(file));
  assert.ok(!fs.existsSync(path.join(home, "good", "drafts.json")));
  assert.ok(!fs.readFileSync(path.join(home, "log.txt"), "utf8").includes("my-secret-word"));
});

test("only the newest hundred are kept", () => {
  for (let i = 0; i < 105; i++) drafts.keep({ at: `agent/n${i}`, text: `${i}` });
  assert.deepEqual([Object.keys(drafts.all()).length, drafts.all()["agent/n4"], drafts.all()["agent/n104"].text], [100, undefined, "104"]);
});
