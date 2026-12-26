import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-cut-")));
Object.assign(process.env, { MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9" });
const { prune, shorten, tidy, lighten, pays, cold } = await import("../src/agent/trim.js");
const { sizes } = await import("../src/agent/spend.js");
const { away, far } = await import("../src/into.js");
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const long = "S".repeat(600) + "m".repeat(5000) + "E".repeat(900);
const cut = `[mun cut this old result from 6500 characters to its start and end. The middle is gone, so run the tool again before you answer from it.]\n${"S".repeat(600)}\n[...]\n${"E".repeat(900)}`;
const took = "[mun took these 3000 characters out of the chat after the tool ran]";
const big = { path: "a.txt", content: "x".repeat(3000) };
const less = { path: "a.txt", content: took };

const formats = {
  anthropic: {
    ask: (id, name, input) => ({ role: "assistant", content: [{ type: "text", text: "On it" }, { type: "tool_use", id, name, input }] }),
    result: (id, name, text) => ({ role: "user", content: [{ type: "tool_result", tool_use_id: id, content: text }] }),
  },
  openai: {
    ask: (call_id, name, input) => ({ type: "function_call", call_id, name, arguments: JSON.stringify(input) }),
    result: (call_id, name, output) => ({ type: "function_call_output", call_id, output }),
  },
  gemini: {
    ask: (id, name, args) => ({ role: "model", parts: [{ functionCall: { id, name, args } }] }),
    result: (id, name, output) => ({ role: "user", parts: [{ functionResponse: { id, name, response: { output } } }] }),
  },
  chat: {
    ask: (id, name, input) => ({ role: "assistant", content: null, tool_calls: [{ id, function: { name, arguments: JSON.stringify(input) } }] }),
    result: (tool_call_id, name, content) => ({ role: "tool", tool_call_id, content }),
  },
  ollama: {
    ask: (id, name, args) => ({ role: "assistant", content: "", tool_calls: [{ function: { name, arguments: args } }] }),
    result: (id, name, content) => ({ role: "tool", tool_name: name, content }),
  },
};

for (const [who, f] of Object.entries(formats)) {
  test(`old results lose only their middle in a ${who} chat, and a plan or a message stays whole`, () => {
    const h = [f.ask("1", "write_file", big), f.result("1", "write_file", long), f.ask("2", "send_message", big), f.result("2", "send_message", "sent"), f.ask("3", "show_plan", big), f.result("3", "show_plan", "ok"), f.ask("4", "write_file", big), f.result("4", "write_file", long)];
    const last = structuredClone(h.slice(6));
    shorten(h, 6);
    assert.deepEqual(h, [f.ask("1", "write_file", less), f.result("1", "write_file", cut), f.ask("2", "send_message", big), f.result("2", "send_message", "sent"), f.ask("3", "show_plan", big), f.result("3", "show_plan", "ok"), ...last]);
  });

  test(`one long job in a ${who} chat keeps its newest results`, () => {
    const h = [];
    for (let i = 0; i < 10; i++) h.push(f.ask(`${i}`, "read_file", { path: "a" }), f.result(`${i}`, "read_file", long));
    const was = structuredClone(h);
    assert.equal(tidy(h, { most: 70000, keep: 20000 }), false);
    assert.deepEqual(h, was);
    assert.equal(tidy(h, { most: 60000, keep: 20000 }), true);
    assert.deepEqual(h.map((m, i) => JSON.stringify(m) === JSON.stringify(was[i])), was.map((m, i) => i % 2 === 0 || i > 13));
  });
}

test("many results in one step are cut from the oldest", () => {
  const h = [{ role: "user", content: "go" }, { role: "assistant", content: [] }, { role: "user", content: Array.from({ length: 5 }, (x, i) => ({ type: "tool_result", tool_use_id: `${i}`, content: long })) }];
  const fresh = structuredClone(h);
  tidy(fresh, { most: 20000, keep: 14000 });
  assert.deepEqual(fresh, h);
  h.push({ role: "assistant", content: "Next" }, { role: "user", content: "ok" });
  tidy(h, { most: 20000, keep: 14000 });
  assert.deepEqual(h[2].content.map((b) => b.content.length), [cut.length, cut.length, cut.length, 6500, 6500]);
});

test("only the last two screenshots stay in the chat", () => {
  const shot = (n) => ({ role: "user", content: [{ type: "text", text: `[screen] The screenshot ${n}` }, { type: "image", source: {} }] });
  const h = [{ role: "user", content: [{ type: "text", text: "my photo" }, { type: "image", source: {} }] }, shot(1), { role: "user", content: "[screen] The screenshot", images: ["AA"] }, { role: "user", parts: [{ text: "[screen] The screenshot" }, { inlineData: {} }] }, shot(4), shot(5)];
  prune(h);
  assert.deepEqual(h.map((m) => (m.content?.length > 1 && Array.isArray(m.content)) || !!m.images || m.parts?.length > 1), [true, false, false, false, true, true]);
});

test("a chat with too many big pictures drops the oldest and keeps the one just sent", () => {
  const pic = (n) => ({ role: "user", content: [{ type: "input_image", image_url: "x".repeat(n) }, { type: "input_text", text: "see" }] });
  const h = [pic(9e6), pic(9e6), pic(9e6)];
  lighten(h);
  assert.deepEqual(h.map((m) => m.content[0].type), ["input_text", "input_image", "input_image"]);
  const one = [pic(30e6)];
  lighten(one);
  assert.equal(one[0].content[0].type, "input_image");
});

test("a chat is cut early only when that saves money", () => {
  const h = [{ role: "tool", content: "x".repeat(50000) }, { role: "user", content: "y".repeat(1000) }];
  assert.equal(pays(h, { provider: "anthropic" }, "claude-opus-5-6"), true);
  assert.equal(pays([h[0], { role: "user", content: "y".repeat(400000) }], { provider: "anthropic" }, "claude-opus-5-6"), false);
  assert.equal(pays([h[1]], { provider: "anthropic" }, "claude-opus-5-6"), false);
  const ago = (min) => ({ data: { model: "m" }, calls: [{ kind: "step", model: "m", at: Date.now() - min * 60e3 }, { kind: "router", model: "m", at: Date.now() }] });
  assert.deepEqual([cold(ago(4), { provider: "anthropic" }), cold(ago(6), { provider: "anthropic" }), cold(ago(29), { provider: "openai" }), cold(ago(31), { provider: "openai" }), cold({ data: {}, calls: [] }, {})], [false, true, false, true, true]);
});

test("the cost page tells results, pictures and old thinking apart in every format", () => {
  assert.deepEqual(sizes([{ role: "user", content: "12345" }, { role: "assistant", content: [{ type: "thinking", thinking: "abc", signature: "zzzz" }, { type: "text", text: "hey" }] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "1234567" }, { type: "image", source: { data: "zz" } }] }]), { chat: 8, results: 7, shots: 3240, past: 3 });
  assert.deepEqual(sizes([{ role: "model", parts: [{ text: "abc", thought: true }, { text: "hey" }] }, { role: "user", parts: [{ functionResponse: { response: { output: "1234" } } }, { inlineData: { data: "zz" } }] }]), { chat: 3, results: 4, shots: 3240, past: 3 });
  assert.deepEqual(sizes([{ role: "assistant", content: "hey", reasoning_content: "abcd" }, { role: "tool", tool_call_id: "x", content: "12" }, { role: "user", content: "a", images: ["zz", "zz"] }]), { chat: 4, results: 2, shots: 6480, past: 4 });
});

test("a link to another computer is told apart from a long Windows path", () => {
  for (const p of ["\\\\server\\share", "//server/share", "\\\\?\\UNC\\server\\share", "\\\\.\\pipe\\x"]) assert.ok(away.test(p), p);
  for (const p of ["\\\\?\\C:\\Users", "\\\\?\\c:\\Users", "\\\\?\\Volume{1}\\x", "/tmp/x", "C:\\x"]) assert.ok(!away.test(p), p);
  if (process.platform === "win32") return;
  fs.symlinkSync("//server/share", path.join(home, "net"));
  fs.symlinkSync("net", path.join(home, "hop"));
  fs.symlinkSync("loop", path.join(home, "loop"));
  const at = (p) => far(path.join(home, p), "/nowhere");
  assert.deepEqual([at("net"), at("hop/x"), at("gone"), at("loop")], [true, true, false, false]);
});
