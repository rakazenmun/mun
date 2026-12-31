import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { put } from "./old-files.js";
import { addChat, cursor, logAt, logOf, mainDb, uid } from "./cursor-files.js";

const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-old-cursor-")));
Object.assign(process.env, { HOME: home, USERPROFILE: home, APPDATA: path.join(home, "AppData", "Roaming"), XDG_CONFIG_HOME: path.join(home, ".config"), MUN_HOME: path.join(home, ".mun"), MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9" });
for (const k of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "CURSOR_CONFIG_DIR"]) delete process.env[k];
const old = await import("../src/old.js");
const { search } = await import("../src/find.js");
const { userDir } = await import("../src/old/homes.js");
const { bus } = await import("../src/bus.js");
const user = userDir("Cursor");
const code = userDir("Code");
const shop = path.join(home, "shop");
const api = path.join(home, "work", "my api");
for (const d of [shop, api]) fs.mkdirSync(d, { recursive: true });

async function bringAll() {
  const { chats } = await old.look();
  const end = new Promise((r) => {
    const on = (p) => p.op === "old" && p.ended && (bus.off("out", on), r(p));
    bus.on("out", on);
  });
  old.bring(chats.filter((c) => c.had !== "same").map((c) => c.id));
  return end;
}

test.beforeEach(() => {
  old.leave();
  old.clear();
  for (const d of [user, code, path.join(home, ".cursor")]) fs.rmSync(d, { recursive: true, force: true });
});
test.after(() => old.leave());

const named = (title) => old.list().chats.find((c) => c.title === title);
const texts = (title) => old.view(named(title).id, 0).rows.map((r) => [r.r, ...(r.k ? [r.k] : []), r.t, ...(r.o ? [r.o] : [])]);
const left = (l, id = "cursor") => l.apps.find((a) => a.id === id).left;
const copies = () => (fs.existsSync(path.join(home, ".mun", "looking")) ? fs.readdirSync(path.join(home, ".mun", "looking")) : []);

test("a Cursor chat comes in as what was said and what ran, and search finds it", async () => {
  cursor(user, { chats: [{
    id: uid(1), name: "Fix the cart total", folder: shop,
    talk: [
      { you: "The total ignores the count", more: { images: [{ data: "aaaa" }] } },
      { hm: "Let me think" },
      { it: "I'll read the cart." },
      { tool: "read_file_v2", input: { target_file: "cart.js" }, params: { targetFile: "cart.js", charsLimit: 9 }, out: { contents: "export const total = 1;" } },
      { tool: "run_terminal_command_v2", input: { command: "npm test" }, out: { output: "3 passed", rejected: false } },
      { it: "Zanzibar is fixed." },
    ],
  }] });
  const l = await old.look();
  assert.deepEqual(l.chats.map((c) => [c.app, c.title, c.folder, c.had]), [["cursor", "Fix the cart total", shop, ""]]);
  assert.deepEqual(await bringAll(), { op: "old", ended: true, added: 1, bad: 0, why: "" });
  assert.deepEqual(texts("Fix the cart total"), [["user", "The total ignores the count\n\n[picture]"], ["agent", "I'll read the cart."], ["tool", "read_file_v2", "cart.js", "export const total = 1;"], ["tool", "run_terminal_command_v2", "npm test", "3 passed"], ["agent", "Zanzibar is fixed."]]);
  assert.equal(named("Fix the cart total").start, Date.parse("2026-05-02T10:00:00Z"));
  assert.deepEqual((await search("zanzibar")).hits.map((h) => h.app), ["cursor"]);
  assert.equal((await old.look()).chats[0].had, "same");
});

test("chats from every age of Cursor come in once", async () => {
  cursor(user, {
    chats: [
      { id: uid(1), folder: shop, talk: [{ you: "New one with no name" }, { it: "ok" }] },
      { id: uid(2), name: "All in one row", kind: "inline", talk: [{ you: "An older one" }, { it: "yes" }] },
      { id: uid(3), name: "Header only", talk: [{ you: "x" }], more: { fullConversationHeadersOnly: [] } },
      { id: `task-toolu_${uid(4)}`, name: "A helper's own", talk: [{ you: "sub job" }, { it: "done" }] },
    ],
    items: { "composer.composerHeaders": { allComposers: [{ composerId: uid(2), name: "x", workspaceIdentifier: { id: "abc" } }] } },
    spaces: {
      abc: { folder: api, items: { "composer.composerData": { allComposers: [{ composerId: uid(1), name: "Ignored" }] } } },
      old: { folder: shop, items: { "workbench.panel.aichat.view.aichat.chatdata": { tabs: [{ tabId: uid(5), chatTitle: "Before 2025", lastSendTime: Date.parse("2024-08-01T10:00:00Z"), bubbles: [{ type: "user", text: "What is a closure" }, { type: "ai", rawText: "A function with its surroundings." }] }, { tabId: "empty", bubbles: [] }] } } },
    },
  });
  put(logAt(home, "shop", uid(1)), logOf([{ you: "New one with no name" }, { it: "ok" }]));
  put(logAt(home, "work-my-api", uid(6)), logOf([{ role: "system", message: {} }, { you: "From the terminal" }, { tool: "Shell", input: { command: "ls" } }, { it: "Two files." }, { type: "turn_ended", status: "ok" }]), Date.parse("2026-06-01T10:00:00Z"));
  put(path.join(home, ".cursor", "projects", "work-my-api", "agent-transcripts", uid(6), "subagents", `${uid(7)}.jsonl`), logOf([{ you: "helper" }]));
  put(path.join(home, ".cursor", "chats", crypto.createHash("md5").update(api).digest("hex"), uid(6), "meta.json"), JSON.stringify({ title: "List files", cwd: api }));
  put(path.join(home, ".cursor", "chats", "ffff", uid(8), "store.db"), "x");
  const l = await old.look();
  assert.deepEqual(l.chats.map((c) => [c.title, c.folder]).sort(), [["All in one row", api], ["Before 2025", shop], ["Ignored", shop], ["List files", api]]);
  assert.deepEqual(left(l), [{ n: 1, why: "saved only by Cursor's terminal app, in a form mun can't read" }]);
  assert.equal((await bringAll()).added, 4);
  assert.deepEqual(texts("List files"), [["user", "From the terminal"], ["tool", "Shell", "ls"], ["agent", "Two files."]]);
  assert.deepEqual(texts("Before 2025"), [["user", "What is a closure"], ["agent", "A function with its surroundings."]]);
});

test("a log finds its folder by name when Cursor saved no other", async () => {
  cursor(user, { spaces: { abc: { folder: api } } });
  // cursor writes a drive's letter small
  put(logAt(home, api.replace(/^[/\\]/, "").replace(/^[A-Z](?=:)/, (d) => d.toLowerCase()).replace(/[/\\: ]+/g, "-"), uid(6)), logOf([{ you: "hi" }, { it: "hello" }]));
  assert.deepEqual((await old.look()).chats.map((c) => [c.title, c.folder]), [["hi", api]]);
});

test("Cursor can be open and writing, and its files keep every byte", async () => {
  const live = cursor(user, { chats: [{ id: uid(1), name: "First", folder: shop, talk: [{ you: "one" }, { it: "two" }] }], wal: true, keep: true });
  try {
    addChat(live.set, { id: uid(2), name: "Only in the wal", folder: shop, talk: [{ you: "three" }, { it: "four" }] });
    const list = () => fs.readdirSync(path.dirname(mainDb(user))).sort().map((f) => {
      const at = path.join(path.dirname(mainDb(user)), f);
      return [f, fs.statSync(at).mtimeMs, crypto.createHash("sha256").update(fs.readFileSync(at)).digest("hex")];
    });
    const before = list();
    const l = await old.look();
    assert.deepEqual(l.chats.map((c) => c.title).sort(), ["First", "Only in the wal"]);
    assert.deepEqual(list(), before);
    if (process.platform !== "win32") assert.equal(fs.statSync(path.join(home, ".mun", "looking")).mode & 0o777, 0o700);
    assert.equal(copies().length, 1);
    await bringAll();
    assert.deepEqual(list(), before);
    assert.deepEqual(copies(), []);
  } finally {
    live.db.close();
  }
});

test("the copy goes when the list is left, and picks from it are refused", async () => {
  cursor(user, { chats: [{ id: uid(1), name: "One", talk: [{ you: "one" }, { it: "two" }] }] });
  const { chats } = await old.look();
  assert.equal(copies().length, 1);
  old.leave();
  assert.deepEqual(copies(), []);
  assert.throws(() => old.bring([chats[0].id]), /list is old/);
});

test("damaged chats are counted, and a damaged file falls back to the copy beside it", async () => {
  const db = cursor(user, { chats: [{ id: uid(1), name: "Good", talk: [{ you: "one" }, { it: "two" }] }, { id: uid(2), name: "Lost", talk: [{ you: "x" }, { it: "y" }] }], keep: true });
  db.set("cursorDiskKV", `composerData:${uid(3)}`, "{oops");
  db.set("cursorDiskKV", `composerData:${uid(4)}`, `{"x":"${"y".repeat(2.1e7)}"}`);
  db.db.exec(`DELETE FROM cursorDiskKV WHERE key LIKE 'bubbleId:${uid(2)}%'`);
  db.set("cursorDiskKV", `bubbleId:${uid(1)}:00000001-1`, "{broken");
  db.db.close();
  let l = await old.look();
  assert.deepEqual(l.chats.map((c) => c.title), ["Good"]);
  assert.deepEqual(left(l), [{ n: 1, why: "over 20 MB each" }, { n: 1, why: "damaged in Cursor's own file" }, { n: 1, why: "without their messages on this computer" }]);
  old.leave();
  fs.copyFileSync(mainDb(user), `${mainDb(user)}.backup`);
  fs.writeFileSync(mainDb(user), "not a database at all".repeat(400));
  l = await old.look();
  assert.deepEqual([l.chats.length, left(l).at(-2).why], [1, "Cursor's chat file is damaged, so mun read the older copy Cursor keeps beside it."]);
  old.leave();
  fs.rmSync(`${mainDb(user)}.backup`);
  l = await old.look();
  assert.deepEqual([l.chats.length, left(l).length], [0, 1]);
  assert.match(left(l)[0].why, /^mun couldn't open Cursor's chats\. The file they're in \(1 MB\) is damaged\.$/);
  assert.deepEqual(copies(), []);
});

test("Cursor's sign-in and keys in a chat never come along", async () => {
  const fake = ["sk", "ant", "api03", "abcdefghijklmnopqrstuvwxyz0123456789"].join("-");
  cursor(user, { chats: [{ id: uid(1), name: `Use ${fake}`, talk: [{ you: `my key is ${fake}` }, { it: "ok" }] }] });
  const l = JSON.stringify(await old.look());
  await bringAll();
  const dir = path.join(home, ".mun", "old");
  const all = l + fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join();
  assert.doesNotMatch(all, /cursor-sign-in|abcdefghijklmnop/);
});

test("a table made to trap a reader does nothing", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  fs.mkdirSync(path.dirname(mainDb(user)), { recursive: true });
  const db = new DatabaseSync(mainDb(user));
  db.exec("CREATE TABLE ItemTable (key TEXT, value BLOB); CREATE VIEW cursorDiskKV AS WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT 'composerData:' || i AS key, '{}' AS value FROM n");
  db.close();
  assert.deepEqual((await old.look()).chats, []);
});

test("five thousand Cursor chats list quickly and leave mun free to answer", async () => {
  const db = cursor(user, { keep: true });
  db.db.exec("BEGIN");
  for (let i = 0; i < 5000; i++) addChat(db.set, { id: uid(i), name: `Chat ${i}`, folder: shop, at: 1.76e12 + i * 1e6, talk: [{ you: `Question ${i}` }, { it: "a".repeat(2000) }] });
  db.db.exec("COMMIT");
  db.db.close();
  let worst = 0;
  let was = performance.now();
  const tick = setInterval(() => {
    worst = Math.max(worst, performance.now() - was);
    was = performance.now();
  }, 5);
  const t = performance.now();
  const l = await old.look();
  clearInterval(tick);
  assert.equal(l.chats.length, 5000);
  assert.ok(performance.now() - t < 20000, `${performance.now() - t} ms`);
  assert.ok(worst < 1000, `stood still for ${worst} ms`);
});

// vs code
test("Copilot chats come in from both forms VS Code saves", async () => {
  const request = { requestId: "r1", timestamp: Date.parse("2026-04-01T10:00:00Z"), message: { text: "Add a health check", parts: [] }, response: [{ kind: "thinking", value: "hm" }, { value: "Looking at " }, { kind: "inlineReference", inlineReference: { path: "/x/app.js" } }, { value: ".", supportThemeIcons: false }, { kind: "toolInvocationSerialized", toolId: "copilot_runInTerminal", toolCallId: "t1", toolSpecificData: { kind: "terminal", commandLine: { original: "npm test" } } }, { value: "Done." }], result: { metadata: { toolCallResults: { t1: { content: [{ value: "4 passed" }] } } } } };
  const dir = path.join(code, "workspaceStorage", "w1");
  put(path.join(dir, "workspace.json"), JSON.stringify({ folder: `file://${process.platform === "win32" ? "/" : ""}${api.replaceAll("\\", "/").replaceAll(" ", "%20")}` }));
  put(path.join(dir, "chatSessions", "a.json"), JSON.stringify({ version: 3, sessionId: "a", customTitle: "Health", creationDate: 1.77e12, requests: [request] }));
  put(path.join(dir, "chatSessions", "b.jsonl"), [
    { kind: 0, v: { version: 3, sessionId: "b", creationDate: 1.77e12, requests: [] } },
    { kind: 2, k: ["requests"], v: [{ ...request, message: "Second", response: [{ value: "wrong" }] }] },
    { kind: 2, k: ["requests", 0, "response"], i: 0, v: [{ value: "right" }] },
    { kind: 1, k: ["__proto__", "polluted"], v: 1 },
    { kind: 1, k: ["customTitle"], v: "From the log" },
  ].map((x) => JSON.stringify(x)).join("\n"));
  put(path.join(code, "globalStorage", "emptyWindowChatSessions", "c.json"), "{oops");
  const l = await old.look("vscode");
  assert.deepEqual(l.apps, [{ id: "vscode", name: "VS Code", found: 2, odd: 1, left: [] }]);
  assert.deepEqual(l.chats.map((c) => [c.title, c.folder]).sort(), [["From the log", api], ["Health", api]]);
  await bringAll();
  assert.deepEqual(texts("Health"), [["user", "Add a health check"], ["agent", "Looking at `app.js`."], ["tool", "runInTerminal", "npm test", "4 passed"], ["agent", "Done."]]);
  assert.deepEqual(texts("From the log"), [["user", "Second"], ["agent", "right"]]);
  assert.equal({}.polluted, undefined);
});
