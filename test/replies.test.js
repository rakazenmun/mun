import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { address, chat } from "../src/providers/chat.js";

const seen = [];
let script = [];
let models = { data: [] };
const server = http.createServer((req, res) => {
  let data = "";
  req.on("data", (c) => (data += c)).on("end", () => {
    if (/models/.test(req.url)) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(models));
    seen.push({ url: req.url, body: JSON.parse(data) });
    const next = script.shift();
    if (next === "cut") return req.socket.destroy();
    if (next.status) return res.writeHead(next.status, { "content-type": "application/json", ...next.headers }).end(JSON.stringify(next.body ?? {}));
    if (!Array.isArray(next)) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(next));
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const x of next) res.write(`data: ${JSON.stringify(x)}\n\n`);
    res.end("data: [DONE]\n\n");
  });
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const host = `http://127.0.0.1:${server.address().port}`;
test.after(() => (server.closeAllConnections(), server.close()));

const tools = [{ name: "read_file", description: "Read", params: { type: "object", properties: { path: { type: "string" } } } }];
const bit = (delta, finish_reason = null, more) => ({ choices: [{ delta, finish_reason }], ...more });
const call = (index, id, name, args) => ({ tool_calls: [{ index, id, function: { name, arguments: args } }] });
let n = 0;
async function go(replies, { kind = "custom", history = [{ role: "user", content: "hi" }], model = `m${++n}`, ...more } = {}) {
  script = replies;
  const from = seen.length;
  const said = { text: "", thinking: "", break: "" };
  const out = await chat(kind, "k", host).step({ model, system: "s", history, tools, on: (k, t = "|") => (said[k] += t), ...more });
  return { ...out, said, history, sent: seen.slice(from).map((s) => s.body) };
}

test("a key goes over plain http only inside your own network", () => {
  for (const x of ["127.0.0.1:1", "10.1.2.3", "192.168.0.2", "172.16.0.1", "172.31.9.9", "100.64.0.1", "100.127.0.1", "[::1]:80", "[fd00::1]", "[fe80::1]", "box.local", "pc.lan", "mac", "a.ts.net"]) assert.equal(address(`http://${x}`, "k"), new URL(`http://${x}`).origin + "/v1", x);
  for (const x of ["172.15.0.1", "172.32.0.1", "100.63.0.1", "100.128.0.1", "11.0.0.1", "8.8.8.8", "[2001:db8::1]", "a.com", "local.a.com", "10.evil.com"]) assert.throws(() => address(`http://${x}`, "k"), /isn't private/, x);
  assert.equal(address("http://a.com"), "http://a.com/v1");
  for (const x of ["https://me@a.com", "https://:pw@a.com", "https://a.com/v1?key=1"]) assert.throws(() => address(x), /Leave keys out/);
});

test("two tool calls stay two, and one sent in pieces stays one", async () => {
  const names = (r) => r.calls.map((c) => [c.id, c.input.path]);
  const same = await go([[bit(call(0, "a", "read_file", '{"path":"1"}')), bit(call(0, "b", "read_file", '{"path":"2"}')), bit({}, "tool_calls")]]);
  assert.deepEqual(names(same), [["a", "1"], ["b", "2"]]);
  const echo = await go([[bit(call(0, "a", "read_file", '{"pa')), bit(call(0, "a", undefined, 'th":"1"}')), bit({}, "tool_calls")]]);
  assert.deepEqual(names(echo), [["a", "1"]]);
  const none = await go([[bit(call(undefined, "a", "read_file", '{"path"')), bit(call(undefined, undefined, undefined, ':"1"}')), bit(call(null, "b", "read_file", { path: "2" })), bit({}, "tool_calls")]]);
  assert.deepEqual(names(none), [["a", "1"], ["b", "2"]]);
  const twice = await go([[bit(call(0, "a", "read_file", JSON.stringify('{"path":"1"}'))), bit({}, "tool_calls")]]);
  assert.deepEqual(names(twice), [["a", "1"]]);
  const torn = await go([[bit(call(0, "a", "read_file", '{"path":"1')), bit({}, "length")]]);
  assert.equal(torn.calls[0].input, null);
  assert.equal(torn.full, false);
});

test("thinking never ends up in the answer", async () => {
  const cut = await go([[..."<think>a < b</think>\n\nYes, a < b".match(/[\s\S]{1,3}/g).map((s) => bit({ content: s })), bit({}, "stop")]]);
  assert.deepEqual([cut.said.thinking, cut.said.text], ["a < b", "Yes, a < b"]);
  assert.equal(cut.history.at(-1).content, "Yes, a < b");
  const open = await go([[bit({ content: "<think>hm </thi" }), bit({}, "stop")]]);
  assert.deepEqual([open.said.thinking, open.said.text], ["hm </thi", ""]);
  const parts = await go([[bit({ content: [{ type: "thinking", thinking: [{ type: "text", text: "hm" }] }, { type: "text", text: "Yes" }, { type: "reference" }] }), bit({}, "stop")]]);
  assert.deepEqual([parts.said.thinking, parts.said.text], ["hm", "Yes"]);
});

test("a reply that used its whole length on thinking is told apart from one that got cut", async () => {
  const think = await go([[bit({ reasoning_content: "hm" }), bit({}, "length"), { choices: [{}], usage: { prompt_tokens: 5, completion_tokens: 7 } }]]);
  assert.deepEqual([think.full, think.stop], [true, "length"]);
  assert.deepEqual(think.usage, { input: 5, cached: 0, written: 0, output: 7 });
  const text = await go([[bit({ content: "Half" }), bit({}, "length")]]);
  assert.deepEqual([text.full, text.stop], [false, "length"]);
});

test("thinking a service bills apart still counts toward the cost", async () => {
  const use = { prompt_tokens: 100, completion_tokens: 10, completion_tokens_details: { reasoning_tokens: 40 } };
  const xai = await go([[bit({ content: "Hi" }, "stop"), { choices: [], usage: { ...use, total_tokens: 150 } }]]);
  assert.equal(xai.usage.output, 50);
  const other = await go([[bit({ content: "Hi" }, "stop"), { choices: [], usage: { ...use, total_tokens: 110 } }]]);
  assert.equal(other.usage.output, 10);
});

test("a dropped connection is tried again, and a bad key isn't", async () => {
  const back = await go(["cut", [bit({ content: "Here" }, "stop")]]);
  assert.equal(back.said.text, "Here");
  await assert.rejects(go(["cut"], { kind: "lmstudio" }));
  script = [];
  const from = seen.length;
  await assert.rejects(go([{ status: 401, body: { detail: "No such key" } }]), /^Error: No such key$/);
  assert.equal(seen.length, from + 1);
});

test("an error after half an answer doesn't start the answer over", async () => {
  const from = seen.length;
  await assert.rejects(go([[bit({ content: "Half an answer" }), { error: { message: "reasoning is unsupported" } }]]), /reasoning is unsupported/);
  assert.equal(seen.length, from + 1);
});

test("an address that moved on the same server still works", async () => {
  const moved = await go([{ status: 308, headers: { location: "/v2/chat" } }, [bit({ content: "Here" }, "stop")]]);
  assert.equal(moved.said.text, "Here");
  assert.equal(seen.at(-1).url, "/v2/chat");
});

test("mun leaves out what a service turns down and keeps the rest", async () => {
  const no = (message) => ({ status: 400, body: { error: { message } } });
  const ok = [bit({ content: "Fine" }, "stop")];
  const pic = [{ role: "user", content: [{ type: "text", text: "Look at this" }, { type: "image_url", image_url: { url: "data:image/png;base64,AA" } }] }];
  const blind = await go([no("this model has no vision"), ok], { model: "no-eyes", history: pic });
  assert.match(blind.sent[1].messages[1].content, /^Look at this\n\[mun\] The user sent a picture here\. You can't see pictures/);
  assert.ok(blind.sent[1].tools);
  const past = [{ role: "user", content: "a" }, { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: "{}" } }] }, { role: "tool", tool_call_id: "c1", content: "x" }];
  const fill = await go([no("reasoning_content is missing and must be passed back"), ok], { history: structuredClone(past) });
  assert.equal(fill.sent[1].messages[2].reasoning_content, "Next step.");
  assert.ok(fill.sent[1].reasoning_effort);
  const turns = await go([no("roles must alternate"), ok], { history: [{ role: "user", content: "a" }, { role: "user", content: "b" }] });
  assert.deepEqual(turns.sent[1].messages.slice(1), [{ role: "user", content: "a\nb" }]);
  const nine = await go([no("Tool call id must be a-z, A-Z, 0-9 with a length of 9"), ok], { history: structuredClone(past) });
  const [a, b] = [nine.sent[1].messages[2].tool_calls[0].id, nine.sent[1].messages[3].tool_call_id];
  assert.equal(a.length, 9);
  assert.equal(a, b);
});

test("a list that names its context some other way still counts", async () => {
  models = [{ name: "a", max_model_len: 4096 }, { id: "b", context_window: 8192 }, { id: "c" }];
  const p = chat("custom", "list", host);
  assert.deepEqual(await p.models(), ["a", "b", "c"]);
  assert.deepEqual([await p.room("a"), await p.room("b"), await p.room("c"), await p.room("d")], [4096, 8192, 0, 0]);
});

test("a server's model that goes round in circles is stopped", async () => {
  const round = Array.from({ length: 80 }, () => bit({ reasoning_content: "Wait, let me check that again. " }));
  const r = await go([[...round, bit({ content: "Done." }, "stop")], [bit({ content: "Done." }, "stop")]]);
  assert.deepEqual(r.sent.map((b) => b.reasoning_effort), ["medium", "none"]);
  assert.equal(r.history.at(-1).content, "Done.");
  const said = await go([[...Array.from({ length: 900 }, () => bit({ content: "How can I help? " })), bit({}, "stop")]]);
  assert.deepEqual([said.loop, said.history.at(-1).content.trim()], [true, "How can I help?"]);
  await assert.rejects(go([round, round]), { code: "endless" });
  const args = (x, n) => Array.from({ length: n }, () => bit(call(0, undefined, undefined, x)));
  const torn = await go([[bit(call(0, "a", "read_file", '{"path":"')), ...args("os, sys, ", 900)]]);
  assert.deepEqual([torn.calls, torn.stuck, torn.history.length], [[], true, 1]);
  const grid = await go([[bit(call(0, "a", "read_file", '{"path":"')), ...args("<td></td>", 400), ...args('"}', 1), bit({}, "tool_calls")]]);
  assert.equal(grid.calls[0].input.path.length, 3600);
});
