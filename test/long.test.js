import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-long-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(check, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await sleep(10);
  }
  throw new Error("timed out");
}

test.after(() => {
  server.close();
  mock.server.close();
});

const key = await api("POST", "/api/keys", { provider: "anthropic", label: "one", secret: "sk-ant-first-key-1" });
const other = await api("POST", "/api/keys", { provider: "anthropic", label: "two", secret: "sk-ant-second-key-2" });
const make = async (name, more) => agents.get((await api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", full: true, ...more })).id);
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];
const look = [{ tool: "list_files", input: {} }];
const nap = [{ tool: "run_command", input: { command: `${JSON.stringify(process.execPath)} -e "setTimeout(() => {}, 5000)"`, reason: "wait" } }];
const tell = (r, text) => api("POST", "/api/chat", { to: r.data.name, text });
const rest = (r) => until(() => !r.running && !["working", "waiting", "limit"].includes(r.status));
const heard = (r, text) => r.events.some((e) => e.type === "msg" && e.dir === "out" && e.text === text);
const busy = (r) => until(() => r.events.some((e) => e.type === "tool" && e.status === "running"));
const sent = (name) => mock.seen.filter((s) => s.url.startsWith("/v1/messages") && JSON.stringify(s.body.system).includes(`You are ${name},`));

test("a message sent right after Stop gets an answer", async () => {
  const r = await make("Stopper");
  mock.queue.by.Stopper = [nap, say("New job done.")];
  await tell(r, "old job");
  await busy(r);
  agents.stop(r.data.id);
  agents.post({ from: "user", to: "Stopper", text: "new job" });
  await until(() => heard(r, "New job done."));
  await rest(r);
  assert.equal(r.status, "idle");
});

test("Clear while a tool runs leaves an empty chat that still works", async () => {
  const r = await make("Clearer");
  mock.queue.by.Clearer = [nap, say("Fresh.")];
  await tell(r, "old job");
  await busy(r);
  agents.clear(r.data.id);
  await until(() => !r.running);
  assert.deepEqual([r.history, r.events], [[], []]);
  await tell(r, "hi");
  await until(() => heard(r, "Fresh."));
  assert.equal(sent("Clearer").at(-1).body.messages.length, 1);
});

test("deleting a working agent takes its saved chat with it and it doesn't come back", async () => {
  const r = await make("Leaver");
  const ops = [];
  const { bus } = await import("../src/bus.js");
  const on = (p) => ops.push(p);
  bus.on("out", on);
  mock.queue.by.Leaver = [nap];
  await tell(r, "work");
  await busy(r);
  agents.remove(r.data.id);
  await until(() => !r.running);
  await until(() => !fs.existsSync(r.dir));
  bus.off("out", on);
  const at = ops.findIndex((p) => p.op === "removed");
  assert.ok(at > 0);
  assert.ok(!ops.slice(at).some((p) => p.op === "agent" && p.agent.id === r.data.id));
});

test("a new key and model take over at the next step of a running job", async () => {
  const r = await make("Mover");
  mock.queue.by.Mover = [look, () => (agents.edit(r.data.id, { keyId: other.id, model: "claude-new" }), look), look, say("Moved.")];
  await tell(r, "work");
  await until(() => heard(r, "Moved."));
  await rest(r);
  assert.deepEqual(sent("Mover").map((s) => [s.body.model, /second-key/.test(JSON.stringify(s.headers))]), [["claude-test", false], ["claude-test", false], ["claude-new", true], ["claude-new", true]]);
});

test("a job that waits for a limit goes on after a pause and a resume", async () => {
  const r = await make("Waiter", { model: "claude-wait" });
  mock.queue.by.Waiter = [look, { limit: 1 }, say("Back.")];
  await tell(r, "work");
  await until(() => r.status === "limit");
  agents.pause(r.data.id);
  await until(() => !r.until);
  agents.resume(r.data.id);
  await until(() => heard(r, "Back."));
});

test("a job that waits for a limit goes on at once on another key", async () => {
  const r = await make("Hopper", { model: "claude-hop" });
  mock.queue.by.Hopper = [look, { limit: 60 }, say("Other key.")];
  await tell(r, "work");
  await until(() => r.status === "limit");
  agents.edit(r.data.id, { keyId: other.id });
  await until(() => heard(r, "Other key."));
  assert.equal(r.until, 0);
});

test("a message near the step limit gets its own steps", async () => {
  const r = await make("Counter");
  mock.queue.by.Counter = [...Array(38).fill(look), () => (agents.post({ from: "user", to: "Counter", text: "and this" }), look), look, look, say("Both done.")];
  await tell(r, "work");
  await until(() => heard(r, "Both done."));
});

const code = (n) => Array.from({ length: n }, (_, i) => `const row${i} = ${i};`).join("\n");
const weight = (s) => JSON.stringify(s.body.messages).length;

test("one long job doesn't send every file it read or wrote again and again", async () => {
  const r = await make("Reader");
  for (let i = 0; i < 20; i++) fs.writeFileSync(path.join(r.data.folder, `f${i}.js`), code(1000));
  mock.queue.by.Reader = [...Array(20).keys()].map((i) => [{ tool: "read_file", input: { path: `f${i}.js` } }]);
  mock.queue.by.Reader.push(...Array(10).fill([{ tool: "write_file", input: { path: "out.js", content: code(1000) } }]), say("All read."), say("Any time."));
  await tell(r, "read them all, then write out.js");
  await until(() => heard(r, "All read."));
  await rest(r);
  const calls = sent("Reader").map(weight);
  assert.ok(Math.max(...calls) < 190000, `${calls}`);
  const at20 = JSON.stringify(sent("Reader")[20].body.messages.at(-1));
  assert.ok(at20.includes("row999"), "the newest result is whole");
  await tell(r, "thanks");
  await until(() => heard(r, "Any time."));
  assert.ok(weight(sent("Reader").at(-1)) < 60000, `${weight(sent("Reader").at(-1))}`);
});

test("old file text is taken out of tool calls for every company", async () => {
  const text = "x".repeat(5000);
  const h = [
    { role: "assistant", content: [{ type: "tool_use", id: "a", name: "write_file", input: { path: "a.js", content: text } }] },
    { type: "function_call", call_id: "a", name: "edit_file", arguments: JSON.stringify({ path: "b.js", old: "one", new: text }) },
    { role: "model", parts: [{ functionCall: { id: "a", name: "write_file", args: { path: "c.js", content: text } }, thoughtSignature: "real" }] },
    { role: "assistant", content: "", tool_calls: [{ function: { name: "write_file", arguments: { path: "d.js", content: text } } }] },
    { role: "assistant", content: [{ type: "tool_use", id: "b", name: "send_message", input: { to: "user", text } }] },
  ];
  agents.shorten(h, h.length);
  const out = h.map((m) => JSON.stringify(m));
  for (const [i, f] of ["a.js", "b.js", "c.js", "d.js"].entries()) assert.ok(out[i].includes(f) && out[i].length < 400 && /mun took these 5000 characters/.test(out[i]), out[i]);
  assert.equal(JSON.parse(h[1].arguments).old, "one");
  assert.equal(h[2].parts[0].thoughtSignature, "skip_thought_signature_validator");
  assert.ok(out[4].includes(text));
});

test("results that are already cut don't count, so a long job keeps its newest ones", () => {
  const row = (text) => [{ role: "assistant", content: [{ type: "tool_use", id: "a", name: "read_file", input: { path: "a" } }] }, { role: "user", content: Array(5).fill(0).map(() => ({ type: "tool_result", tool_use_id: "a", content: text })) }];
  const h = [...Array(40).fill(0).flatMap(() => row("x".repeat(3000))), ...row("new ".repeat(2500)), ...row("last ".repeat(1000))];
  const before = JSON.stringify(h);
  assert.equal(agents.tidy(h), false);
  assert.equal(JSON.stringify(h), before);
});

test("many big files in one step stay under the model's limit", async () => {
  const r = await make("Gulper");
  for (let i = 0; i < 14; i++) fs.writeFileSync(path.join(r.data.folder, `g${i}.txt`), "words ".repeat(12000));
  mock.queue.by.Gulper = [[...Array(14).keys()].map((i) => ({ tool: "read_file", input: { path: `g${i}.txt` } })), say("Read 14.")];
  await tell(r, "read all");
  await until(() => heard(r, "Read 14."));
  assert.ok(weight(sent("Gulper").at(-1)) < 340000);
});

const chat = (n, size) => Array.from({ length: n }, (_, i) => [{ role: "user", content: [{ type: "text", text: `ask ${i} ` + "u".repeat(size) }] }, { role: "assistant", content: [{ type: "text", text: `answer ${i} ` + "a".repeat(size) }] }]).flat();
const sums = () => mock.seen.filter((s) => s.url.startsWith("/v1/messages") && !s.body.stream && /summarizing the start/.test(JSON.stringify(s.body.system)));

test("a summary that fails isn't asked for again on every step", async () => {
  const r = await make("Failer");
  r.history = chat(60, 2500);
  mock.queue.check = () => "";
  mock.queue.by.Failer = [...Array(8).fill(look), say("Still here.")];
  const before = sums().length;
  await tell(r, "work");
  await until(() => heard(r, "Still here."));
  assert.equal(sums().length - before, 1);
});

test("a second summary still has the first one", async () => {
  const r = await make("Keeper");
  r.history = [{ role: "user", content: [{ type: "text", text: "[summary] Older messages were cut. The user's cat is called Miso." }] }, ...chat(200, 1000).slice(1)];
  mock.queue.check = () => "Summary two.";
  mock.queue.by.Keeper = [say("Kept.")];
  await tell(r, "go on");
  await until(() => heard(r, "Kept."));
  assert.match(JSON.stringify(sums().at(-1).body.messages), /Miso/);
  assert.match(JSON.stringify(sums().at(-1).body.messages), /ask 150/);
  assert.match(JSON.stringify(sent("Keeper").at(-1).body.messages[0]), /Summary two/);
});

test("a very long chat of short messages is checked fast", async () => {
  const r = await make("Talker");
  r.history = chat(3000, 20);
  const start = performance.now();
  await agents.compact(r, { ask: async () => ({ text: "Short.", usage: {} }), addUser: (h, text) => h.push({ role: "user", content: [{ type: "text", text }] }) }, key);
  assert.ok(performance.now() - start < 700, `${performance.now() - start}`);
  assert.ok(r.history.length < 3000);
});

test("old big pictures and PDFs leave the chat before it's too big to send", () => {
  const pic = (n) => ({ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "A".repeat(n) } }, { type: "text", text: "look" }] });
  const h = [pic(8e6), pic(8e6), pic(8e6)];
  agents.lighten(h);
  assert.deepEqual(h.map((m) => m.content[0].type), ["text", "image", "image"]);
  const oa = [1, 2, 3].map(() => ({ role: "user", content: [{ type: "input_text", text: "look" }, { type: "input_image", image_url: "data:image/png;base64," + "A".repeat(8e6) }] }));
  agents.lighten(oa);
  assert.deepEqual(oa.map((m) => m.content[1].type), ["input_text", "input_image", "input_image"]);
  const one = [pic(26e6)];
  agents.lighten(one);
  assert.equal(one[0].content[0].type, "image");
});

test("an agent's page stays small after hundreds of big outputs", async () => {
  const r = await make("Printer");
  fs.writeFileSync(path.join(r.data.folder, "big.txt"), "words ".repeat(9000));
  const read = Array(4).fill({ tool: "read_file", input: { path: "big.txt" } });
  mock.queue.by.Printer = [...Array(30).fill(read), say("Printed.")];
  await tell(r, "read it a lot");
  await until(() => heard(r, "Printed."));
  const page = JSON.stringify(await api("GET", `/api/agents/${r.data.id}`));
  assert.ok(page.length < 3e6, `${page.length}`);
  const files = await api("GET", `/api/agents/${r.data.id}/files`);
  assert.deepEqual(files, { files: ["big.txt"], rules: [] });
});

test("saved logs get cut to their newest lines once they're big", async () => {
  const { thin } = await import("../src/store.js");
  const file = path.join(home, "thin.jsonl");
  const line = (i) => JSON.stringify({ n: i, output: "o".repeat(4000) });
  fs.writeFileSync(file, Array.from({ length: 4000 }, (_, i) => line(i)).join("\n") + "\n");
  thin(file, 100);
  assert.equal(fs.readFileSync(file, "utf8").split("\n").length, 4001);
  fs.appendFileSync(file, Array.from({ length: 2000 }, (_, i) => line(4000 + i)).join("\n") + "\n");
  thin(file, 100);
  const left = fs.readFileSync(file, "utf8").trim().split("\n");
  assert.deepEqual([left.length, JSON.parse(left[0]).n, JSON.parse(left.at(-1)).n], [100, 5900, 5999]);
});

test("Retry on an old error leaves a finished chat alone", async () => {
  const r = await make("Finisher");
  mock.queue.by.Finisher = [{ fail: "messages.0: bad thing" }, say("Fixed."), say("Again?")];
  await tell(r, "work");
  await until(() => r.status === "error");
  agents.retry(r.data.id);
  await until(() => heard(r, "Fixed."));
  await rest(r);
  r.history.push({ role: "assistant", content: [{ type: "text", text: "Bye." }] });
  const before = sent("Finisher").length;
  agents.retry(r.data.id);
  await sleep(100);
  assert.equal(sent("Finisher").length, before);
});

const free = await api("POST", "/api/keys", { provider: "ollama", label: "free", url: mock.url });
const local = () => mock.seen.filter((s) => s.url === "/api/chat").map((s) => s.body);

test("a long chat on a free model is summarized before Ollama drops the start of it", async () => {
  const r = await make("Freddy", { keyId: free.id, model: "qwen3:8b" });
  r.history = Array.from({ length: 60 }, (_, i) => [{ role: "user", content: `ask ${i} ` + "u".repeat(700) }, { role: "assistant", content: `answer ${i} ` + "a".repeat(700) }]).flat();
  mock.queue.ollama.push([{ text: "The user asked for a red door." }], say("Painted."));
  await tell(r, "go on");
  await until(() => heard(r, "Painted."));
  const [sum, next] = local().slice(-2);
  assert.match(sum.messages[0].content, /summarizing the start/);
  assert.match(sum.messages[1].content, /ask 0 /);
  assert.match(sum.messages[1].content, /end of the chat\. Now write the summary\.$/);
  assert.deepEqual([sum.think, sum.options.num_predict, sum.tools], [false, 1500, []]);
  assert.match(next.messages[1].content, /red door/);
  assert.match(next.messages.at(-1).content, /go on/);
  assert.ok(JSON.stringify(next.messages).length / 3 < next.options.num_ctx);
});

test("a free model working alone isn't told about the task board", async () => {
  const project = (await api("POST", "/api/projects", { name: "solo" })).id;
  const r = await make("Solo", { keyId: free.id, model: "qwen3:8b", project });
  assert.doesNotMatch(agents.systemPrompt(r), /task board|Give each assignment/);
  await make("Duo", { keyId: free.id, model: "qwen3:8b", project });
  assert.doesNotMatch(agents.systemPrompt(r), /task board/);
  await api("POST", "/api/tasks", { title: "Buy milk", project });
  assert.match(agents.systemPrompt(r), /task board/);
  assert.match(agents.systemPrompt(r), /Give each assignment/);
});
