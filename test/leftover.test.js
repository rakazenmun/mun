import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-leftover-"));
const { why, treeOf, named, secret, keyed } = await import("../src/leftover.js");

test.after(() => fs.rmSync(process.env.MUN_HOME, { recursive: true, force: true, maxRetries: 5 }));

const add = (path, more = {}) => ({ path, how: "add", size: 40, ...more });
const edit = (path, more = {}) => ({ path, how: "edit", size: 40, ...more });
const says = (f, repo, more = {}) => why(f, { tree: treeOf(repo), ...more });

test("what a command left behind says why it has no tick", () => {
  const node = ["package.json", "yarn.lock", "src/a.js"];
  for (const [f, repo, text] of [
    [add("shop.db"), node, "it's a database"],
    [add("data/x", { head: Buffer.from("SQLite format 3\0") }), node, "it's a database"],
    [edit("users.db"), ["users.db"], "a command changed this database"],
    [add("dist/app.js"), node, "a build made it"],
    [add("target/debug/app", { head: Buffer.from("7f454c46", "hex"), binary: true }), ["Cargo.toml", "src/main.rs"], "a build made it"],
    [add("server", { head: Buffer.from("7f454c46", "hex"), binary: true }), ["go.mod", "main.go"], "it's a built program"],
    [add("src/__pycache__/a.pyc"), ["src/a.py"], "a build made it"],
    [add(".pytest_cache/v/x"), ["a.py"], "it's a cache"],
    [add("server.log"), node, "it's a log"],
    [add("coverage/lcov.info"), node, "it's a test report"],
    [add("src/a.js.bak"), node, "it's a temporary file"],
    [add(".idea/x.xml"), node, "it's from an editor or your system"],
    [add("package-lock.json"), node, "this repo uses yarn"],
    [add("package-lock.json"), ["package.json"], "npm made it"],
    [add("dump.json", { size: 6e6 }), node, "it's 6 MB"],
    [add("blob", { binary: true }), node, "it isn't text, and a command made it"],
    [add("attachments/shot.png", { binary: true }), node, "you sent it in the chat"],
    [add("id_rsa"), node, "it can hold a private key"],
    [add(".env"), node, "it can hold passwords"],
    [edit("src/a.js", { keyed: true }), node, "it has what looks like a key or password"],
  ]) assert.equal(says(f, repo), text, f.path);
});

test("files you'd want keep their tick", () => {
  const node = ["package.json", "yarn.lock", "src/a.js", "fixtures/one.db", "dist/old.js", "logs/a.log"];
  for (const [f, more] of [
    [add("src/b.js")], [add("logo.png", { binary: true, size: 3e6 })], [add("fixtures/two.db")], [add("dist/new.js")], [add("logs/b.log")], [edit("yarn.lock")],
    [add("bin/run", {}), { own: new Set(["bin/run"]) }], [add("seed.db"), { said: "Make a seed.db with three users" }],
    [{ path: ".env", how: "gone" }], [edit("package.json")],
  ]) assert.equal(says(f, node, more), "", f.path);
  assert.equal(says(add("package-lock.json"), ["package.json"], { all: [add("package-lock.json"), edit("package.json")] }), "");
  assert.equal(says(add(".env"), node, { said: "put it in .env", own: new Set([".env"]) }), "it can hold passwords");
});

test("a file counts as named only when its whole name is there", () => {
  assert.equal(named("db/shop.db", "fill shop.db with rows"), true);
  assert.equal(named("db/shop.db", "fill myshop.db with rows"), false);
  assert.equal(named("out", "write it out"), false);
  assert.ok([".env", "a/id_rsa", "x.pem", "web.pfx"].every(secret));
  assert.ok(!["src/env.js", "README.md"].some(secret));
  assert.equal(keyed(`x = "${"sk-"}${"a".repeat(30)}"`), true);
});
