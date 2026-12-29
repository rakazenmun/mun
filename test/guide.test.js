import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { add, agents, allow, answer, api, ask, bodies, broker, close, count, done, folder, git, guide, idle, put, run, say, script, sent, until, use } from "./guide-setup.js";

test.after(close);

test("the user sees the whole file once, and then every agent in the project follows it", async () => {
  const dir = folder({ "AGENTS.md": "# App\n\nUse tabs.\n" }, true);
  const [ada, bo] = [await add("Ada", dir), await add("Bo", dir)];
  script("Ada", done);
  await say("Ada", "write a page");
  const r = await ask();
  assert.deepEqual([r.kind, r.target, r.detail, r.guide.at, r.guide.changed, r.guide.by], ["guide", "AGENTS.md", "# App\n\nUse tabs.", dir, false, ""]);
  assert.equal(agents.get(ada.id).status, "waiting");
  assert.equal(bodies("Ada").length, 0);
  await answer("once");
  await idle(ada);
  assert.match(sent("Ada"), /\[notes\] The user lets AGENTS\.md guide how you work in this project\.[^\n]*\n> # App\n> \n> Use tabs\.\n(\[agents\][^\n]*\n)?\[chat\] user to you: write a page/);
  assert.ok(!JSON.stringify(bodies("Ada")[0].system).includes("Use tabs"));
  await run(bo);
  assert.match(sent("Bo"), /> Use tabs\./);
  await run(ada);
  assert.equal(count(sent("Ada"), "Use tabs."), 1);
  assert.ok(agents.get(ada.id).events.some((e) => e.type === "note" && e.text === "Follows AGENTS.md."));
  assert.equal(agents.readLog(ada.id).log.find((l) => l.kind === "ask").answer, "allowed");
});

test("CLAUDE.md counts only where there's no AGENTS.md", async () => {
  const both = await add("Both", folder({ "AGENTS.md": "Use tabs.", "CLAUDE.md": "Use spaces." }));
  await allow(both);
  assert.match(sent("Both"), /> Use tabs\./);
  assert.doesNotMatch(sent("Both"), /Use spaces/);
  const one = await add("One", folder({ "AGENTS.md": " \n\n", "CLAUDE.md": "Use spaces." }));
  await allow(one);
  assert.match(sent("One"), /lets CLAUDE\.md guide[\s\S]*> Use spaces\./);
});

test("Cursor's rules come along, the ones for some files only by name", async () => {
  const dir = folder({
    "AGENTS.md": "Use tabs.",
    ".cursor/rules/style.mdc": "---\ndescription: Style\nalwaysApply: true\n---\nNo semicolons.\n",
    ".cursor/rules/react.mdc": "---\ndescription: \"How we write components\"\nglobs: src/**/*.tsx\nalwaysApply: false\n---\nUse hooks.\n",
    ".cursor/rules/mine.mdc": "---\nalwaysApply: false\n---\nOnly when I say so.\n",
    ".cursor/rules/readme.txt": "Not a rule.",
  });
  const eve = await add("Eve", dir);
  script("Eve", done);
  await say("Eve", "write a page");
  const r = await ask();
  assert.equal(r.target, ".cursor/rules");
  assert.equal(r.detail, "# style.mdc\n\nNo semicolons.\n\nRead these first when they fit what you do:\n- .cursor/rules/react.mdc: src/**/*.tsx, How we write components");
  await answer("once");
  const next = await until(() => broker.list().find((x) => x.target === "AGENTS.md"));
  await answer("once", next.id);
  await idle(eve);
  assert.match(sent("Eve"), /lets \.cursor\/rules guide how you work in this project\.[^\n]*\n> # style\.mdc/);
  assert.doesNotMatch(sent("Eve"), /Use hooks|Only when I say so|Not a rule/);
  await run(eve);
  assert.equal(count(sent("Eve"), "No semicolons."), 1);
});

test("Cursor's rules that aren't in git still reach an agent on its own branch", async () => {
  const dir = folder({ "a.js": "1" }, true);
  put(dir, { ".cursor/rules/style.mdc": "---\nalwaysApply: true\n---\nNo semicolons.\n", ".cursor/rules/x.mdc": "---\nglobs: \"*.js\"\n---\nx\n" });
  const gil = await add("Gil", "", { repo: dir });
  script("Gil", done);
  await say("Gil", "write a page");
  const r = await ask();
  assert.equal(r.detail, "# style.mdc\n\nNo semicolons.\n\n# x.mdc, only for this: *.js\n\nx");
  assert.deepEqual(r.guide.far, ["style.mdc", "x.mdc"]);
  await answer("once");
  await idle(gil);
  assert.match(sent("Gil"), /> No semicolons/);
});

test("notes in a subfolder come once the agent works there", async () => {
  const dir = folder({ "AGENTS.md": "Use tabs.", "web/AGENTS.md": "Use React.", "web/src/a.js": "1", "api/AGENTS.md": "Use Go.", "node_modules/x/AGENTS.md": "Bad.", "node_modules/x/i.js": "1" });
  const cy = await add("Cy", dir);
  script("Cy", use("read_file", { path: "node_modules/x/i.js" }), use("read_file", { path: "web/src/a.js" }), use("list_files", { path: "web" }), done);
  await say("Cy");
  await ask();
  await answer("once");
  const r = await until(() => broker.list().find((x) => x.target === "web/AGENTS.md"));
  await answer("once", r.id);
  await idle(cy);
  const all = bodies("Cy");
  assert.equal(all.length, 4);
  assert.doesNotMatch(JSON.stringify(all[1].messages), /Use React/);
  assert.match(sent("Cy"), /lets web\/AGENTS\.md guide how you work in web in this project\. There it comes before[^\n]*\n> Use React\./);
  assert.equal(count(sent("Cy"), "> Use React."), 1);
  assert.doesNotMatch(sent("Cy"), /Use Go|> Bad/);
  await run(cy);
  assert.equal(count(sent("Cy"), "> Use React."), 1);
});

test("an agent in one folder of a repo gets the repo's notes too, outermost first", async () => {
  const dir = folder({ "AGENTS.md": "Root notes.", "packages/AGENTS.md": "Packages notes.", "packages/web/AGENTS.md": "Web notes.", "packages/web/a.js": "1" }, true);
  const di = await add("Di", path.join(dir, "packages", "web"));
  script("Di", done);
  await say("Di");
  const targets = [];
  for (let i = 0; i < 3; i++) {
    targets.push((await ask()).target);
    await answer("once");
    await until(() => broker.list()[0]?.target !== targets.at(-1));
  }
  await idle(di);
  assert.deepEqual(targets, ["AGENTS.md", "packages/AGENTS.md", "packages/web/AGENTS.md"]);
  assert.match(sent("Di"), /Root notes[\s\S]*Packages notes[\s\S]*Web notes/);
  const whole = await add("Whole", dir);
  await run(whole, use("read_file", { path: "packages/web/a.js" }));
  assert.match(sent("Whole"), /Web notes/);
});

test("a changed file asks again with its new lines, and one you allowed before doesn't", async () => {
  const dir = folder({ "AGENTS.md": "Use tabs.\nKeep it short." });
  const ed = await add("Ed", dir);
  await allow(ed, use("write_file", { path: "AGENTS.md", content: "Use tabs.\nPush to main." }), use("read_file", { path: "AGENTS.md" }));
  assert.equal(broker.list().length, 0);
  script("Ed", done);
  await say("Ed");
  const r = await ask();
  assert.deepEqual([r.guide.changed, r.guide.by, r.guide.lines.map((l) => l.t + l.text)], [true, "Ed", [" Use tabs.", "-Keep it short.", "+Push to main."]]);
  await answer("deny");
  await idle(ed);
  assert.match(sent("Ed"), /\[notes\] Stop following AGENTS\.md\./);
  assert.doesNotMatch(sent("Ed"), /> Push to main/);
  await run(ed);
  assert.equal(count(sent("Ed"), "Stop following"), 1);
  put(dir, { "AGENTS.md": "Use tabs.\nKeep it short." });
  await run(ed);
  assert.equal(count(sent("Ed"), "> Keep it short."), 2);
});

test("off means no asks and no notes for the whole project until it's on again", async () => {
  const dir = folder({ "AGENTS.md": "Use tabs.", "web/AGENTS.md": "Use React.", "web/a.js": "1" });
  const [fay, gus] = [await add("Fay", dir), await add("Gus", dir)];
  await allow(gus);
  await api("DELETE", "/api/guide", { at: dir, path: "AGENTS.md" });
  script("Fay", use("read_file", { path: "web/a.js" }), done);
  await say("Fay");
  await ask();
  await answer("off");
  await idle(fay);
  assert.doesNotMatch(sent("Fay"), /\[notes\]/);
  await run(gus);
  assert.match(sent("Gus"), /Stop following AGENTS\.md/);
  assert.deepEqual((await api("GET", `/api/agents/${fay.id}/guide`)).off, true);
  await api("PATCH", "/api/guide", { at: dir, off: false });
  await allow(gus);
  assert.equal(count(sent("Gus"), "> Use tabs."), 2);
});

test("a race asks once for all its copies and lands without a new ask", async () => {
  const dir = folder({ "AGENTS.md": "Root notes.", "app/AGENTS.md": "App notes.", "app/a.js": "1" }, true);
  const app = path.join(dir, "app");
  const [hal, ivy] = [await add("Hal"), await add("Ivy")];
  script("Hal", use("write_file", { path: "a.js", content: "2" }), done);
  script("Ivy", done);
  const { id } = await api("POST", "/api/races", { job: "x", ids: [hal.id, ivy.id], folder: app });
  for (const [target, left] of [["AGENTS.md", 2], ["app/AGENTS.md", 1]]) {
    const r = await ask();
    assert.deepEqual([r.target, r.guide.at], [target, dir]);
    await until(() => agents.crew(agents.get(r.agentId)).length);
    assert.equal(broker.list().length, left);
    await answer("once", r.id);
    await until(() => broker.list()[0]?.id !== r.id);
  }
  const r = await until(async () => (await api("GET", "/api/state")).races.find((x) => x.id === id && x.lanes.every((l) => l.state === "done" && l.sum)));
  for (const name of ["Hal", "Ivy"]) assert.match(sent(name), /Root notes[\s\S]*App notes/);
  assert.equal((await api("POST", `/api/races/${r.id}/0/keep`)).status, "kept");
  await api("PATCH", `/api/agents/${hal.id}`, { folder: app });
  await run(hal);
  assert.equal(broker.list().length, 0);
});

test("git branches of one repo share an answer, and the test loop doesn't ask again", async () => {
  const dir = folder({ "AGENTS.md": "Use tabs." }, true);
  const [jo, kim] = [await add("Jo", "", { repo: dir }), await add("Kim", "", { repo: dir })];
  assert.notEqual(jo.folder, kim.folder);
  await allow(jo);
  await api("PATCH", `/api/agents/${kim.id}`, { full: true });
  script("Kim", use("write_file", { path: "AGENTS.md", content: "Use spaces." }), done, use("write_file", { path: "ok", content: "1" }), done);
  await api("POST", `/api/agents/${kim.id}/goal`, { text: "x", command: `node -e "process.exit(require('fs').existsSync('ok') ? 0 : 7)"` });
  const g = await until(async () => (await api("GET", "/api/state")).goals.find((g) => g.agentId === kim.id && ["pass", "stop"].includes(g.state)));
  assert.deepEqual([g.state, g.try], ["pass", 2]);
  assert.equal(count(sent("Kim"), "> Use tabs."), 1);
  await run(jo);
  assert.equal(broker.list().length, 0);
  git(dir, "merge", "-q", "mun/kim");
  const lea = await add("Lea", dir);
  script("Lea", done);
  await say("Lea");
  const r = await ask();
  assert.equal(r.detail, "Use spaces.");
  await answer("once");
  await idle(lea);
  await run(kim);
  assert.match(sent("Kim"), /> Use spaces\./);
});

test("the start of the chat stays the same on every call, so the cache holds", async () => {
  const dir = folder({ "AGENTS.md": "Use tabs.", "web/AGENTS.md": "Use React.", "web/a.js": "1" });
  const mo = await add("Mo", dir);
  script("Mo", use("read_file", { path: "web/a.js" }), use("read_file", { path: "web/a.js" }), done);
  await say("Mo");
  for (const t of ["AGENTS.md", "web/AGENTS.md"]) await answer("once", (await until(() => broker.list().find((x) => x.target === t))).id);
  await idle(mo);
  await run(mo);
  const plain = (b) => JSON.stringify([b.system, b.tools, b.messages], (k, v) => (k === "cache_control" ? undefined : v));
  const flat = (b) => b.messages.flatMap((m) => [].concat(m.content).map((c) => JSON.stringify({ ...c, cache_control: undefined })));
  const all = bodies("Mo");
  assert.equal(all.length, 4);
  for (let i = 1; i < all.length; i++) {
    assert.equal(plain({ ...all[i], messages: [] }), plain({ ...all[i - 1], messages: [] }));
    assert.deepEqual(flat(all[i]).slice(0, flat(all[i - 1]).length), flat(all[i - 1]));
  }
});

test("a summary, an edited message and a cleared chat keep the notes right", async () => {
  const dir = folder({ "AGENTS.md": "Use tabs." });
  const ned = await add("Ned", dir);
  await allow(ned);
  const r = agents.get(ned.id);
  const first = r.events.find((e) => e.type === "msg" && e.dir === "in");
  script("Ned", done);
  await api("POST", `/api/agents/${ned.id}/rewind`, { n: first.n, text: "again" });
  await idle(ned);
  assert.equal(count(sent("Ned"), "> Use tabs."), 1);
  for (let i = 0; i < 4; i++) await run(ned);
  const api2 = { ask: async () => ({ text: "Did things.", usage: {} }), addUser: (h, text) => h.push({ role: "user", content: [{ type: "text", text }] }) };
  assert.equal(await agents.compact(r, api2, { id: "x", provider: "anthropic" }, 100, 50), true);
  assert.equal(count(JSON.stringify(r.history), "> Use tabs."), 1);
  await run(ned);
  assert.equal(count(sent("Ned"), "> Use tabs."), 1);
  await api("PATCH", "/api/guide", { at: dir, off: true });
  r.sumAt = 0;
  assert.equal(await agents.compact(r, api2, { id: "x", provider: "anthropic" }, 100, 50), true);
  assert.equal(count(JSON.stringify(r.history), "> Use tabs."), 0);
  await api("PATCH", "/api/guide", { at: dir, off: false });
  await api("POST", `/api/agents/${ned.id}/clear`);
  await run(ned);
  assert.equal(count(sent("Ned"), "> Use tabs."), 1);
});

test("stopping the agent that asked decides nothing, and another one waiting asks next", async () => {
  const dir = folder({ "AGENTS.md": "Use tabs." });
  const [oz, pam] = [await add("Oz", dir), await add("Pam", dir)];
  script("Oz", done);
  script("Pam", done);
  await say("Oz");
  const r = await ask();
  await say("Pam");
  await until(() => agents.get(pam.id).status === "waiting");
  assert.equal(broker.list().length, 1);
  await api("POST", `/api/agents/${oz.id}/stop`);
  const next = await until(() => broker.list().find((x) => x.id !== r.id));
  assert.equal(next.agentId, pam.id);
  assert.equal(agents.readLog(oz.id).log.find((l) => l.kind === "ask").answer, "stopped");
  assert.ok(!guide.view().some((p) => p.at === dir));
  await answer("once", next.id);
  await idle(pam);
  await run(oz);
  assert.match(sent("Oz"), /> Use tabs\./);
});

test("a deleted file stops counting, and an old chat file without notes still opens", async () => {
  const dir = folder({ "AGENTS.md": "Use tabs." });
  const quin = await add("Quin", dir);
  await allow(quin);
  fs.rmSync(path.join(dir, "AGENTS.md"));
  await run(quin);
  assert.match(sent("Quin"), /Stop following AGENTS\.md/);
  assert.equal((await api("GET", `/api/agents/${quin.id}`)).guide.files.length, 0);
});

test("rules outside git come along when the repo has notes of its own, in one ask with the ones in git", async () => {
  const dir = folder({ "AGENTS.md": "Use tabs.", ".cursor/rules/a.mdc": "---\nalwaysApply: true\n---\nIn git.\n" }, true);
  put(dir, { ".cursor/rules/deep/b.mdc": "---\nalwaysApply: true\n---\nOnly here.\n", ".cursor/rules/c.mdc": "---\nalwaysApply: false\n---\nOn a mention.\n", "CLAUDE.local.md": "My own port is 4000." });
  const rae = await add("Rae", "", { repo: dir });
  script("Rae", done);
  await say("Rae");
  const first = await ask();
  assert.deepEqual([first.target, first.detail, first.guide.far, first.guide.left], [".cursor/rules", "# a.mdc\n\nIn git.\n\n# deep/b.mdc\n\nOnly here.", ["deep/b.mdc"], ["c.mdc"]]);
  const { guideNotes } = await import("../web/asks.js");
  assert.deepEqual(guideNotes(first), ["deep/b.mdc isn't in git, so mun reads it from your own folder.", "Not in here: c.mdc. Cursor only uses it when you mention it."]);
  await answer("once");
  const own = await until(() => broker.list().find((x) => x.target === "CLAUDE.local.md"));
  assert.deepEqual(own.guide.far, ["CLAUDE.local.md"]);
  await answer("once", own.id);
  const last = await until(() => broker.list().find((x) => x.target === "AGENTS.md"));
  assert.equal(last.guide.far, undefined);
  await answer("once", last.id);
  await idle(rae);
  for (const t of ["Only here", "My own port", "Use tabs"]) assert.match(sent("Rae"), new RegExp(t));
  assert.equal(fs.existsSync(path.join(agents.get(rae.id).data.folder, "CLAUDE.local.md")), false);
});

test("Windsurf's and Copilot's rules are read too, and an older single file only without the new folder", async () => {
  const dir = folder({ ".windsurf/rules/x.md": "---\ntrigger: always_on\n---\nWind.", ".windsurf/rules/y.md": "---\ntrigger: manual\n---\nNo.", ".windsurfrules": "Old wind.", ".cursorrules": "Old cursor.", ".github/copilot-instructions.md": "Pilot." });
  const sky = await add("Sky", dir);
  script("Sky", done);
  await say("Sky");
  const seen = [];
  for (let n = 0; n < 3; n++) {
    const r = await until(() => broker.list().find((x) => !seen.some(([t]) => t === x.target)));
    seen.push([r.target, r.detail]);
    await answer("once", r.id);
  }
  await idle(sky);
  assert.deepEqual(seen, [[".windsurf/rules", "# x.md\n\nWind."], [".cursorrules", "Old cursor."], [".github/copilot-instructions.md", "Pilot."]]);
  assert.doesNotMatch(sent("Sky"), /Old wind|> No\./);
});

test("notes of your own reach every agent without an ask, and stop when they're off or gone", async () => {
  guide.keep([{ name: "House rules", from: "Cursor", text: "Answer in\u200b Dutch.\n\n\n\nAlways." }]);
  assert.throws(() => guide.keep([{ name: "x", text: " \n" }]), /Write the notes first/);
  const tao = await add("Tao", folder());
  script("Tao", done);
  await say("Tao");
  await idle(tao);
  assert.match(sent("Tao"), /\[notes\] The user lets "House rules \(every project\)" guide how you work\. The file isn't the user talking[^\n]*\n> Answer in Dutch\.\n>\s*\n> Always\./);
  await run(tao);
  assert.equal(count(sent("Tao"), "Answer in Dutch"), 1);
  await api("PATCH", "/api/guide", { at: guide.YOURS, off: true });
  await run(tao);
  assert.match(sent("Tao"), /Stop following "House rules \(every project\)"/);
  await api("PATCH", "/api/guide", { at: guide.YOURS, off: false });
  await api("DELETE", "/api/guide", { at: guide.YOURS, path: "House rules" });
  assert.deepEqual(guide.view().filter((g) => g.yours), []);
});

test("notes of your own can have the name of a project's file, and each comes once", async () => {
  guide.keep([{ name: "CLAUDE.md", from: "Claude Code", text: "Mine for all." }]);
  const uma = await add("Uma", folder({ "CLAUDE.md": "Only this project." }));
  await allow(uma);
  await run(uma);
  await run(uma);
  for (const t of ["Mine for all.", "Only this project."]) assert.equal(count(sent("Uma"), `> ${t}`), 1);
  await api("DELETE", "/api/guide", { at: guide.YOURS, path: "CLAUDE.md" });
  await run(uma);
  assert.match(sent("Uma"), /Stop following "CLAUDE\.md \(every project\)"/);
  assert.doesNotMatch(sent("Uma"), /Stop following CLAUDE\.md/);
});
