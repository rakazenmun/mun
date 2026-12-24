import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-reopen-"));
const bin = path.join(home, "lima", "bin");
const vm = path.join(home, "vm");
const log = path.join(home, "log");
const put = (file, text) => fs.writeFileSync(file, `#!/bin/sh\n${text}\n`, { mode: 0o755 });
fs.mkdirSync(bin, { recursive: true });
fs.mkdirSync(path.join(home, "bin"));
put(path.join(home, "bin", "sysctl"), "echo 1");
put(
  path.join(bin, "limactl"),
  `echo "$1" >> "${log}"
case "$1" in
  list) printf '{"name":"mun","status":"%s"}\\n' "$(cat "${vm}")" ;;
  start) echo Running > "${vm}" ;;
  stop) sleep 2; echo Stopped > "${vm}" ;;
  shell) grep -q start "${log}" || exit 255 ;;
esac`,
);
process.env.MUN_HOME = home;
process.env.PATH = `${path.join(home, "bin")}${path.delimiter}${process.env.PATH}`;
delete process.env.MUN_BOX_ENGINE;

const box = await import("../src/box.js");

test("boxes wait for the last mun to finish closing the VM", { skip: process.platform === "win32" }, async (t) => {
  const real = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...real, value: "darwin" });
  t.after(() => Object.defineProperty(process, "platform", real));
  fs.writeFileSync(vm, "Running");
  spawn(path.join(bin, "limactl"), ["stop", "mun"], { stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 300));
  await box.ready();
  assert.equal(box.info().status, "ready");
  const ran = fs.readFileSync(log, "utf8").split("\n").filter(Boolean);
  assert.deepEqual(ran.slice(0, 3), ["stop", "list", "start"]);
});
