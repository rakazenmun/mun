import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-restart-"));
process.env.MUN_HOME = home;
const { make } = await import("../src/agent/start.js");
const { indent } = await import("../src/output.js");

test.after(() => fs.rmSync(home, { recursive: true, force: true }));

let n = 0;
function open(history, inbox) {
  const id = `r${++n}`;
  const dir = path.join(home, "agents", id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "history.json"), JSON.stringify(history));
  fs.writeFileSync(path.join(dir, "marks.json"), JSON.stringify([{ at: 0, n: 1, msgs: [{ id: "m0", text: "fix it" }] }]));
  fs.writeFileSync(path.join(dir, "inbox.json"), JSON.stringify(inbox));
  return make({ id, name: "Ada", folder: home }).inbox.map((m) => m.text);
}
const msg = (text, from = "user") => ({ id: `m${++n}`, from, to: "Ada", text, hop: 0 });
const chat = (text) => ({ role: "user", content: indent(`[chat] user to you: ${text}`) });

test("a message still waiting when mun closed isn't lost because its words came up before", () => {
  const said = [chat("fix it"), { role: "assistant", content: "Status: ok so far" }, { role: "tool", tool_call_id: "1", content: "exit code 0\nanswer: yes\nrun: go build" }];
  for (const text of ["ok", "yes", "go"]) assert.deepEqual(open(said, [msg(text)]), [text]);
  assert.deepEqual(open([...said, chat("ok, but wait")], [msg("ok")]), ["ok"]);
  assert.deepEqual(open([...said, chat("ok\nbut wait")], [msg("ok")]), ["ok"]);
});

test("a message the agent already read isn't given to it twice", () => {
  assert.deepEqual(open([chat("fix it"), chat("ok")], [msg("ok")]), []);
  assert.deepEqual(open([{ role: "user", content: `${chat("two\nlines").content}\n[test] run\n${chat("ok").content}` }], [msg("two\nlines"), msg("ok")]), []);
  assert.deepEqual(open([{ role: "user", content: [{ type: "text", text: chat("say \"hi\"").content }] }], [msg("say \"hi\"")]), []);
});
