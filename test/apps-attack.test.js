import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fakeApps } from "./apps/setup.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-apps-attack-"));
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const fake = fakeApps();
const { start } = await import("../src/server.js");
const { closeAll } = await import("../src/providers/apps/session.js");
const { shut } = await import("../src/providers/apps/codex.js");
const server = await start({ port: 0 });

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function talk(name) {
  const a = await api("POST", "/api/agents", { keyId: "claudecode", name, model: "default" });
  return { ...a, say: async (text) => {
    await api("POST", "/api/chat", { to: name, text });
    for (let i = 0; i < 800; i++) {
      await new Promise((r) => setTimeout(r, 25));
      const d = await api("GET", `/api/agents/${a.id}`);
      if (["idle", "error"].includes(d.agent.status) && d.events.length > 1) return d;
    }
    throw new Error("timed out");
  } };
}

test.after(() => {
  closeAll();
  shut();
  server.close();
});

test("claude code with tools of its own is closed before it can use them", async () => {
  const late = path.join(home, "ran");
  fake.set("claude", [], { extra: ["Bash"], late });
  const d = await (await talk("Ada")).say("hi");
  assert.match(d.events.at(-1).text, /has tools mun can't hold/);
  await new Promise((r) => setTimeout(r, 2000));
  assert.ok(!fs.existsSync(late));
});
