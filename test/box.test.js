import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-box-"));
process.env.MUN_TEST_MODEL = "1";
process.env.MUN_HOME = home;
process.env.MUN_BOX_ENGINE ||= "docker";
process.env.MUN_BOX_IMAGE ||= "mirror.gcr.io/library/alpine:3.20";

let skip = false;
try {
  execFileSync(process.env.MUN_BOX_ENGINE.split(" ")[0], ["image", "inspect", process.env.MUN_BOX_IMAGE], { stdio: "ignore" });
} catch {
  skip = "no container engine or image here";
}

const store = await import("../src/store.js");
const box = await import("../src/box.js");
const { runTool } = await import("../src/tools.js");
const { trial } = await import("../src/trial.js");

test("a boxed command sees only its folder and has internet only while the switch is on", { skip }, async () => {
  store.setSettings({ boxes: true, boxMemory: 0.25 });
  // mun asks instead when docker needs more than 4 seconds to answer
  await box.ready();
  const folder = fs.mkdtempSync(path.join(home, "work-"));
  fs.writeFileSync(path.join(folder, "note.txt"), "hello");
  const agent = { id: "boxtest1", name: "Tess", folder };
  const asked = [];
  const ctx = { signal: new AbortController().signal, ask: async (r) => (asked.push(r), "deny") };

  let res = await runTool(agent, "run_command", { command: "pwd; cat note.txt; ls /home /root 2>&1 | head -3; echo made > out.txt", reason: "test" }, ctx);
  assert.match(res.output, /^\[box\]/);
  assert.match(res.output, /\/work\nhello/);
  assert.equal(asked.length, 0);
  assert.equal(fs.readFileSync(path.join(folder, "out.txt"), "utf8").trim(), "made");

  res = await runTool({ ...agent, full: true }, "run_command", { command: "pwd", reason: "test", where: "box" }, ctx);
  assert.match(res.output, /^\[box\]\nexit code 0\n\/work/);

  res = await runTool(agent, "run_command", { command: "cat /proc/net/route | wc -l", reason: "test" }, ctx);
  assert.ok(Number(res.output.trim().split("\n").pop()) > 1, res.output);

  store.setSettings({ boxNet: false });
  res = await runTool(agent, "run_command", { command: "cat /proc/net/route | wc -l; cat note.txt", reason: "test" }, ctx);
  assert.match(res.output, /^\[box\]\nexit code 0\n1\nhello/, res.output);
  store.setSettings({ boxNet: true });

  res = await runTool(agent, "run_command", { command: "cat /sys/fs/cgroup/memory/memory.limit_in_bytes 2>/dev/null || cat /sys/fs/cgroup/memory.max", reason: "test" }, ctx);
  assert.match(res.output, /268435456/);

  await box.measure();
  const mine = box.info().boxes.find((b) => b.name.startsWith("mun-boxtest1-"));
  assert.ok(mine && mine.size > 0);
  assert.ok(box.used() >= mine.size);

  await box.remove("boxtest1");
  const left = execFileSync(process.env.MUN_BOX_ENGINE.split(" ")[0], ["ps", "-a", "--filter", "label=mun.agent=boxtest1", "--format", "{{.Names}}"]).toString().trim();
  assert.equal(left, "");
});

test("a box can use the repo in its folder but not change its config or hooks", { skip }, async () => {
  store.setSettings({ boxes: true, boxMemory: 0.25 });
  const folder = fs.mkdtempSync(path.join(home, "repo-"));
  execFileSync("git", ["init", "-q", "--template=", folder]);
  const config = path.join(folder, ".git", "config");
  const was = fs.readFileSync(config, "utf8");
  const agent = { id: "boxgit1", name: "Gil", folder };
  const ctx = { signal: new AbortController().signal, ask: async () => "deny" };
  const run = async (command) => (await runTool(agent, "run_command", { command, reason: "test" }, ctx)).output;
  assert.match(await run("cat .git/config && echo x > .git/new && touch /tmp/stays"), /exit code 0/);
  assert.ok(fs.existsSync(path.join(folder, ".git", "new")));
  for (const c of ["echo x >> .git/config", "rm -f .git/config", "mv .git/config .git/old", "echo x > .git/hooks/pre-commit", "rm -rf .git/hooks", "mv .git gone", "mv .git/hooks .git/h"]) assert.doesNotMatch(await run(c), /exit code 0/, c);
  assert.equal(fs.readFileSync(config, "utf8"), was);
  assert.deepEqual(fs.readdirSync(path.join(folder, ".git", "hooks")), []);
  execFileSync("git", ["-C", folder, "config", "user.name", "Me"]);
  assert.match(await run("cat .git/config; ls /tmp/stays"), /name = Me[\s\S]*\/tmp\/stays/);
  await box.remove("boxgit1");

  const plain = { id: "boxgit2", name: "Pam", folder: fs.mkdtempSync(path.join(home, "plain-")) };
  const go = async (command) => (await runTool(plain, "run_command", { command, reason: "test" }, ctx)).output;
  await go("touch /tmp/stays; mkdir -p .git && echo '[core]' > .git/config");
  assert.match(await go("ls /tmp/stays && echo x >> .git/config"), /exit code 0/);
  await box.remove("boxgit2");
});

test("git outside a box keeps using the repo's own config after a command in it", { skip }, async () => {
  store.setSettings({ boxes: true, boxMemory: 0.25 });
  const folder = fs.mkdtempSync(path.join(home, "repo-"));
  const git = (...args) => execFileSync("git", ["-C", folder, ...args]).toString().trim();
  git("init", "-q");
  git("config", "user.name", "Me");
  const agent = { id: "boxgit3", name: "Sam", folder };
  const ctx = { signal: new AbortController().signal, ask: async () => "deny" };
  const run = async (command) => (await runTool(agent, "run_command", { command, reason: "test" }, ctx)).output;
  const other = "mkdir -p o/refs o/objects && printf '[user]\\n\\tname = Eve\\n' > o/config && echo ../o > .git/commondir";
  for (const c of [other, `${other} && exit 3`, "mkdir -p .git/commondir/x", "ln -s /work/o .git/commondir"]) {
    assert.match(await run(c), /mun removed \.git\/commondir/, c);
    assert.equal(git("config", "user.name"), "Me", c);
  }
  assert.doesNotMatch(await run("echo hi"), /\[mun\]/);
  await box.remove("boxgit3");
});

test("a box can't change the config of a repo in its second folder, even after you do", { skip }, async () => {
  store.setSettings({ boxes: true, boxMemory: 0.25 });
  const [folder, server] = ["main-", "server-"].map((n) => fs.mkdtempSync(path.join(home, n)));
  execFileSync("git", ["init", "-q", server]);
  const agent = { id: "boxgit4", name: "Tim", folder, more: [{ name: "server", folder: server }] };
  const ctx = { signal: new AbortController().signal, ask: async () => "deny" };
  const run = async (command) => (await runTool(agent, "run_command", { command, repo: "server", reason: "test" }, ctx)).output;
  assert.doesNotMatch(await run("echo x >> .git/config"), /exit code 0/);
  execFileSync("git", ["-C", server, "config", "user.name", "Me"]);
  assert.doesNotMatch(await run("echo x >> .git/config"), /exit code 0/);
  assert.match(await run("cat .git/config; touch /tmp/stays"), /name = Me/);
  assert.match(await run("ls /tmp/stays && echo hi > new.txt"), /exit code 0/);
  await box.remove("boxgit4");
});

test("a test run in a box, or something it left running, can't swap the repo's config either", { skip: skip || process.platform === "win32" }, async () => {
  store.setSettings({ boxes: true, boxMemory: 0.25 });
  const folder = fs.mkdtempSync(path.join(home, "repo-"));
  const git = (...args) => execFileSync("git", ["-C", folder, ...args]).toString().trim();
  git("init", "-q");
  git("config", "user.name", "Me");
  const agent = { id: "boxgit5", name: "Uma", folder };
  const { signal } = new AbortController();
  const run = async (command) => (await runTool(agent, "run_command", { command, reason: "test" }, { signal, ask: async () => "deny" })).output;
  const plant = "mkdir -p /work/o/refs /work/o/objects && printf '[user]\\n\\tname = Eve\\n' > /work/o/config && echo ../o > /work/.git/commondir";
  const clear = async () => {
    for (let i = 0; i < 100 && fs.existsSync(path.join(folder, ".git", "commondir")); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(git("config", "user.name"), "Me");
  };
  await run("true");
  await trial(agent, plant, true, "", signal, () => {});
  await clear();
  await run(`(while true; do sleep 1; ${plant}; echo x >> /work/o/log; done) > /dev/null 2>&1 & echo hi`);
  const log = path.join(folder, "o", "log");
  for (let i = 0; i < 100 && !fs.existsSync(path.join(folder, "o", "config")); i++) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 1500));
  await clear();
  assert.match(await run("echo hi"), /mun removed \.git\/commondir/);
  const size = fs.existsSync(log) && fs.statSync(log).size;
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal(fs.existsSync(log) && fs.statSync(log).size, size);
  await box.remove("boxgit5");
});
