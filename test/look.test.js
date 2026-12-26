import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const user = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-look-")));
process.env.HOME = process.env.USERPROFILE = user;
process.env.MUN_HOME = path.join(user, ".mun");
const { glance, run } = await import("../src/tools.js");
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
  assert.deepEqual(glance(work, "plan.txt"), { text: "Friday: fado\n", more: false });
  assert.equal(glance(work, "pic.bin").text, null);
  assert.deepEqual(glance(work, "long.txt", 10), { text: "x".repeat(10), more: true });
  assert.throws(() => glance(work, "../../../secret.txt"), /outside the folder/);
  assert.throws(() => glance(work, "gone.txt"), /gone/);
  if (process.platform === "win32") return;
  fs.symlinkSync(path.join(user, "secret.txt"), path.join(work, "link.txt"));
  assert.throws(() => glance(work, "link.txt"), /outside the folder/);
});

test("npm keeps its cache out of the agent's folder", async () => {
  const show = process.platform === "win32" ? "echo %npm_config_cache%" : "echo $npm_config_cache";
  const out = await run(show, work, new AbortController().signal, false, "a1");
  assert.ok(String(out).includes(path.join(process.env.MUN_HOME, "agents", "a1", "npm")), String(out));
});
