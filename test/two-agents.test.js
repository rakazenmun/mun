import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-two-")));
const home = path.join(top, ".mun");
const work = path.join(top, "work");
fs.mkdirSync(home);
fs.mkdirSync(work);
const names = ["Ada", "Bo", "Cy"];
fs.writeFileSync(path.join(home, "agents.json"), JSON.stringify(names.map((name) => ({ id: name.toLowerCase(), name, folder: work }))));
process.env.MUN_HOME = home;
const { runTool } = await import("../src/tools.js");
const store = await import("../src/store.js");
const seen = await import("../src/seen.js");
const undo = await import("../src/undo.js");

const ctx = { signal: new AbortController().signal, ask: async () => "allow" };
const use = (who, name, input) => runTool(store.getAgentData(who), name, input, ctx).then((x) => x.output, (err) => err.message);
const read = (who, p) => use(who, "read_file", { path: p });
const write = (who, p, content) => use(who, "write_file", { path: p, content });
const edit = (who, p, old, now) => use(who, "edit_file", { path: p, old, new: now });
const run = (who, command) => use(who, "run_command", { command, reason: "x" });
const has = (p) => fs.readFileSync(path.join(work, p), "utf8");
const put = (p, text) => fs.writeFileSync(path.join(work, p), text);
const node = (code) => `node -e "${code}"`;

test.after(() => fs.rmSync(top, { recursive: true, force: true }));

test("a write stops when another agent changed the file since", async () => {
  put("a.txt", "1");
  await read("ada", "a.txt");
  await read("bo", "a.txt");
  assert.match(await write("bo", "a.txt", "bo"), /^Replaced/);
  assert.equal(await write("ada", "a.txt", "ada"), "Bo changed a.txt after you last read it, so nothing was written. Read it again with read_file, then write it with those changes kept.");
  assert.equal(has("a.txt"), "bo");
  await read("ada", "a.txt");
  assert.match(await write("ada", "a.txt", "bo and ada"), /^Replaced/);
  assert.match(await write("ada", "a.txt", "again"), /^Replaced/);
});

test("it stops for your own change too, but not after you undo the agent's own", async () => {
  put("you.txt", "1");
  await read("ada", "you.txt");
  put("you.txt", "yours");
  assert.match(await write("ada", "you.txt", "x"), /^you\.txt changed after you last read it/);
  assert.equal(has("you.txt"), "yours");
  await read("ada", "you.txt");
  await write("ada", "you.txt", "ada");
  undo.undo("ada", undo.list("ada").at(-1).id);
  assert.equal(has("you.txt"), "yours");
  assert.match(await write("ada", "you.txt", "x"), /^Replaced/);
  await read("bo", "you.txt");
  await write("ada", "you.txt", "y");
  undo.undo("ada", undo.list("ada").at(-1).id);
  await write("ada", "you.txt", "z");
  assert.match(await write("bo", "you.txt", "x"), /^Ada changed you\.txt/);
});

test("a file another agent made isn't replaced unread", async () => {
  await write("bo", "new.txt", "bo's");
  assert.equal(await write("ada", "new.txt", "x"), "Bo wrote new.txt and you haven't read that version, so nothing was written. Read it with read_file, then write it with their work kept.");
  put("new.txt", "bo's and yours");
  assert.match(await write("ada", "new.txt", "x"), /^Someone else changed new\.txt/);
  await read("ada", "new.txt");
  assert.match(await write("ada", "new.txt", "x"), /^Replaced/);
});

test("a file only you had is still replaced in one step, and so is a gone one", async () => {
  put("old.txt", "1");
  assert.match(await write("ada", "old.txt", "2"), /^Replaced/);
  await read("bo", "old.txt");
  fs.rmSync(path.join(work, "old.txt"));
  assert.match(await write("bo", "old.txt", "3"), /^Created/);
});

test("an edit next to another agent's change doesn't count as reading it", async () => {
  put("e.txt", "one\ntwo\n");
  await read("ada", "e.txt");
  await write("bo", "f.txt", "one\ntwo\n");
  await edit("bo", "e.txt", "two", "TWO");
  assert.match(await edit("ada", "e.txt", "one", "ONE"), /^Changed/);
  assert.match(await write("ada", "e.txt", "ONE\ntwo\n"), /so nothing was written/);
  assert.match(await edit("ada", "f.txt", "one", "ONE"), /^Changed/);
  assert.match(await write("ada", "f.txt", "x"), /you haven't read that version/);
  assert.equal(has("e.txt"), "ONE\nTWO\n");
  await read("ada", "e.txt");
  await edit("ada", "e.txt", "ONE", "1");
  assert.match(await write("ada", "e.txt", "all new"), /^Replaced/);
});

test("what an agent's own command changed is its own, but not what others did under it", async () => {
  put("c.txt", "a");
  put("d.txt", "a");
  await read("ada", "c.txt");
  await run("ada", node("fs.writeFileSync('c.txt', 'b')"));
  assert.match(await write("ada", "c.txt", "c"), /^Replaced/);

  await read("ada", "d.txt");
  const slow = run("ada", node("setTimeout(() => {}, 900)"));
  await new Promise((r) => setTimeout(r, 300));
  await read("bo", "d.txt");
  await write("bo", "d.txt", "bo");
  await slow;
  assert.match(await write("ada", "d.txt", "x"), /^Bo changed d\.txt|^d\.txt changed/);

  await read("ada", "c.txt");
  const both = [run("ada", node("setTimeout(() => {}, 900)")), run("bo", node("setTimeout(() => fs.writeFileSync('c.txt', 'bo'), 300)"))];
  await Promise.all(both);
  assert.match(await write("ada", "c.txt", "x"), /so nothing was written/);
  assert.equal(has("c.txt"), "bo");

  await run("bo", node("fs.writeFileSync('g.txt', 'bo')"));
  await run("ada", node("fs.appendFileSync('g.txt', '!')"));
  assert.match(await write("ada", "g.txt", "x"), /you haven't read that version/);
});

test("what another agent writes while a slow disk holds up a command isn't the command's", async () => {
  put("h.txt", "a");
  await read("ada", "h.txt");
  const from = Date.now();
  await read("bo", "h.txt");
  await write("bo", "h.txt", "bo");
  const { before, after } = undo.list("bo").at(-1).files[0];
  seen.job(store.getAgentData("ada"), from)([{ path: path.join(work, "h.txt"), before, after }]);
  assert.match(await write("ada", "h.txt", "x"), /^Bo changed h\.txt/);
});

test("it holds after mun restarts, and a cleared chat starts over", async () => {
  put("r.txt", "1");
  await read("cy", "r.txt");
  await new Promise((r) => setTimeout(r, 50));
  const kept = JSON.parse(fs.readFileSync(path.join(home, "agents", "cy", "seen.json"), "utf8"));
  assert.equal(kept.length, 1);
  assert.equal(kept[0][1].length, 64);
  put("r.txt", "2");
  seen.forget("cy");
  assert.match(await write("cy", "r.txt", "3"), /^Replaced/);
});

test("two names for one file are one file", async () => {
  put("n.txt", "1");
  fs.mkdirSync(path.join(work, "sub"), { recursive: true });
  await read("ada", "sub/../n.txt");
  await read("bo", "./n.txt");
  await write("bo", "n.txt", "bo");
  assert.match(await write("ada", "./sub/../n.txt", "x"), /^Bo changed n\.txt/);
  if (process.platform === "linux") return;
  await read("ada", "n.txt");
  await write("bo", "N.txt", "bo again");
  await read("bo", "n.txt");
  await write("bo", "N.txt", "bo again");
  assert.match(await write("ada", "n.txt", "x"), /so nothing was written/);
});
