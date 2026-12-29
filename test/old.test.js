import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import zlib from "node:zlib";
import { claude, claudeAt, codex, codexAt, ids, put } from "./old-files.js";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-old-")));
Object.assign(process.env, { HOME: home, USERPROFILE: home, MUN_HOME: path.join(home, ".mun"), MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9" });
for (const k of ["CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete process.env[k];
const old = await import("../src/old.js");
const { search } = await import("../src/find.js");
const keep = await import("../src/old/keep.js");
const store = await import("../src/store.js");
const { bus } = await import("../src/bus.js");

const done = () => new Promise((r) => {
  const on = (p) => p.op === "old" && p.ended && (bus.off("out", on), r(p));
  bus.on("out", on);
});

async function bringAll() {
  const { chats } = await old.look();
  const end = done();
  old.bring(chats.filter((c) => c.had !== "same").map((c) => c.id));
  return end;
}

const reset = () => {
  old.clear();
  for (const d of [".claude", ".codex"]) fs.rmSync(path.join(home, d), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
};
const texts = (id) => old.view(id, 0).rows.map((r) => [r.r, r.t]);

test("a Claude Code chat comes in as what was said and what ran", async () => {
  put(claudeAt(home, ids(1)), claude({
    talk: [
      { type: "user", isMeta: true, message: { role: "user", content: "Caveat: not said" } },
      { you: "<command-name>/review</command-name>\n<command-message>review</command-message>\n<command-args>the cart</command-args>" },
      { you: "<local-command-stdout>Set model</local-command-stdout>" },
      { you: [{ type: "text", text: "<system-reminder>\nToday is Monday.\n</system-reminder>" }, { type: "text", text: "Fix it" }, { type: "image", source: { type: "base64", data: "aaaa" } }] },
      { type: "assistant", message: { role: "assistant", content: [{ type: "thinking", thinking: "hm" }] } },
      { it: "Reading." },
      { tool: "Bash", input: { command: "npm test", description: "Run" }, out: "3 passed" },
      { type: "user", isSidechain: true, message: { role: "user", content: "for a helper" } },
      { type: "user", isCompactSummary: true, message: { role: "user", content: "They fixed the cart." } },
      { you: "[Request interrupted by user]" },
      { it: "Done." },
    ],
    more: [{ type: "ai-title", aiTitle: "Made title" }, { type: "custom-title", customTitle: "My title" }],
  }));
  const { chats, apps } = await old.look();
  assert.deepEqual([chats.length, chats[0].title, chats[0].folder, chats[0].had], [1, "My title", "/work/shop", ""]);
  assert.deepEqual(apps.map((a) => [a.id, a.found]), [["claudecode", 1], ["codex", 0], ["cursor", 0], ["vscode", 0]]);
  assert.deepEqual(await bringAll(), { op: "old", ended: true, added: 1, bad: 0, why: "" });
  const [c] = old.list().chats;
  assert.equal(c.title, "My title");
  assert.deepEqual(texts(c.id), [["user", "/review the cart"], ["user", "Fix it\n\n[picture]"], ["agent", "Reading."], ["tool", "npm test"], ["note", "They fixed the cart."], ["agent", "Done."]]);
  assert.equal(old.view(c.id, 3).rows[0].o, "3 passed");
});

test("a Codex chat comes in once per message, from old files and new ones", async () => {
  reset();
  put(codexAt(home, ids(2)), codex({ talk: [{ you: "go" }, { tool: "exec_command", input: { cmd: "ls" }, out: "a.js" }, { it: "ok" }, { you: "go" }, { it: "ok" }] }));
  const at = "2025-11-01T10:00:00Z";
  const line = (x) => JSON.stringify(x);
  put(codexAt(home, ids(4)), [
    line({ id: ids(4), timestamp: at, instructions: null }),
    line({ type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>\n</environment_context>" }] }),
    line({ type: "message", role: "user", content: [{ type: "input_text", text: "old style" }] }),
    line({ record_type: "state" }),
    line({ type: "local_shell_call", call_id: "c1", action: { type: "exec", command: ["bash", "-lc", "pwd"] } }),
    line({ type: "function_call_output", call_id: "c1", output: JSON.stringify({ output: "/work", metadata: { exit_code: 0 } }) }),
    line({ type: "message", role: "assistant", content: [{ type: "output_text", text: "It's /work." }] }),
  ].join("\n"));
  put(codexAt(home, ids(5)), [
    line({ timestamp: at, type: "session_meta", payload: { id: ids(5), cwd: "/w", timestamp: at } }),
    line({ timestamp: at, type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions for /w\nUse tabs." }] } }),
    line({ timestamp: at, type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "# Context from my IDE setup:\n## My request for Codex:\nname it" }] } }),
    line({ timestamp: at, type: "event_msg", payload: { type: "user_message", message: "# Context from my IDE setup:\n## My request for Codex:\nname it" } }),
    line({ timestamp: at, type: "event_msg", payload: { type: "agent_message", message: "named" } }),
  ].join("\n"));
  put(path.join(home, ".codex", "session_index.jsonl"), `${line({ id: ids(5), thread_name: "Naming" })}\n{half`);
  put(codexAt(home, ids(6)), codex({ id: ids(6), talk: [{ you: "helper work" }], source: { subagent: "review" } }));
  await bringAll();
  const by = Object.fromEntries(old.list().chats.map((c) => [c.title, c]));
  assert.deepEqual(Object.keys(by).sort(), ["Naming", "go", "old style"]);
  assert.deepEqual(texts(by.go.id), [["user", "go"], ["tool", "ls"], ["agent", "ok"], ["user", "go"], ["agent", "ok"]]);
  assert.equal(old.view(by.go.id, 1).rows[0].o, "a.js");
  assert.deepEqual(texts(by["old style"].id), [["user", "old style"], ["tool", "pwd"], ["agent", "It's /work."]]);
  assert.equal(old.view(by["old style"].id, 1).rows[0].o, "/work");
  assert.deepEqual(texts(by.Naming.id), [["user", "name it"], ["agent", "named"]]);
});

test("a packed Codex chat comes in, and only once when both files are there", { skip: !zlib.zstdCompressSync && "this Node has no zstd" }, async () => {
  reset();
  const text = codex({ talk: [{ you: "packed one" }, { it: "yes" }] });
  put(codexAt(home, ids(2), ".zst"), zlib.zstdCompressSync(Buffer.from(text)));
  assert.equal((await old.look()).chats[0].title, "packed one");
  put(codexAt(home, ids(2)), text);
  assert.equal((await old.look()).chats.length, 1);
  fs.rmSync(codexAt(home, ids(2)));
  await bringAll();
  assert.deepEqual(texts(old.list().chats[0].id), [["user", "packed one"], ["agent", "yes"]]);
});

test("a chat that grew can be brought in again and takes the old one's place", async () => {
  reset();
  put(claudeAt(home, ids(1)), claude({ talk: [{ you: "first" }, { it: "one" }] }), 1e12);
  await bringAll();
  assert.equal((await old.look()).chats[0].had, "same");
  put(claudeAt(home, ids(1)), claude({ talk: [{ you: "first" }, { it: "one" }, { you: "second" }] }), 2e12);
  assert.equal((await old.look()).chats[0].had, "old");
  await bringAll();
  assert.equal(old.list().chats.length, 1);
  assert.equal(old.list().chats[0].n, 3);
  assert.equal((await search("first")).hits.length, 1);
});

test("search takes any order and letter case, newest first, and says where each one is", async () => {
  reset();
  put(claudeAt(home, ids(1)), claude({ talk: [{ you: "Deploy the ÉCOLE site" }, { it: "nothing here" }, { it: "the site is\nup, école too" }] }));
  put(codexAt(home, ids(2)), codex({ cwd: "/work/ecole-api", talk: [{ you: "site and école" }] }));
  store.pushChat({ id: "m1", from: "user", to: "everyone", text: "École site in mun", at: Date.parse("2026-06-01"), project: "main" });
  store.pushChat({ id: "m2", from: "user", to: "everyone", text: "École site in a project that's gone", at: Date.parse("2026-06-02"), project: "nope" });
  await bringAll();
  const { hits, more } = await search("site école");
  assert.equal(more, false);
  assert.deepEqual(hits.map((h) => [h.kind, h.id && h.n, h.from]), [["chat", undefined, "user"], ["old", 0, "user"], ["old", 2, "agent"], ["old", 0, "user"]]);
  assert.equal(hits[2].text, "the site is up, école too");
  assert.equal(old.view(hits[2].id, hits[2].n).rows[0].t, "the site is\nup, école too");
  assert.deepEqual((await search("ecole-api")).hits.map((h) => h.folder), ["/work/ecole-api"]);
  assert.deepEqual((await search("  ")).hits, []);
  assert.deepEqual((await search(null)).hits, []);
});

test("the words file and the list are made again when they're lost or broken", async () => {
  const words = path.join(home, ".mun", "old", "words.txt");
  const index = path.join(home, ".mun", "old", "index.json");
  const count = async () => (await search("site école")).hits.length;
  const was = await count();
  fs.rmSync(words);
  assert.equal(await count(), was);
  keep.flush();
  const run = (text) => import("node:child_process").then(({ execFileSync }) => execFileSync(process.execPath, ["--input-type=module", "-e", `const old = await import(${JSON.stringify(new URL("../src/old.js", import.meta.url).href)}); const { search } = await import(${JSON.stringify(new URL("../src/find.js", import.meta.url).href)}); ${text}; process.exit()`], { env: process.env }).toString());
  fs.writeFileSync(index, "[{");
  assert.equal(await run(`console.log((await search("site école")).hits.length, old.list().chats.length)`), `${was} 2\n`);
  assert.equal(await run(`console.log((await search("site école")).hits.length, old.list().chats.length)`), `${was} 2\n`);
});

test("three years of chats stay quick to search and cost nothing until someone looks", async () => {
  reset();
  const word = (n) => ["alpha", "bravo", "carrot", "delta", "ember", "fjord", "grape"][n % 7] + (n % 997);
  const row = (i, k) => ({ r: k % 3 ? "agent" : "user", t: Array.from({ length: 60 }, (_, w) => word(i * 31 + k * 7 + w * w)).join(" "), at: i * 1000 + k });
  for (let i = 0; i < 1500; i++) keep.put({ key: `claudecode ${i}`, mark: "", app: "claudecode", title: `Chat ${i}`, folder: `/w/${i % 20}`, start: i * 1000, end: i * 1000 + 40 }, Array.from({ length: 40 }, (_, k) => (i === 3 && k === 7 ? { r: "agent", t: "the one walrus", at: 3007 } : row(i, k))));
  let freeze = 0;
  let last = performance.now();
  const tick = setInterval(() => ((freeze = Math.max(freeze, performance.now() - last)), (last = performance.now())), 5);
  const at = performance.now();
  const { hits } = await search("walrus one");
  const took = performance.now() - at;
  clearInterval(tick);
  assert.deepEqual([hits.length, hits[0].n], [1, 7]);
  assert.ok(took < 1500, `${Math.round(took)} ms`);
  assert.ok(freeze < 400, `stood still for ${Math.round(freeze)} ms`);
});

test("an old chat an agent goes on with stays out of its branch", async () => {
  reset();
  const agents = await import("../src/agent.js");
  const git = await import("../src/git.js");
  const repo = fs.mkdtempSync(path.join(home, "repo-"));
  const sh = (...args) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" }).trim();
  sh("init", "-q", "-b", "main");
  sh("commit", "-q", "--allow-empty", "-m", "first");
  put(claudeAt(home, ids(1)), claude({ talk: [{ you: "The password for staging is hunter2" }, { it: "Ok." }] }));
  await bringAll();
  const { id } = agents.create({ name: "Gus", keyId: "test", model: "mun-test" });
  const a = await agents.useGit(id, repo);
  old.goOn(old.list().chats[0].id, { agentId: id, text: "Go on" });
  const [file] = fs.readdirSync(path.join(a.folder, "attachments"));
  assert.match(file, /^old-chat-/);
  assert.equal(await git.loose(a), 0);
  fs.writeFileSync(path.join(a.folder, "attachments", "logo.txt"), "logo");
  await git.commit(a, "work");
  assert.equal(sh("ls-tree", "-r", "--name-only", a.git.branch), "attachments/logo.txt");
});
