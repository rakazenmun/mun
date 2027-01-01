import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const win = process.platform === "win32";
const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-wall-gone-")));
process.env.MUN_HOME = path.join(top, "home");
const bin = path.join(top, "bin");
fs.mkdirSync(bin);
const real = process.platform === "linux" && String(process.env.PATH).split(":").map((d) => path.join(d, "bwrap")).find((f) => fs.existsSync(f));
const put = () => fs.copyFileSync(real, path.join(bin, "bwrap"));
if (real) {
  put();
  process.env.PATH = `${bin}:${process.env.PATH}`.split(":").filter((d) => d === bin || !fs.existsSync(path.join(d, "bwrap"))).join(":");
}
const wall = await import("../src/wall/wall.js");
await wall.ready();
const works = wall.info().status === "ready";

test.after(() => fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

test("a wall whose program got taken away is made again", { skip: !(win && works) && "windows only" }, async () => {
  const dir = path.join(top, "home", "wall");
  const exe = fs.readdirSync(dir).find((f) => /^wall-\w+\.exe$/.test(f));
  fs.rmSync(path.join(dir, exe));
  await wall.ready();
  assert.equal(wall.info().status, "ready");
  assert.ok(fs.existsSync(path.join(dir, exe)));
});

test("one that stays away says so, and comes back with Try Again", { skip: !(real && works) && "needs bubblewrap" }, async () => {
  fs.rmSync(path.join(bin, "bwrap"));
  await wall.ready();
  assert.equal(wall.info().status, "error");
  assert.match(wall.info().why, /bubblewrap isn't installed/);
  put();
  await wall.ready(true);
  assert.equal(wall.info().status, "ready");
});

test("one Windows won't let start doesn't say it leaks", { skip: !win && "windows only" }, async () => {
  const dir = path.join(top, "home", "wall");
  for (const f of fs.readdirSync(dir).filter((f) => /^wall-\w+\.exe$/.test(f))) fs.rmSync(path.join(dir, f));
  execFileSync("icacls", [dir, "/deny", "*S-1-1-0:(WD)"], { stdio: "ignore" });
  await wall.ready();
  execFileSync("icacls", [dir, "/remove:d", "*S-1-1-0"], { stdio: "ignore" });
  assert.match(wall.info().why, /^Commands aren't walled in, because the wall didn't start\./);
});
