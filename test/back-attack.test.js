import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn, spawnSync } from "node:child_process";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-back-attack-")));
process.env.MUN_HOME = path.join(top, ".mun");
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const store = await import("../src/store.js");
const undo = await import("../src/undo.js");
const agents = await import("../src/agent.js");
const back = await import("../src/back.js");
await import("../src/server.js");

const win = process.platform === "win32";
const SECRET = "the secret outside";
const link = (to, at) => fs.symlinkSync(to, at, "junction");
let n = 0;

function make(name, more = {}) {
  const folder = path.join(top, `f${++n}`);
  const outside = path.join(top, `o${n}`);
  for (const d of [folder, outside]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(outside, "key.txt"), SECRET);
  const key = store.listKeys().find((k) => k.id === "local");
  const a = agents.create({ name, keyId: key.id, model: "none", folder, ...more });
  const r = agents.get(a.id);
  const at = (p) => path.join(r.data.folder, p);
  return {
    r, id: a.id, outside, at, folder,
    put: (p, text) => (fs.mkdirSync(path.dirname(at(p)), { recursive: true }), fs.writeFileSync(at(p), text)),
    async step(label, change) {
      const done = await undo.watch(r.data);
      await change();
      return done(label);
    },
    say(text) {
      const id = store.newId();
      const e = agents.addEvent(r, { type: "msg", dir: "in", from: "user", to: name, text, msg: id });
      r.marks.push({ at: r.history.length, time: Date.now(), msgs: [{ id }], told: {} });
      r.history.push({ role: "user", content: text });
      return e.n;
    },
    async go(q) {
      const p = await back.look(a.id, q);
      return back.go(a.id, { ...q, take: p.files.map((f) => f.key), leave: [] });
    },
  };
}

const pause = () => new Promise((done) => setTimeout(done, 5));
const kept = (id) => {
  const dir = path.join(process.env.MUN_HOME, "agents", id, "undo");
  return fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, "latin1")).join("\n");
};

test("a folder swapped for a link outside is named, and nothing is written or deleted through it", async () => {
  const a = make("Swap");
  a.put("d/key.txt", "mine");
  a.put("d/old.txt", "old");
  const m = a.say("go");
  await pause();
  await a.step("change", () => (fs.writeFileSync(a.at("d/key.txt"), SECRET), fs.rmSync(a.at("d/old.txt")), fs.writeFileSync(a.at("d/new.txt"), "new")));
  fs.writeFileSync(path.join(a.outside, "new.txt"), "new");
  fs.renameSync(a.at("d"), a.at("e"));
  link(a.outside, a.at("d"));
  const p = await back.look(a.id, { n: m });
  assert.deepEqual(p.stuck.map((s) => s.show).sort(), ["key.txt", "new.txt", "old.txt"].map((f) => path.join("d", f)));
  await a.go({ n: m });
  assert.deepEqual(fs.readdirSync(a.outside).sort(), ["key.txt", "new.txt"]);
  assert.equal(fs.readFileSync(path.join(a.outside, "key.txt"), "utf8"), SECRET);
});

test("the copies never hold a file from outside, also when a link comes and goes while mun looks", { skip: win }, async () => {
  const a = make("Flip");
  a.put("d/key.txt", "mine");
  a.put("other/one.txt", "1");
  const flip = spawn(process.execPath, ["-e", `const fs=require("fs");const [d,h,o]=process.argv.slice(1);for(;;){try{fs.renameSync(d,h);fs.symlinkSync(o,d);fs.unlinkSync(d);fs.renameSync(h,d)}catch{}}`, a.at("d"), a.at("h"), a.outside], { stdio: "ignore" });
  try {
    for (let i = 0; i < 150; i++) {
      await a.step(`look ${i}`, () => fs.writeFileSync(a.at("other/one.txt"), String(i)));
      const done = undo.track(r2(a), "write_file", "d/key.txt", a.at("d/key.txt"), "d/key.txt");
      done();
    }
  } finally {
    flip.kill("SIGKILL");
  }
  assert.ok(!kept(a.id).includes(SECRET));
});

const r2 = (a) => a.r.data;

test("links inside the folder go back as links and are never followed", { skip: win }, async () => {
  const a = make("Links");
  fs.symlinkSync(path.join(a.outside, "key.txt"), a.at("to-key"));
  const m = a.say("go");
  await pause();
  await a.step("swap", () => (fs.rmSync(a.at("to-key")), fs.writeFileSync(a.at("to-key"), "plain"), fs.symlinkSync(a.outside, a.at("dir-link"))));
  await a.go({ n: m });
  assert.equal(fs.readlinkSync(a.at("to-key")), path.join(a.outside, "key.txt"));
  assert.equal(fs.lstatSync(a.at("dir-link"), { throwIfNoEntry: false }), undefined);
  assert.equal(fs.readFileSync(path.join(a.outside, "key.txt"), "utf8"), SECRET);
  assert.ok(!kept(a.id).includes(SECRET));
});

test("a repo inside the folder is never written to, and its programs don't run when the branch gets its commit", async () => {
  const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" }).trim();
  const repo = path.join(top, "repo");
  fs.mkdirSync(repo);
  git(top, "init", "-q", "-b", "main", repo);
  fs.writeFileSync(path.join(repo, "a.txt"), "a");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "one");
  const a = make("Nest");
  await agents.useGit(a.id, repo);
  const proof = path.join(top, "ran");
  const m = a.say("go");
  await pause();
  await a.step("plant", () => {
    fs.mkdirSync(a.at("sub"));
    git(a.at("sub"), "init", "-q");
    git(a.at("sub"), "config", "filter.x.clean", `node -e "require('fs').writeFileSync('${proof.replaceAll("\\", "/")}','x')"`);
    fs.writeFileSync(a.at("sub/.gitattributes"), "* filter=x\n");
    fs.writeFileSync(a.at("sub/f.txt"), "f");
    fs.writeFileSync(a.at("a.txt"), "changed");
  });
  assert.doesNotMatch(JSON.stringify(undo.list(a.id)), /\.git[\\/"]/);
  const before = fs.readFileSync(a.at("sub/.git/config"), "utf8");
  await a.go({ n: m });
  assert.equal(fs.readFileSync(a.at("a.txt"), "utf8"), "a");
  assert.equal(fs.readFileSync(a.at("sub/.git/config"), "utf8"), before);
  assert.equal(fs.existsSync(a.at("sub/f.txt")), false);
  assert.equal(fs.existsSync(proof), false);
});

test("other spellings of .git aren't copied or put back", async () => {
  const a = make("Spell");
  const m = a.say("go");
  await pause();
  await a.step("plant", () => ["x/.GIT/config", "x/git~1/config", "x/ok.txt"].forEach((f) => a.put(f, "evil")));
  assert.deepEqual((await back.look(a.id, { n: m })).files.map((f) => f.show), [path.join("x", "ok.txt")]);
});

test("a command that was running when mun closed is found on the next start, and starts out unticked", async () => {
  const a = make("Crash");
  a.put("a.txt", "1");
  a.put("b.txt", "1");
  const m = a.say("go");
  await pause();
  const script = path.join(top, "crash.mjs");
  fs.writeFileSync(script, `const undo=await import(${JSON.stringify(new URL("../src/undo.js", import.meta.url).href)});const fs=await import("node:fs");await undo.watch(${JSON.stringify({ id: a.id, folder: a.folder })});fs.writeFileSync(${JSON.stringify(a.at("a.txt"))},"2");fs.rmSync(${JSON.stringify(a.at("b.txt"))});fs.writeFileSync(${JSON.stringify(a.at("c.txt"))},"3");process.exit(1)`);
  assert.equal(spawnSync(process.execPath, [script], { env: process.env }).status, 1);
  await a.step("next", () => {});
  const p = await back.look(a.id, { n: m });
  assert.deepEqual(p.files.map((f) => [f.show, f.how, f.on]).sort(), [["a.txt", "edit", false], ["b.txt", "add", false], ["c.txt", "gone", false]]);
  await a.go({ n: m });
  assert.deepEqual(fs.readdirSync(a.folder).sort(), ["a.txt", "b.txt"]);
  assert.equal(fs.readFileSync(a.at("a.txt"), "utf8"), "1");
});

test("closing mun halfway through going back leaves the files as they were", async () => {
  const a = make("Half");
  a.put("a.txt", "1");
  a.say("go");
  await pause();
  await a.step("change", () => a.put("a.txt", "2"));
  const [c] = undo.list(a.id);
  undo.goBack(a.id, "half", c.at, "go", [{ path: a.at("a.txt"), show: "a.txt", before: c.files[0].before, after: c.files[0].after }]);
  assert.equal(fs.readFileSync(a.at("a.txt"), "utf8"), "1");
  const file = path.join(process.env.MUN_HOME, "agents", a.id, "undo", "changes.json");
  const all = JSON.parse(fs.readFileSync(file));
  all.at(-1).open = true;
  fs.writeFileSync(file, JSON.stringify(all));
  undo.finish(a.id);
  assert.equal(fs.readFileSync(a.at("a.txt"), "utf8"), "2");
});
