import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { add, agents, answer, api, ask, bodies, broker, close, count, done, folder, idle, put, run, say, script, sent, top, until, use } from "./guide-setup.js";
import { list } from "../src/skills.js";
import { nudge } from "../src/agent/skills.js";
import { full } from "../src/agent/disk.js";

test.after(close);

const skill = (about, body, more = "") => `---\ndescription: ${about}\n${more}---\n\n${body}\n`;

async function yes(a, n, text = "go", ...steps) {
  script(a.name, ...steps);
  await say(a.name, text);
  const seen = [];
  for (let i = 0; i < n; i++) {
    const r = await until(() => broker.list().find((x) => !seen.some((y) => y.id === x.id)));
    seen.push(r);
    await answer("once", r.id);
  }
  await idle(a);
  return seen;
}

test("an agent gets names and descriptions first, and the whole text once it uses a skill", async () => {
  const dir = folder({ ".claude/skills/tidy/SKILL.md": skill("Clean up a page. Use when a page looks messy.", "Start with the title.\nThen the rest."), ".agents/skills/ship/SKILL.md": "---\nname: ship-it\ndescription: Ship a release.\n---\nTag it.", "a.js": "1" });
  const ada = await add("Ada", dir);
  const [first, second] = await yes(ada, 2, "clean the page", use("use_skill", { name: "tidy" }));
  assert.deepEqual([first.kind, first.target, first.detail, first.guide.skill], ["guide", "2 skills", "tidy: Clean up a page. Use when a page looks messy.\n\nship-it: Ship a release.", "about"]);
  assert.deepEqual([second.target, second.detail, second.guide.skill], [".claude/skills/tidy/SKILL.md", "Start with the title.\nThen the rest.", "text"]);
  const [one, two] = bodies("Ada");
  assert.match(JSON.stringify(one.messages), /> tidy: Clean up a page\. Use when a page looks messy\./);
  assert.doesNotMatch(JSON.stringify(one), /Start with the title|Tag it/);
  assert.ok(one.tools.some((t) => t.name === "use_skill"));
  assert.match(JSON.stringify(two.messages), /> Start with the title\.\\n> Then the rest\./);
  await run(ada, use("use_skill", { name: "tidy" }));
  assert.equal(count(sent("Ada"), "[skills]"), 1);
});

test("without skills nothing is added to what an agent reads", async () => {
  const bo = await add("Bo", folder({ "a.js": "1" }));
  await run(bo);
  assert.ok(!bodies("Bo")[0].tools.some((t) => t.name === "use_skill"));
  assert.doesNotMatch(JSON.stringify(bodies("Bo")), /\[skills\]|use_skill/);
});

test("a tiny local model is reminded of its skills with each message, and others aren't", async () => {
  const key = await api("POST", "/api/keys", { provider: "ollama", label: "local", url: "http://127.0.0.1:9" });
  const nina = await add("Nina", folder());
  const r = (keyId, skills, model = "granite4:3b") => ({ data: { keyId, model }, told: { skills } });
  const has = { "a/SKILL.md": "1" };
  assert.match(nudge(r(key.id, has), new Map([[1, ""]])), /^\[skills\] /);
  assert.match(nudge(r(key.id, has, "qwen3:0.6b"), new Map()), /^\[skills\] /);
  for (const m of ["qwen3:8b", "gpt-oss:20b", "qwen3-coder:14b", "llama3"]) assert.equal(nudge(r(key.id, has, m), new Map()), "", m);
  assert.equal(nudge(r(key.id, {}), new Map()), "");
  assert.equal(nudge(r(nina.keyId, has), new Map()), "");
  assert.equal(nudge(r(key.id, has), new Map([[1, "[command] x"]])), "");
});

test("a typed command runs its file with what you wrote after it", async () => {
  const dir = folder({ ".claude/commands/fix.md": skill("Fix an issue", "Fix issue $0 on $1. All of it: $ARGUMENTS. Keep $5 and \\$1.", "argument-hint: [number] [branch]\n"), ".claude/commands/web/page.md": "Make a page." });
  const cy = await add("Cy", dir);
  const asks = await yes(cy, 1, '/fix 12 "my branch"');
  assert.deepEqual(asks.map((r) => r.guide.skill), ["text"]);
  assert.match(sent("Cy"), /\[chat\] user to you: \/fix 12 "my branch"\n\[command\] The user ran \/fix, so do what this text says\. It comes from \.claude\/commands\/fix\.md\.[^\n]*\n> Fix issue 12 on my branch\. All of it: 12 "my branch"\. Keep \$5 and \$1\./);
  assert.ok(agents.get(cy.id).events.some((e) => e.type === "note" && e.text === "Runs /fix."));
  await yes(cy, 1, "/web:page and a footer");
  assert.match(sent("Cy"), /> Make a page\.\n> \n> ARGUMENTS: and a footer/);
  await yes(cy, 1);
  assert.equal(count(sent("Cy"), "[command]"), 2);
  assert.equal(broker.list().length, 0);
});

test("a path or a name mun doesn't know stays a normal message", async () => {
  const di = await add("Di", folder({ ".claude/commands/fix.md": "Fix it." }));
  await yes(di, 1, "/etc/hosts is broken");
  await run(di);
  script("Di", done);
  await say("Di", "/nope 1");
  await idle(di);
  assert.doesNotMatch(sent("Di"), /\[command\]/);
});

test("named arguments, folders and the first line as the description work like in Claude Code", async () => {
  const dir = folder({ ".claude/skills/move/SKILL.md": "---\narguments: [from, to]\n---\n# Move a part\n\nMove $from to $to with ${CLAUDE_SKILL_DIR}/run.sh in ${CLAUDE_PROJECT_DIR}.", ".claude/skills/move/run.sh": "echo hi" });
  const ed = await add("Ed", dir);
  const [first] = await yes(ed, 1);
  const [second] = await yes(ed, 1, "/move a b");
  assert.equal(first.detail, "move: Move a part");
  assert.deepEqual(second.guide.files, ["run.sh"]);
  assert.match(sent("Ed"), /> Move a to b with \.claude\/skills\/move\/run\.sh in \.\.\nIts other files are in \.claude\/skills\/move\./);
});

test("commands in a command file go through run_command and its ask", async () => {
  const dir = folder({ ".claude/commands/look.md": skill("Look", "Changes: !`git status`\n\n```!\nnode -v\n```\nKEY=!`no`", "allowed-tools: Bash(git *)\n") });
  const fay = await add("Fay", dir);
  script("Fay", use("run_command", { command: "git status", reason: "The command says so" }), done);
  await say("Fay", "/look");
  const text = await until(() => broker.list().find((r) => r.guide?.skill === "text"));
  assert.equal(text.guide.tools, true);
  await answer("once", text.id);
  const r = await until(() => broker.list().find((x) => x.kind === "command"));
  assert.equal(r.target, "git status");
  assert.match(sent("Fay"), /> Changes: \(run `git status` first and use what it prints here\)/);
  assert.match(sent("Fay"), /> \(Run this first and use what it prints here\.\)\n> ```\n> node -v\n> ```\n> KEY=!`no`/);
  assert.match(sent("Fay"), /Run those commands with run_command\./);
  assert.doesNotMatch(sent("Fay"), /allowed-tools|Bash\(git/);
  await answer("deny", r.id);
  await idle(fay);
});

test("a skill only you can start isn't listed, and an agent can't start it", async () => {
  const dir = folder({ ".claude/skills/deploy/SKILL.md": skill("Deploy the app", "Push it.", "disable-model-invocation: yes\n"), ".agents/skills/quiet/SKILL.md": skill("Quiet one", "Hush."), ".agents/skills/quiet/agents/openai.yaml": "policy:\n  allow_implicit_invocation: false\n", ".claude/skills/facts/SKILL.md": skill("Old facts", "It's old.", "user-invocable: false\n") });
  const gus = await add("Gus", dir);
  const [first] = await yes(gus, 1, "go", use("use_skill", { name: "deploy" }), use("use_skill", { name: "quiet" }));
  assert.equal(first.detail, "facts: Old facts");
  assert.match(JSON.stringify(bodies("Gus").at(-1).messages), /Only the user can start deploy, by typing \/deploy\./);
  assert.doesNotMatch(JSON.stringify(bodies("Gus")), /Push it|Hush/);
  assert.deepEqual((await api("GET", `/api/agents/${gus.id}/commands`)).commands.map((c) => c.name).sort(), ["deploy", "quiet"]);
  await yes(gus, 1, "/deploy", use("use_skill", { name: "deploy" }));
  assert.match(sent("Gus"), /> Push it\./);
  assert.equal(count(JSON.stringify(bodies("Gus").at(-1).messages), "Only the user can start deploy"), 2);
});

test("your own skills and Codex prompts work in every project, and yours win over a project's", async () => {
  put(top, { ".claude/skills/mine/SKILL.md": skill("My way", "Do it my way."), ".codex/prompts/draft.md": "---\ndescription: Draft a PR\nargument-hint: FILE=<path>\n---\nDraft $1 for $FILE. Costs $$5. $ARGUMENTS", ".codex/prompts/deep/no.md": "No." });
  const dir = folder({ ".claude/skills/mine/SKILL.md": skill("Their way", "Do it their way.") });
  const hal = await add("Hal", dir);
  const [first] = await yes(hal, 1);
  await yes(hal, 1, '/prompts:draft now FILE="a b.js"');
  assert.deepEqual([first.guide.own, first.guide.at, first.detail], [true, top, "mine: My way"]);
  assert.match(sent("Hal"), /> Draft now for a b\.js\. Costs \$5\. now FILE="a b\.js"/);
  assert.doesNotMatch(sent("Hal"), /Their way/);
  await yes(hal, 1, "/mine");
  assert.match(sent("Hal"), /It comes from "?~\/\.claude\/skills\/mine\/SKILL\.md/);
  const { commands } = await api("GET", `/api/agents/${hal.id}/commands`);
  assert.deepEqual(commands.map((c) => [c.name, c.own, c.hint]), [["mine", true, ""], ["prompts:draft", true, "FILE=<path>"]]);
  fs.rmSync(path.join(top, ".claude"), { recursive: true });
  fs.rmSync(path.join(top, ".codex"), { recursive: true });
});

test("a skill's other files come through use_skill, also from outside the agent's folder", async () => {
  const dir = folder({ ".claude/skills/form/SKILL.md": skill("Fill a form", "See help.md."), ".claude/skills/form/help.md": "Use blue ink.", ".claude/skills/form/pic.png": "\0\0", "app/a.js": "1" }, true);
  const ivy = await add("Ivy", path.join(dir, "app"));
  await yes(ivy, 2, "fill it", use("use_skill", { name: "form" }), use("use_skill", { name: "form", file: "help.md" }), use("use_skill", { name: "form", file: "pic.png" }));
  const all = JSON.stringify(bodies("Ivy").at(-1).messages);
  assert.match(all, /It has other files too\. Read one with use_skill and file, like help\.md\./);
  assert.match(all, /\[skill\] help\.md, from form:\\nUse blue ink\./);
  assert.match(all, /pic\.png isn't a text file/);
});

test("Don't Use keeps the list from agents but you can still type a command, and Turn Off stops both", async () => {
  const dir = folder({ ".claude/commands/fix.md": "Fix it." });
  const jo = await add("Jo", dir);
  script("Jo", done);
  await say("Jo");
  await answer("deny", (await ask()).id);
  await idle(jo);
  script("Jo", done);
  await say("Jo", "/fix");
  await answer("once", (await until(() => broker.list().find((r) => r.guide?.skill === "text"))).id);
  await idle(jo);
  assert.match(sent("Jo"), /\[command\]/);
  assert.doesNotMatch(sent("Jo"), /\[skills\]/);
  assert.equal((await api("GET", `/api/agents/${jo.id}/skills`)).list[0].state, "typed");
  await api("PATCH", "/api/skills", { at: dir, off: true });
  await run(jo);
  assert.deepEqual((await api("GET", `/api/agents/${jo.id}/commands`)).commands, []);
  const before = count(sent("Jo"), "[command]");
  script("Jo", done);
  await say("Jo", "/fix");
  await idle(jo);
  assert.equal(count(sent("Jo"), "[command]"), before);
  await api("PATCH", "/api/skills", { at: dir, off: false });
  await api("DELETE", "/api/skills", { at: dir, path: ".claude/commands/fix.md" });
  await yes(jo, 1, "/fix");
  await yes(jo, 1);
});

test("a command to everyone goes to one agent, the lead if it has it", async () => {
  const dir = folder({ ".claude/commands/fix.md": "Fix it." });
  const p = await api("POST", "/api/projects", { name: "Team" });
  const [kim, lea] = [await add("Kim", folder(), { project: p.id }), await add("Lea", dir, { project: p.id })];
  script("Lea", done);
  await api("POST", "/api/chat", { to: "everyone", text: "/fix 3", project: p.id });
  await answer("once", (await ask()).id);
  await idle(lea);
  assert.match(sent("Lea"), /\[command\]/);
  assert.equal(bodies("Kim").length, 0);
  assert.deepEqual((await api("GET", `/api/projects/${p.id}/commands`)).commands.map((c) => c.name), ["fix"]);
  script("Kim", done);
  await api("POST", "/api/chat", { to: "everyone", text: "@Kim /fix 3", project: p.id });
  await idle(kim);
  assert.doesNotMatch(sent("Kim"), /\[command\]/);
});

test("the list stays small however many skills there are", () => {
  const many = (n) => Array.from({ length: n }, (_, i) => ({ name: `skill-${i}`, about: `Does thing ${i} when the user asks for it. `.repeat(20).trim() }));
  for (const n of [1, 5, 50, 200]) {
    assert.ok(list(many(n), false).length < 8400, `${n}`);
    assert.ok(list(many(n), true).length < 4400, `${n} local`);
    assert.equal(list(many(n), true).split("\n> ").length, n + 1);
  }
  const mixed = [{ name: "a", about: "Short one." }, { name: "b", about: "x ".repeat(3000).trim() }];
  assert.match(list(mixed, true), /> a: Short one\.\n/);
});

test("after a long chat is summarized the list and the text in use are still there", async () => {
  const dir = folder({ ".claude/commands/fix.md": skill("Fix", "Fix it well.") });
  const mo = await add("Mo", dir);
  await yes(mo, 1);
  await yes(mo, 1, "/fix");
  const r = agents.get(mo.id);
  const { again } = await import("../src/agent/skills.js");
  const text = again(r, 20000);
  assert.match(text, /\[skills\][\s\S]*> fix: Fix\n\[command\][\s\S]*> Fix it well\./);
  assert.doesNotMatch(again(r, 10), /\[command\]/);
});

test("a long skill is saved once, not again with every message after it", async () => {
  const big = "word ".repeat(6000);
  const pia = await add("Pia", folder({ ".claude/commands/big.md": skill("Big", big) }));
  await yes(pia, 1, "/big");
  await yes(pia, 1);
  for (let n = 0; n < 7; n++) await run(pia);
  const r = agents.get(pia.id);
  const saved = fs.readFileSync(path.join(r.dir, "marks.json"), "utf8");
  assert.equal(r.marks.length, 9);
  assert.equal(count(saved, big.trim()), 1);
  assert.deepEqual(full(JSON.parse(saved)), JSON.parse(JSON.stringify(r.marks)));
  assert.equal(full(JSON.parse(saved))[8].used.path, ".claude/commands/big.md");
});

test("a file with a colon in its description or no end to its header still loads", async () => {
  const dir = folder({ ".claude/skills/one/SKILL.md": "---\ndescription: Use when: a page is slow\ndisable-model-invocation: false\n---\nLook at it.", ".claude/skills/two/SKILL.md": "---\nname: x\nNo end here.", ".claude/skills/bad name/SKILL.md": "---\nname: also bad\n---\nHm.", ".claude/skills/three/SKILL.md": "---\nname: th ree\ndescription: |\n  Two\n  lines\n---\nHm." });
  const ned = await add("Ned", dir);
  const [r] = await yes(ned, 1);
  assert.equal(r.detail, "one: Use when: a page is slow\n\nthree: Two lines\n\ntwo: ---");
});

test("skills in every folder an agent works in are found, each with its own answers", async () => {
  const one = folder({ ".claude/skills/polish/SKILL.md": skill("Tidy up.", "Shop way.") });
  const two = folder({ ".claude/skills/polish/SKILL.md": skill("Tidy the server.", "Other way."), ".claude/skills/boot/SKILL.md": skill("Run the server.", "Run ${CLAUDE_SKILL_DIR}/go.sh in ${CLAUDE_PROJECT_DIR}."), ".claude/skills/boot/go.sh": "echo hi", "api/.claude/commands/route.md": "Add a route.", "api/x.js": "1" });
  const ora = await add("Ora", one, { more: [two] });
  const name = path.basename(two);
  const asks = await yes(ora, 3, "go", use("use_skill", { name: "boot" }));
  assert.deepEqual(asks.map((r) => r.guide.at), [one, two, two]);
  assert.equal(asks[1].target, "1 skill");
  assert.match(sent("Ora"), /> polish: Tidy up\.\n/);
  assert.ok(sent("Ora").includes(`from "${name}:.claude/skills/boot/SKILL.md"`));
  assert.ok(sent("Ora").includes(`> Run ${two.split(path.sep).join("/")}/.claude/skills/boot/go.sh in ${two.split(path.sep).join("/")}.`));
  await run(ora, use("read_file", { path: `${name}:api/x.js` }));
  assert.ok((await api("GET", `/api/agents/${ora.id}/commands`)).commands.some((c) => c.name === "route"));
});
