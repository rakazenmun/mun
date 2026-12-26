import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const user = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-look-")));
process.env.HOME = process.env.USERPROFILE = user;
process.env.MUN_HOME = path.join(user, ".mun");
const { glance, seek } = await import("../src/tools.js");
const broker = await import("../src/broker.js");
const work = path.join(process.env.MUN_HOME, "sandboxes", "ada");
fs.mkdirSync(work, { recursive: true });
const ada = { id: "a1", name: "Ada", folder: work };

test.after(() => fs.rmSync(user, { recursive: true, force: true }));

test("an ask says when nothing is at the path, only for reads", async () => {
  const ask = (act, target) => {
    const done = broker.ask(ada, { kind: "path", target, act, reason: "x" });
    const req = broker.list().at(-1);
    broker.answer(req.id, "deny");
    return done.then((res) => ({ req, res }));
  };
  const gone = path.join(user, "Documents", "lasagna.txt");
  const { req, res } = await ask("read", gone);
  assert.equal(req.missing, true);
  assert.deepEqual(res, { choice: "deny", why: "" });
  assert.equal((await ask("list", path.dirname(gone))).req.missing, true);
  assert.equal((await ask("write", gone)).req.missing, undefined);
  assert.equal((await ask("read", user)).req.missing, undefined);
});

test("a file in the folder can be looked at and nothing outside it", () => {
  fs.writeFileSync(path.join(work, "plan.txt"), "Friday: fado\n");
  fs.writeFileSync(path.join(work, "pic.bin"), Buffer.from([0, 1, 2, 250]));
  fs.writeFileSync(path.join(work, "long.txt"), "x".repeat(50));
  fs.writeFileSync(path.join(user, "secret.txt"), "no");
  assert.deepEqual(glance(ada, "plan.txt"), { text: "Friday: fado\n", more: false });
  assert.equal(glance(ada, "pic.bin").text, null);
  assert.deepEqual(glance(ada, "long.txt", 10), { text: "x".repeat(10), more: true });
  assert.throws(() => glance(ada, "../../../secret.txt"), /outside the folder/);
  assert.throws(() => glance(ada, "gone.txt"), /gone/);
  if (process.platform === "win32") return;
  fs.symlinkSync(path.join(user, "secret.txt"), path.join(work, "link.txt"));
  assert.throws(() => glance(ada, "link.txt"), /outside the folder/);
});

test("Documents means the person's own folder when the agent has none", () => {
  const docs = path.join(user, "Documents");
  fs.mkdirSync(docs, { recursive: true });
  const mine = path.join(docs, "lasagna.txt");
  for (const p of ["Documents/lasagna.txt", "./documents/lasagna.txt", "../Documents/lasagna.txt", path.join(process.env.MUN_HOME, "Documents", "lasagna.txt")]) assert.deepEqual([seek(ada, p).full, seek(ada, p).inside], [mine, false], p);
  assert.equal(seek(ada, "Pictures/a.png").inside, true);
  assert.equal(seek(ada, "notes/lasagna.txt").inside, true);
  fs.mkdirSync(path.join(work, "Documents"));
  assert.equal(seek(ada, "Documents/lasagna.txt").inside, true);
});
