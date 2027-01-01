import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-cut-call-"));
const half = '{"path":"a.txt","content":"line 1\\nline 2 is mu';
const calls = { a: 0, o: 0, c: 0 };
const told = {};
const sse = (res, list) => res.writeHead(200, { "content-type": "text/event-stream" }).end(list.map((e) => `${e.type ? `event: ${e.type}\n` : ""}data: ${JSON.stringify(e)}\n\n`).join(""));
const answers = {
  a: (cut) => [
    { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 9, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: cut ? { type: "tool_use", id: "t1", name: "write_file", input: {} } : { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: cut ? { type: "input_json_delta", partial_json: half } : { type: "text_delta", text: "ok" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: cut ? "max_tokens" : "end_turn", stop_sequence: null }, usage: { output_tokens: 9 } },
    { type: "message_stop" },
  ],
  o: (cut) => [{ type: cut ? "response.incomplete" : "response.completed", response: { status: cut ? "incomplete" : "completed", incomplete_details: cut ? { reason: "max_output_tokens" } : null, output: [cut ? { type: "function_call", id: "f", call_id: "c1", name: "write_file", arguments: half } : { type: "message", role: "assistant", content: [{ type: "output_text", text: "ok", annotations: [] }] }], usage: { input_tokens: 9, output_tokens: 9 } } }],
  c: (cut) => [{ choices: [{ delta: cut ? { tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "write_file", arguments: half } }] } : { content: "ok" } }] }, { choices: [{ delta: {}, finish_reason: cut ? "length" : "stop" }], usage: { prompt_tokens: 9, completion_tokens: 9 } }],
};
const web = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => (raw += d));
  req.on("end", () => {
    const who = req.url.split("/")[1];
    if (req.method === "GET") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "m-1" }] }));
    if (++calls[who] === 2) told[who] = raw;
    sse(res, answers[who](calls[who] === 1));
  });
});
await new Promise((ok) => web.listen(0, "127.0.0.1", ok));
const url = `http://127.0.0.1:${web.address().port}`;
Object.assign(process.env, { MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: `${url}/a`, MUN_OPENAI_URL: `${url}/o` });
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const api = (method, at, data) => fetch(`http://localhost:${server.address().port}${at}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data && JSON.stringify(data) }).then((r) => r.json());

test.after(() => {
  server.close();
  web.closeAllConnections();
  web.close();
});

for (const [who, provider, model] of [["a", "anthropic", "claude-sonnet-5-5"], ["o", "openai", "gpt-6-sol"], ["c", "custom", "m-1"]]) {
  test(`a file cut at ${provider}'s length limit isn't written, and the agent hears why`, async () => {
    const key = await api("POST", "/api/keys", provider === "custom" ? { provider, url: `${url}/c` } : { provider, secret: `made-up-key-${provider}` });
    const a = await api("POST", "/api/agents", { keyId: key.id, name: who, model });
    await api("POST", "/api/chat", { to: who, text: "go" });
    for (let i = 0; i < 400 && !told[who]; i++) await new Promise((r) => setTimeout(r, 25));
    assert.match(told[who] || "", /Your answer hit its length limit in the middle of this call, so it didn't run\. Do it in smaller parts/);
    const { agent } = await api("GET", `/api/agents/${a.id}`);
    assert.ok(!fs.existsSync(path.join(agent.folder, "a.txt")));
  });
}
