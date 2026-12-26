import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { add, answer, api, ask, close, folder, idle, say, script, sent, store, top, until, use } from "./guide-setup.js";
import { claude, claudeAt, codex, codexAt, ids, put } from "./old-files.js";

process.env.CLAUDE_CONFIG_DIR = path.join(top, ".claude");
process.env.CODEX_HOME = path.join(top, ".codex");
test.after(close);

const skill = "---\nname: tidy\ndescription: Clean up a page.\n---\nWalrus steps, start with the title.\n";
const find = async (q) => (await api("POST", "/api/search", { q })).hits;

async function bring() {
  const { chats } = await api("POST", "/api/old/look");
  if (chats.length) await api("POST", "/api/old/bring", { ids: chats.map((c) => c.id) });
  await until(async () => {
    const now = await api("GET", "/api/old");
    return !now.busy && now.chats.length === chats.length;
  });
  return chats;
}

test("a command's or skill's text isn't found as a message in a mun chat", async () => {
  const ada = await add("Ada", folder({ ".claude/commands/fix.md": "Walrus rules for issue $ARGUMENTS.", ".claude/skills/tidy/SKILL.md": skill }));
  const turn = async (text, n, ...steps) => {
    script("Ada", ...steps);
    await say("Ada", text);
    for (let i = 0; i < n; i++) await answer("once", (await ask()).id);
    await idle(ada);
  };
  await turn("/fix 12", 1);
  assert.match(sent("Ada"), /Walrus rules for issue 12/);
  await turn("clean the page", 2, use("use_skill", { name: "tidy" }));
  assert.match(sent("Ada"), /Walrus steps/);
  assert.deepEqual(await find("walrus"), []);
  assert.deepEqual((await find("/fix 12")).map((h) => [h.kind, h.from, h.text]), [["chat", "user", "/fix 12"]]);
});

test("a skill's text in an old chat isn't taken for something the person said", async () => {
  const tags = "<command-message>tidy</command-message>\n<command-name>/tidy</command-name>\n<command-args>the home page</command-args>";
  const loaded = { type: "user", isMeta: true, message: { role: "user", content: [{ type: "text", text: `Base directory for this skill: /work/shop/.claude/skills/tidy\n\n${skill}` }] } };
  put(claudeAt(top, ids(1)), claude({ talk: [{ you: tags }, loaded, { it: "It's tidy." }, { you: "again" }, { tool: "Skill", input: { skill: "tidy" }, out: "Launching skill: tidy" }, loaded, { it: "Done." }] }));
  const said = (text, kinds) => ({ type: "response_item", timestamp: "2026-04-05T10:01:00Z", payload: { type: "message", role: "user", content: [{ type: "input_text", text }], ...(kinds && { internal_chat_message_metadata_passthrough: { content_item_kinds: kinds } }) } });
  const text = `<skill>\n<name>tidy</name>\n<path>/work/api/.agents/skills/tidy/SKILL.md</path>\n${skill}\n</skill>`;
  put(codexAt(top, ids(2)), codex({ talk: [{ you: "$tidy the api page" }, { it: "It's tidy." }], more: [said(text), said(text, ["skills.selected_skill_instructions"])] }));
  await bring();
  assert.deepEqual(await find("walrus"), []);
  assert.deepEqual((await find("tidy page")).filter((h) => h.from === "user").map((h) => h.text).sort(), ["$tidy the api page", "/tidy the home page"]);
});

test("a chat mun had with Claude Code or Codex isn't listed when it starts with notes or skills", async () => {
  fs.rmSync(path.join(top, ".claude", "projects"), { recursive: true });
  fs.rmSync(path.join(top, ".codex", "sessions"), { recursive: true });
  await api("DELETE", "/api/old");
  const list = "[skills] When one of these skills fits the job, call use_skill.\n> tidy: Clean up a page.";
  const notes = "[notes] The user lets AGENTS.md guide how you work in this project.\n> Use tabs.";
  put(claudeAt(top, ids(1)), claude({ talk: [{ you: `${list}\n[agents] Ada\n[chat] user to you: hello` }, { it: "hi" }] }));
  put(codexAt(top, ids(2)), codex({ talk: [{ you: `${notes}\n${list}\n[chat] user to you: hello` }, { it: "hi" }] }));
  put(claudeAt(top, ids(3)), claude({ talk: [{ you: "[skills] is what I want to talk about" }, { it: "ok" }] }));
  assert.deepEqual((await bring()).map((c) => c.title), ["[skills] is what I want to talk about"]);
  assert.ok(!store.chatLog().some((m) => /Walrus/.test(m.text)));
});
