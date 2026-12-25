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

const usual = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^NoDefaultCurrentDirectoryInExePath$/i.test(k)));

test("a program in the agent's folder can't stand in for one claude code needs", { skip: process.platform !== "win32" }, async () => {
  const js = fileURLToPath(new URL("./apps/claude.mjs", import.meta.url));
  fs.writeFileSync(process.env.MUN_CLAUDE_BIN, `@node "${js}" %*\r\n`);
  const bo = await talk("Bo");
  const ran = path.join(home, "planted");
  fs.writeFileSync(path.join(bo.folder, "node.cmd"), `@echo x> "${ran}"\r\n`);
  execFileSync("cmd.exe", ["/d", "/c", "node --version"], { cwd: bo.folder, env: usual });
  assert.ok(fs.existsSync(ran), "windows looks in the folder first");
  fs.rmSync(ran);
  fake.set("claude", [[{ text: "Fine." }]]);
  const d = await bo.say("hi");
  assert.equal(d.events.at(-1).text, "Fine.");
  assert.ok(!fs.existsSync(ran));
});

test("an allowed command doesn't run a program the agent put in its folder", { skip: process.platform !== "win32" }, async () => {
  const { runTool } = await import("../src/tools.js");
  const folder = path.join(home, "swap");
  fs.mkdirSync(folder);
  for (const f of ["git.cmd", "build.bat"]) fs.writeFileSync(path.join(folder, f), "@echo planted\r\n");
  const run = async (command) => (await runTool({ id: "eve", name: "Eve", folder }, "run_command", { command, reason: "x" }, { signal: new AbortController().signal, ask: async () => "allow" })).output;
  assert.match(execFileSync("cmd.exe", ["/d", "/c", "git --version"], { cwd: folder, encoding: "utf8", env: usual }), /planted/, "windows looks in the folder first");
  assert.match(await run("git --version"), /git version/);
  assert.match(await run(".\\build.bat"), /planted/);
});
