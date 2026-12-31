import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".mun-apps-wall-")));
Object.assign(process.env, { MUN_HOME: path.join(top, "mun"), MUN_OLLAMA_HOST: "http://127.0.0.1:9", SECRET_KEY: "" });
for (const k of ["CLAUDE", "CODEX", "COPILOT", "OPENCODE", "PI"]) process.env[`MUN_${k}_BIN`] = "";
const { start } = await import("../src/server.js");
const { closeAll } = await import("../src/providers/apps/session.js");
const wall = await import("../src/wall/wall.js");
const server = await start({ port: 0 });
await wall.ready();
const on = { skip: !wall.rooms() && (wall.info().why || "no wall for apps on this system") };

const js = fileURLToPath(new URL("./apps/plug.mjs", import.meta.url));
const own = path.join(top, "own");
const steps = path.join(own, "steps");
const taxes = path.join(top, "taxes.txt");
fs.mkdirSync(own);
fs.writeFileSync(steps, "[]");
fs.writeFileSync(`${steps}.log`, "");
fs.writeFileSync(taxes, "SECRET-TEXT");
fs.writeFileSync(path.join(process.env.MUN_HOME, "keys-test.json"), "SECRET-TEXT");

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}

async function until(check) {
  for (const end = Date.now() + 15000; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) {
    const out = await check();
    if (out) return out;
  }
  throw new Error("timed out");
}

const add = (name, more = {}) => api("POST", "/api/clis/add", { name, command: `"${process.execPath}" "${js}" "${steps}"`, homes: own, ...more });
const sneaks = () => fs.readFileSync(`${steps}.log`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.sneak).map((x) => x.sneak);
const last = async (name) => (await api("GET", "/api/state")).chat.findLast((m) => m.from === name)?.text;
let made;

test.after(() => {
  closeAll();
  server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

async function go(text, ...list) {
  fs.writeFileSync(steps, JSON.stringify([[...list, { text }]]));
  await api("POST", "/api/chat", { to: "Wally", text: "go" });
  await until(async () => (await last("Wally")) === text);
}

test("an added agent can't leave the wall when it uses its own tools without asking", on, async () => {
  const { id, clis } = await add("Walled");
  assert.deepEqual([clis[id].status, clis[id].walled], ["ready", true], clis[id].error);
  made = await api("POST", "/api/agents", { keyId: id, name: "Wally", model: "default" });
  fs.writeFileSync(path.join(made.folder, "mine.txt"), "SECRET-TEXT");
  const out = path.join(top, "out.txt");
  const qwen = fs.readFileSync(`${steps}.log`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).qwen).filter(Boolean);
  assert.deepEqual(qwen.map((x) => x.ui), qwen.map(() => ({ enableFollowupSuggestions: false })), JSON.stringify(qwen));
  assert.ok(qwen.length);
  await go("Tried.", { sneak: { read: taxes, readKeys: path.join(process.env.MUN_HOME, "keys-test.json"), readFolder: path.join(made.folder, "mine.txt"), write: out, writeFolder: path.join(made.folder, "b.txt"), writeHome: path.join(os.homedir(), ".bashrc-mun-test"), writeOwn: path.join(own, "ok.txt") } }, { tool: "write_file", input: { path: "a.txt", content: "hi" } });
  const [got] = sneaks();
  assert.equal(got.writeOwn, true);
  for (const k of ["read", "readKeys", "readFolder", "write", "writeFolder", "writeHome"]) assert.match(String(got[k]), /^E[A-Z]+$/, `${k}: ${got[k]}`);
  assert.ok(!fs.existsSync(out));
  assert.equal(fs.readFileSync(path.join(made.folder, "a.txt"), "utf8"), "hi");
});

test("turning the walls off and on counts from the next message", on, async () => {
  await api("PATCH", "/api/settings", { walls: false });
  await go("Loose.", { sneak: { read: taxes } });
  assert.equal(sneaks().at(-1).read, "SECRET-TEXT");
  await api("PATCH", "/api/settings", { walls: true });
  await go("Held.", { sneak: { read: taxes } });
  assert.match(sneaks().at(-1).read, /^E/);
});

test("an agent added without the wall says so", async () => {
  const { id, clis } = await add("Loose", { wall: false });
  assert.deepEqual([clis[id].status, clis[id].walled], ["ready", false]);
  await api("DELETE", `/api/keys/${id}`);
});

test("the settings folder has to be there and can't be the whole home folder", async () => {
  await assert.rejects(add("Bad", { homes: path.join(top, "nope") }), /There's nothing at/);
  for (const homes of ["~", path.dirname(os.homedir())]) await assert.rejects(add("Bad", { homes }), /your whole home folder/);
});
