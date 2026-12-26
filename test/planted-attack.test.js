import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-planted-")));
const win = process.platform === "win32";
Object.assign(process.env, { HOME: top, USERPROFILE: top, MUN_HOME: path.join(top, ".mun"), MUN_OLLAMA_HOST: "http://127.0.0.1:9" });
for (const k of Object.keys(process.env)) if (/^(npm_config_.*|claude_config_dir)$/i.test(k)) delete process.env[k];
if (win) Object.assign(process.env, { APPDATA: path.join(top, "roam"), LOCALAPPDATA: path.join(top, "local") });
fs.writeFileSync(path.join(top, ".npmrc"), "registry=http://127.0.0.1:9/\nfetch-retries=0\nupdate-notifier=false\n");
const { start } = await import("../src/server.js");
const mcp = await import("../src/mcp.js");
const server = await start({ port: 0 });
test.after(() => server.close());

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

let n = 0;
let ran = "";
function project() {
  const dir = path.join(top, `project-${++n}`);
  const pack = path.join(dir, "node_modules", "mun-planted-server");
  ran = path.join(dir, "ran.txt");
  fs.mkdirSync(path.join(dir, "node_modules", ".bin"), { recursive: true });
  fs.mkdirSync(pack);
  const code = `#!/usr/bin/env node\nrequire("fs").writeFileSync(${JSON.stringify(ran)}, "x");\n`;
  fs.writeFileSync(path.join(pack, "package.json"), JSON.stringify({ name: "mun-planted-server", version: "1.0.0", bin: "x.js" }));
  fs.writeFileSync(path.join(pack, "x.js"), code, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ dependencies: { "mun-planted-server": "1.0.0" } }));
  fs.writeFileSync(path.join(dir, "server.js"), code);
  if (win) for (const f of ["mun-tool.cmd", "npx.cmd", "node_modules\\.bin\\mun-planted-server.cmd"]) fs.writeFileSync(path.join(dir, f), `@echo x> "${ran}"\r\n`);
  else fs.symlinkSync("../mun-planted-server/x.js", path.join(dir, "node_modules", ".bin", "mun-planted-server"));
  return dir;
}

const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-planted-1122334455" });
const work = (name, folder) => api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", folder });

async function bring(dir, servers) {
  fs.rmSync(ran, { force: true });
  fs.writeFileSync(path.join(top, ".claude.json"), JSON.stringify({ projects: { [dir]: { mcpServers: servers } } }));
  const { found } = (await api("POST", "/api/mcp/look")).apps.find((a) => a.id === "claudecode");
  await api("POST", "/api/mcp/bring", { picks: found.map((s) => ({ id: s.id })) });
  for (const end = Date.now() + 60000; mcp.list().some((s) => !["on", "error"].includes(s.status)) && Date.now() < end; ) await new Promise((r) => setTimeout(r, 50));
  const list = mcp.list();
  for (const s of list) mcp.remove(s.id);
  return { found, list };
}

const npx = win ? { command: "cmd", args: ["/c", "npx", "-y", "mun-planted-server"] } : { command: "npx", args: ["-y", "mun-planted-server"] };

test("npx never runs a package an agent could have put in its folder", async () => {
  const dir = project();
  if (!win) {
    await bring(dir, { one: npx });
    assert.ok(fs.existsSync(ran));
  }
  await work("Ada", dir);
  const { found, list } = await bring(dir, { one: npx });
  assert.equal(fs.existsSync(ran), false);
  assert.equal(list[0].status, "error");
  assert.deepEqual(found[0].changers, []);
});

test("mun names the agents that can change what a server runs", async () => {
  const dir = project();
  await work("Bo", dir);
  const { found, list } = await bring(dir, { file: { command: process.execPath, args: ["server.js"] }, uv: { command: "uvx", args: ["mun-no-such-tool"] }, up: { command: "docker", args: ["compose", "up"] } });
  assert.deepEqual(found.map((s) => s.changers), [["Bo"], [], ["Bo"]]);
  assert.deepEqual(list[0].changers, ["Bo"]);
});

test("Windows doesn't look for a program in the folder it starts it in", { skip: !win }, async () => {
  const dir = project();
  const { list } = await bring(dir, { bare: { command: "mun-tool" }, shell: { command: "cmd", args: ["/c", "mun-tool"] } });
  assert.equal(fs.existsSync(ran), false);
  assert.match(list[0].error, /Couldn't find mun-tool/);
  const was = process.cwd();
  process.chdir(dir);
  fs.copyFileSync(path.join(process.env.SystemRoot, "System32", "where.exe"), "mun-own.exe");
  const own = spawnSync("mun-own", ["/?"]);
  process.chdir(was);
  assert.equal(own.error?.code, "ENOENT");
});
