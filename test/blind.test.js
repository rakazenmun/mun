import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-blind-"));
const fake = path.join(home, "engine.sh");
fs.writeFileSync(fake, `#!/bin/sh
case "$1 $2" in
  "run -d") echo "$4" > "${home}/made" ;;
  "ps -a") [ -f "${home}/made" ] && echo "$(cat "${home}/made") running" ;;
  "exec "*) case "$*" in *import*) printf QUJD ;; *mun-term*) printf '%s\\n' xterm 'Example Domain' xterm @@mun 'root@box:~# ls' notes.txt 'root@box:~# ' '' @@mun ;; *xdotool*) echo "$*" >> "${home}/typed" ;; esac ;;
esac
exit 0
`, { mode: 0o755 });
Object.assign(process.env, { MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_BOX_ENGINE: process.platform === "win32" ? `sh ${fake}` : fake });
const mock = await mockServer();
const store = await import("../src/store.js");
store.setSettings({ boxes: true });
const { chat } = await import("../src/providers/chat.js");
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 20000) {
  const end = Date.now() + ms;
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
});

mock.queue.tags.push("eyes:4b");
mock.queue.caps["eyes:4b"] = ["completion", "tools", "vision"];
const key = await api("POST", "/api/keys", { label: "local", provider: "ollama", url: mock.url });
const make = (name, model) => api("POST", "/api/agents", { keyId: key.id, name, model, screen: true });
const said = async (from, text) => until(async () => (await api("GET", "/api/state")).chat.some((m) => m.from === from && m.text === text));
const asked = () => mock.seen.filter((s) => s.url === "/api/chat" && s.body.stream).map((s) => s.body);
const events = async (a) => (await api("GET", `/api/agents/${a.id}`)).events;

test("a text model gets its screen in words, in the tool's own answer", async () => {
  const a = await make("Doall", "qwen3:8b");
  mock.queue.ollama.push([{ tool: "computer", input: { action: "screenshot" } }], [{ tool: "computer", input: { action: "type", text: "ls" } }], [{ text: "My screen is open." }]);
  await api("POST", "/api/chat", { to: "Doall", text: "open your screen doall" });
  await said("Doall", "My screen is open.");
  const [first, , last] = asked().slice(-3);
  const tool = first.tools.find((t) => t.function.name === "computer").function;
  assert.deepEqual(tool.parameters.properties.action.enum, ["look", "type", "key", "wait"]);
  assert.doesNotMatch(tool.description, /screenshot/i);
  const [one, two] = last.messages.filter((m) => m.role === "tool").map((m) => m.content);
  assert.match(one, /^Your screen is on\. The user sees it live in mun\./);
  assert.match(one, /Window in front: xterm\nOther windows: Example Domain\nThe terminal shows:\nroot@box:~# ls\nnotes\.txt\nroot@box:~#\n\n\[mun\] The screen is open now and the user sees it\./);
  assert.match(two, /^Done: type "ls"\. You didn't press Return\./);
  assert.equal(last.messages.filter((m) => m.role === "user").length, 1);
  assert.equal(last.messages.at(-1).role, "tool");
  const ran = fs.readFileSync(path.join(home, "typed"), "utf8");
  assert.ok(ran.indexOf("getactivewindow") >= 0 && ran.indexOf("getactivewindow") < ran.indexOf("xdotool type"));
  const notes = (await events(a)).filter((e) => e.type === "note").map((e) => e.text);
  assert.equal(notes.filter((t) => t.startsWith("qwen3:8b can't see pictures. On its screen Doall")).length, 1);
});

test("a model that sees pictures still gets the screenshot", async () => {
  const a = await make("Eyes", "eyes:4b");
  mock.queue.ollama.push([{ tool: "computer", input: { action: "screenshot" } }], [{ text: "I see a terminal." }]);
  await api("POST", "/api/chat", { to: "Eyes", text: "look at your screen" });
  await said("Eyes", "I see a terminal.");
  const last = asked().at(-1);
  assert.deepEqual(last.messages.at(-1).images, ["QUJD"]);
  assert.match(last.messages.at(-1).content, /not the user/);
  assert.match(last.messages.at(-1).content, /The user asked: "look at your screen"\. Go on with that\.$/);
  assert.ok(!(await events(a)).some((e) => e.type === "note" && /can't see pictures/.test(e.text)));
});

test("a picture sent to a text model says who can't see it, to the model and to you", async () => {
  const a = await make("Reader", "qwen3:8b");
  const up = await api("POST", "/api/uploads", { name: "cat.png", type: "image/png", data: "iVBORw0KGgo=" });
  mock.queue.ollama.push([{ text: "I can't see pictures. What's in it?" }]);
  await api("POST", "/api/chat", { to: "Reader", text: "what is this", files: [up.id] });
  await said("Reader", "I can't see pictures. What's in it?");
  const text = asked().at(-1).messages.at(-1).content;
  assert.match(text, /\[attached\] cat\.png \(\d+ B\) a picture\n\[mun\] The user sent a picture here\. You can't see pictures/);
  assert.doesNotMatch(text, /shown to you/);
  assert.ok((await events(a)).some((e) => e.type === "note" && /^qwen3:8b can't see pictures, so Reader doesn't know what's in yours\./.test(e.text)));
});

test("lm studio says which of its models see pictures", async () => {
  const lm = http.createServer((req, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ models: [{ key: "text", capabilities: { vision: false } }, { key: "eyes", capabilities: { vision: true } }, { key: "old" }] })));
  await new Promise((ok) => lm.listen(0, "127.0.0.1", ok));
  const p = chat("lmstudio", "", `http://127.0.0.1:${lm.address().port}/v1`);
  assert.deepEqual([await p.sees("text"), await p.sees("eyes"), await p.sees("old")], [false, true, undefined]);
  lm.closeAllConnections();
  lm.close();
});
