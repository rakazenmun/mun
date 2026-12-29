import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-box-crash-"));
process.env.MUN_HOME = home;
const calls = path.join(home, "calls");
const fake = path.join(home, "engine.sh");
fs.writeFileSync(
  fake,
  `#!/bin/sh
echo "$*" >> "${calls}"
case "$1" in
  exec) sleep 0.5; echo "in the box" ;;
esac
exit 0
`,
  { mode: 0o755 },
);
process.env.MUN_BOX_ENGINE = fake;
fs.writeFileSync(path.join(home, "box-jobs.json"), JSON.stringify(["mun-b1-left"]));

const store = await import("../src/store.js");
const box = await import("../src/box.js");
store.setSettings({ boxes: true });

const seen = () => (fs.existsSync(calls) ? fs.readFileSync(calls, "utf8") : "");
const jobs = () => JSON.parse(fs.readFileSync(path.join(home, "box-jobs.json"), "utf8"));

async function until(check, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

test("a box with a command a crash left running restarts when mun opens", { skip: process.platform === "win32" }, async () => {
  box.boot();
  await until(() => seen().includes("restart -t 0 mun-b1-left"));
  await until(() => jobs().length === 0);
});

test("a running box command is written down until it ends", { skip: process.platform !== "linux" }, async () => {
  const folder = fs.mkdtempSync(path.join(home, "work-"));
  const going = box.run({ id: "b2", name: "Bo", folder }, "sleep 1");
  await until(() => jobs().some((n) => n.startsWith("mun-b2-")));
  assert.match(await going, /in the box/);
  assert.deepEqual(jobs(), []);
});
