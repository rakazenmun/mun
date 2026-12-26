import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-photo-")));
process.env.MUN_HOME = home;
const { runTool } = await import("../src/tools.js");
const broker = await import("../src/broker.js");
const work = path.join(home, "sandboxes", "ada");
fs.mkdirSync(work, { recursive: true });
const ada = { id: "a1", name: "Ada", folder: work };

test.after(() => fs.rmSync(home, { recursive: true, force: true }));

test("text never replaces a photo, and an ask to write says what's there already", async () => {
  const pic = path.join(work, "trip.jpg");
  const data = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
  fs.writeFileSync(pic, data);
  await assert.rejects(runTool(ada, "write_file", { path: "trip.jpg", content: "lisbon-1.jpg", reason: "Rename it" }, {}), /only writes text/);
  fs.renameSync(pic, path.join(work, "trip"));
  await assert.rejects(runTool(ada, "write_file", { path: "trip", content: "x" }, {}), /trip isn't text/);
  fs.renameSync(path.join(work, "trip"), pic);
  assert.deepEqual(fs.readFileSync(pic), data);
  const over = (target, whole) => {
    broker.ask(ada, { kind: "path", target, act: "write", whole });
    const req = broker.list().at(-1);
    broker.answer(req.id, "deny");
    return req.over;
  };
  assert.deepEqual([over(pic, true), over(pic), over(path.join(work, "new.txt"), true), over(work, true)], [12, undefined, undefined, undefined]);
});
