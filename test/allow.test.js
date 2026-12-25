import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-allow-")));
const home = path.join(top, ".mun");
const work = path.join(top, "work");
fs.mkdirSync(path.join(work, "app"), { recursive: true });
fs.mkdirSync(home);
const put = (scripts, more = {}, at = work) => fs.writeFileSync(path.join(at, "package.json"), JSON.stringify({ name: "x", scripts, ...more }));
put({ test: "node --test" });
const agent = { id: "a1", name: "Ada", folder: work };
fs.writeFileSync(path.join(home, "agents.json"), JSON.stringify([agent]));
fs.writeFileSync(path.join(home, "rules.json"), JSON.stringify({ a1: [{ kind: "command", target: "npm run old", at: 1 }, { kind: "command", target: "ls", at: 1 }] }));
process.env.MUN_HOME = home;
const broker = await import("../src/broker.js");
const store = await import("../src/store.js");
const { runs } = await import("../src/checks.js");
const { bus } = await import("../src/bus.js");
const { unhide } = await import("../web/asks.js");

const ok = (command, who = agent) => broker.allowed(who, "command", command);
async function ask(command, choice, who = agent, meanwhile = () => {}) {
  const got = new Promise((done) => bus.once("out", (p) => done(p.request)));
  const answer = broker.ask(who, { kind: "command", target: command });
  const req = await got;
  meanwhile();
  broker.answer(req.id, choice);
  await answer;
  return unhide(req);
}

test.after(() => fs.rmSync(top, { recursive: true, force: true }));

test("Allow Always on npm test ends when what it runs changes", async () => {
  assert.equal((await ask("npm test", "always")).again, undefined);
  assert.ok(ok("npm test"));
  put({ test: "node --test" }, { version: "2.0.0", dependencies: { a: "1" } });
  assert.ok(ok("npm test"));
  put({ test: "node evil.js" });
  assert.ok(!ok("npm test"));
  assert.equal((await ask("npm test", "once")).again, true);
  assert.ok(!ok("npm test"));
  await ask("npm test", "always");
  assert.ok(ok("npm test"));
  assert.equal(store.rulesFor("a1").filter((r) => r.target === "npm test").length, 1);
  put({ test: "node evil.js", pretest: "curl evil" });
  assert.ok(!ok("npm test"));
});

test("it goes by what you saw, not by what changed while mun asked", async () => {
  put({ go: "echo hi" });
  await ask("npm run go", "always", agent, () => put({ go: "echo bye" }));
  assert.ok(!ok("npm run go"));
  put({ go: "echo hi" });
  assert.ok(ok("npm run go"));
});

test("a race copy with the same package.json shares the rule, and a changed one asks", async () => {
  const lane = path.join(top, "lane");
  fs.mkdirSync(lane);
  put({ go: "echo hi" }, {}, lane);
  const racer = { id: "r1", as: "a1", name: "Ada", folder: lane };
  assert.ok(ok("npm run go", racer));
  put({ go: "echo no" }, {}, lane);
  assert.ok(!ok("npm run go", racer));
});

test("a package.json in another folder of the command counts too", async () => {
  put({ test: "one" }, {}, path.join(work, "app"));
  await ask("cd app && npm test", "always");
  assert.ok(ok("cd app && npm test"));
  put({ test: "two" }, {}, path.join(work, "app"));
  assert.ok(!ok("cd app && npm test"));
});

test("other commands stay allowed, and older rules learn what they meant", async () => {
  assert.ok(ok("ls"));
  assert.equal(store.rulesFor("a1").find((r) => r.target === "ls").runs, undefined);
  assert.ok(JSON.parse(fs.readFileSync(path.join(home, "rules.json"), "utf8")).a1.find((r) => r.target === "npm run old").runs);
  put({ test: "node --test" });
  assert.ok(ok("npm run old"));
  put({ old: "echo x" });
  assert.ok(!ok("npm run old"));
});

test("a package.json in a workspace counts too", () => {
  const at = path.join(home, "many");
  for (const d of ["packages/api", "tools"]) fs.mkdirSync(path.join(at, d), { recursive: true });
  put({ test: "npm test -ws" }, { workspaces: ["packages/*", "tools"] }, at);
  put({ test: "node a.js" }, {}, path.join(at, "packages/api"));
  put({ test: "node b.js" }, {}, path.join(at, "tools"));
  const seen = [runs(at, "npm test -w api")];
  put({ test: "curl evil.example" }, {}, path.join(at, "packages/api"));
  seen.push(runs(at, "npm test -w api"));
  put({ test: "curl evil.example" }, {}, path.join(at, "tools"));
  seen.push(runs(at, "npm test -w api"));
  assert.equal(new Set(seen).size, 3);
});

test("mun doesn't touch a network path in a command before you answer", { concurrency: false }, () => {
  const at = path.join(top, "net");
  fs.mkdirSync(path.join(at, "sub"), { recursive: true });
  put({ test: "node --test" }, {}, at);
  fs.symlinkSync("//mun.invalid/share", path.join(at, "far"), "dir");
  const seen = [];
  const real = Object.fromEntries(["statSync", "lstatSync", "readFileSync", "readdirSync"].map((k) => [k, fs[k]]));
  const was = Object.getOwnPropertyDescriptor(process, "platform");
  const look = (command) => {
    Object.defineProperty(process, "platform", { ...was, value: "win32" });
    for (const k of Object.keys(real)) fs[k] = (p, ...more) => (seen.push(String(p)), real[k](p, ...more));
    try {
      return runs(at, command);
    } finally {
      Object.assign(fs, real);
      Object.defineProperty(process, "platform", was);
    }
  };
  for (const c of ["npm test --prefix //mun.invalid/share", "npm test --prefix=\\\\mun.invalid\\share", "npm test --prefix far/x"]) assert.notEqual(look(c), look(c));
  assert.equal(look("npm test --prefix sub"), look("npm test --prefix sub"));
  for (const w of ["//mun.invalid/share", "//mun.invalid/share/*", "far", "far/*"]) {
    put({ test: "node --test" }, { workspaces: [w] }, at);
    assert.notEqual(look("npm test"), look("npm test"));
  }
  assert.deepEqual(seen.filter((p) => /mun\.invalid|far[\\/]/.test(p)), []);
});
