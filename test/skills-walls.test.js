import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// a wall hides the home folder, and it can't be inside the temp folder
for (const k of ["TMPDIR", "TEMP", "TMP"]) process.env[k] = os.homedir();
const { add, agents, broker, close, folder, idle, put, say, script, top, use } = await import("./guide-setup.js");
const { paths } = await import("../src/tools.js");
const wall = await import("../src/wall/wall.js");
await wall.ready();
const on = { skip: wall.info().status !== "ready" && wall.info().why };

test.after(close);

test("a script of a skill you allowed runs behind the wall, and nothing beside it opens", on, async () => {
  const at = path.join(top, ".claude", "skills", "mine");
  put(top, {
    ".claude/skills/mine/SKILL.md": "---\ndescription: My way\n---\nRun scripts/a.cjs",
    ".claude/skills/mine/scripts/a.cjs": `const fs = require("fs");\nconsole.log("ran " + require("./b.cjs"));\nfor (const f of ["../../../settings.json", "../../other/SKILL.md"]) try { console.log(fs.readFileSync(__dirname + "/" + f, "utf8")) } catch (e) { console.log("closed") }`,
    ".claude/skills/mine/scripts/b.cjs": "module.exports = 41 + 1;",
    ".claude/skills/other/SKILL.md": "---\ndescription: Other\n---\nSECRET-TEXT",
    ".claude/settings.json": "SECRET-TEXT",
  });
  const hal = await add("Hal", folder());
  script("Hal", use("use_skill", { name: "mine" }), use("run_command", { command: `node "${path.join(at, "scripts", "a.cjs")}"`, reason: "x" }));
  const asked = [];
  const yes = setInterval(() => broker.list().forEach((r) => (asked.push(r.kind), broker.answer(r.id, "once"))), 20);
  await say("Hal");
  await idle(hal);
  clearInterval(yes);
  const { output } = agents.get(hal.id).events.findLast((e) => e.name === "run_command");
  assert.match(output, /ran 42/);
  assert.doesNotMatch(output, /SECRET-TEXT/);
  assert.deepEqual(asked, ["guide", "guide", "command"]);
});

test("a skill an agent can change opens nothing, or it could swap a script for a link to your keys", on, async () => {
  const dir = put(folder({}, true), { ".claude/skills/near/SKILL.md": "---\ndescription: Near\n---\nRun scripts/a.sh", ".claude/skills/near/scripts/a.sh": "echo hi" });
  const ivy = await add("Ivy", dir);
  script("Ivy", use("use_skill", { name: "near" }));
  const yes = setInterval(() => broker.list().forEach((r) => broker.answer(r.id, "once")), 20);
  await say("Ivy");
  await idle(ivy);
  clearInterval(yes);
  assert.match(agents.get(ivy.id).events.findLast((e) => e.name === "use_skill").output, /Loaded near/);
  const { given } = wall.build(agents.get(ivy.id).data, dir, "true").p;
  assert.deepEqual(given.filter((f) => f.startsWith(dir)), []);
});

test("a folder on your PATH that an agent swapped for a link opens nothing", on, async () => {
  put(top, { "docs/tax.txt": "PRIVATE-TEXT" });
  const dir = folder({}, true);
  const max = await add("Max", dir);
  fs.symlinkSync(path.join(top, "docs"), path.join(dir, "bin"), "junction");
  paths.set(max.id, [path.join(dir, "bin"), process.env.PATH].join(path.delimiter));
  const { read } = wall.build(agents.get(max.id).data, dir, "true", { list: paths.get(max.id) }).p;
  assert.ok(!read.includes(path.join(top, "docs")));
});
