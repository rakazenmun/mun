import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-last-"));
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const said = { type: "msg", dir: "out", from: "Ada", to: "user", text: "Done.", files: [] };
const asked = { type: "msg", dir: "in", from: "user", to: "Ada", text: "Hi", files: [] };
const ran = { type: "tool", name: "run_command", label: "npm test", status: "done", output: "" };
const chats = { Ada: [asked, said], Bo: [asked, ran], Cy: [said, asked], Di: [asked], Eve: [{ ...said, to: "Bo" }], Fay: [asked, said, { type: "tool", name: "test", label: "npm test", status: "done", try: 1, most: 5, output: "" }], Gus: [asked, said, { type: "tool", name: "check", label: "claude-test", status: "done", try: 1, most: 2, output: "" }], Hal: [{ type: "tool", name: "setup", label: "npm ci", status: "done", setup: true, output: "" }, asked] };
const put = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
  fs.writeFileSync(path.join(home, file), text);
};
put("keys.json", JSON.stringify([{ id: "k1", provider: "anthropic", label: "A", secret: "sk-ant-last-1", added: 1 }]));
put("agents.json", JSON.stringify(Object.keys(chats).map((name) => ({ id: name.toLowerCase(), keyId: "k1", name, model: "claude-test", role: "", folder: home, added: 1 }))));
for (const [name, list] of Object.entries(chats)) put(`agents/${name.toLowerCase()}/events.jsonl`, list.map((e, i) => JSON.stringify({ ...e, n: i + 1, at: i + 1, agentId: name.toLowerCase() }) + "\n").join(""));

const agents = await import("../src/agent.js");
agents.boot?.();

test("a card still says what its agent did last after mun opens again", () => {
  const last = Object.fromEntries(agents.all().map((a) => [a.name, a.last]));
  assert.deepEqual(last, { Ada: "message to you", Bo: "run command npm test", Cy: "message to you", Di: "", Eve: "message to Bo", Fay: "message to you", Gus: "message to you", Hal: "" });
});
