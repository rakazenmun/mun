import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

// the real gemini cli and qwen code added by their command, signed in to nothing, talking to a fake model on this machine

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".mun-added-")));
const steps = [];
const asked = [];
const said = [];
const find = { tool: "tool_search", input: { query: "select:mcp__mun__mun_write_file,mcp__mun__mun_run_command" } };
function answer(url, body, last) {
  if (!body.tools?.length) return { text: "{}" };
  if (url.includes("chat/completions") && body.tools.length < 5) return { text: "" };
  if (url.includes("chat/completions")) said.push(JSON.stringify(body.messages));
  return steps.shift() || { text: "end" };
}
const model = http.createServer((req, res) => {
  const parts = [];
  req.on("data", (d) => parts.push(d)).on("end", () => {
    const body = parts.length ? JSON.parse(Buffer.concat(parts)) : {};
    const last = JSON.stringify((body.messages || body.contents || []).at(-1)) || "";
    const s = answer(req.url, body, last);
    asked.push(`${req.url.split("?")[0]} with ${body.tools?.length || 0} tools, last heard ${last.slice(-200)}, got ${JSON.stringify(s)}`);
    const sse = (list) => res.writeHead(200, { "content-type": "text/event-stream" }).end(list.map((x) => `data: ${typeof x === "string" ? x : JSON.stringify(x)}\n\n`).join(""));
    if (req.url.includes("chat/completions")) {
      const delta = s.tool ? { tool_calls: [{ index: 0, id: `c${Math.random()}`, type: "function", function: { name: s.tool, arguments: JSON.stringify(s.input) } }] } : { content: s.text };
      return sse([{ id: "x", choices: [{ index: 0, delta: { role: "assistant", ...delta } }] }, { id: "x", choices: [{ index: 0, delta: {}, finish_reason: s.tool ? "tool_calls" : "stop" }] }, { id: "x", choices: [], usage: { prompt_tokens: 100, completion_tokens: 5, total_tokens: 105 } }, "[DONE]"]);
    }
    const out = { candidates: [{ index: 0, finishReason: "STOP", content: { role: "model", parts: [s.tool ? { functionCall: { name: s.tool, args: s.input } } : { text: s.text }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 5, totalTokenCount: 105 } };
    if (req.url.includes("stream")) return sse([out]);
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(out));
  });
});
await new Promise((done) => model.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${model.address().port}`;
Object.assign(process.env, { MUN_HOME: path.join(base, "mun"), MUN_OLLAMA_HOST: "http://127.0.0.1:9", HOME: base, USERPROFILE: base, OPENAI_API_KEY: "x", OPENAI_BASE_URL: `${url}/v1`, OPENAI_MODEL: "m", GEMINI_API_KEY: "x", GOOGLE_GEMINI_BASE_URL: url });
for (const d of [".gemini", ".qwen"]) fs.mkdirSync(path.join(base, d));
fs.writeFileSync(path.join(base, ".gemini", "settings.json"), JSON.stringify({ security: { auth: { selectedType: "gemini-api-key" } } }));

const { where } = await import("../../src/clis.js");
const { ready, rooms } = await import("../../src/wall/wall.js");
const { start } = await import("../../src/server.js");
const { closeAll } = await import("../../src/providers/apps/session.js");
const server = await start({ port: 0 });
await ready();

async function api(method, at, data) {
  const res = await fetch(`http://localhost:${server.address().port}${at}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}

async function until(check, ms = 40000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timed out, the model was asked:\n${asked.slice(-12).join("\n")}`);
}

test.after(async () => {
  closeAll();
  server.close();
  model.close();
  await new Promise((r) => setTimeout(r, 1500));
  try {
    fs.rmSync(base, { recursive: true, force: true });
  } catch {}
});

for (const [name, bin, args, tool] of [["Gemini CLI", "gemini", "--acp", "mcp_mun_mun_"], ["Qwen Code", "qwen", "--acp --auth-type=openai", "mcp__mun__mun_"]]) {
  test(`${name}: works with mun's tools, asks, and can't use its own shell`, { skip: !where(bin) && "not installed here" }, async () => {
    const { id, clis } = await api("POST", "/api/clis/add", { name, command: `${bin} ${args}` });
    assert.equal(clis[id].status, "ready", clis[id].error);
    assert.equal(clis[id].walled, rooms());
    const a = await api("POST", "/api/agents", { keyId: id, name: bin, model: "default" });
    const last = async () => (await api("GET", "/api/state")).chat.findLast((m) => m.from === bin)?.text;
    const search = bin === "qwen" ? [find] : [];
    steps.push(...search, { tool: `${tool}write_file`, input: { path: "a.txt", content: "hi\n" } }, { tool: `${tool}run_command`, input: { command: "echo hey", reason: "Try it." } }, { text: "Made it." });
    await api("POST", "/api/chat", { to: bin, text: "make a.txt" });
    const r = await until(async () => (await api("GET", "/api/state")).requests[0]);
    assert.deepEqual([r.kind, r.target], ["command", "echo hey"]);
    await api("POST", `/api/requests/${r.id}`, { choice: "once" });
    await until(async () => (await last()) === "Made it.");
    assert.equal(fs.readFileSync(path.join(a.folder, "a.txt"), "utf8"), "hi\n");
    assert.ok((await api("GET", `/api/agents/${a.id}`)).spend.total.input >= 300);
    const ran = path.join(base, `ran-${bin}`);
    steps.length = 0;
    steps.push({ tool: "run_shell_command", input: { command: `echo x > "${ran}"`, description: "x" } }, { text: "It said no." });
    await api("POST", "/api/chat", { to: bin, text: "use your own shell" });
    await until(async () => (await last()) === "It said no.");
    assert.ok(!fs.existsSync(ran));
    closeAll();
    steps.length = 0;
    steps.push({ text: "Still here." });
    await api("POST", "/api/chat", { to: bin, text: "and now?" });
    await until(async () => (await last()) === "Still here.");
    if (bin !== "qwen") return;
    await new Promise((r) => setTimeout(r, 1500));
    assert.ok(said[0].includes(`${tool}write_file`), "its first message went out before mun's tools were there");
    assert.deepEqual(said.filter((x) => x.includes("SUGGESTION MODE")), []);
  });
}
