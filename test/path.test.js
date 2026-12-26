import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fixPath } from "../desktop/path.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mun path "));
const shell = path.join(dir, "fake shell");
fs.writeFileSync(shell, "#!/bin/sh\necho 'Last login: today'\nprintf '__mun_path__/Users/ben/.nvm/versions/node/v22/bin:/usr/bin:/bin__mun_path__'\necho 'bye'\n", { mode: 0o755 });

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const win = process.platform === "win32";

test("a mac app opened from finder takes the login shell's path and the homebrew folders", { skip: win }, async () => {
  const env = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", SHELL: shell };
  await fixPath(env, "darwin");
  const parts = env.PATH.split(":");
  assert.equal(parts[0], "/Users/ben/.nvm/versions/node/v22/bin");
  for (const d of ["/opt/homebrew/bin", "/usr/local/bin", "/usr/sbin", "/sbin"]) assert.ok(parts.includes(d), d);
  assert.equal(new Set(parts).size, parts.length);
});

test("a shell that fails keeps the old path and adds the homebrew folders", async () => {
  const env = { PATH: "/usr/bin:/bin", SHELL: path.join(dir, "no such shell") };
  await fixPath(env, "darwin");
  assert.equal(env.PATH, "/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin:/usr/sbin:/sbin");
});

test("linux takes the shell's path when mun opens from the menu, not from a terminal", { skip: win }, async () => {
  const env = { PATH: "/opt/tools:/usr/bin", SHELL: shell };
  await fixPath(env, "linux");
  assert.equal(env.PATH, "/Users/ben/.nvm/versions/node/v22/bin:/usr/bin:/bin:/opt/tools");
  const term = { PATH: "/usr/bin", SHELL: shell, TERM: "xterm" };
  await fixPath(term, "linux");
  assert.equal(term.PATH, "/usr/bin");
});

test("programs mun starts from an AppImage don't get its paths", async () => {
  const at = "/tmp/.mount_mun apX";
  const env = { TERM: "xterm", APPIMAGE: "/home/bo/mun.AppImage", APPDIR: at, ARGV0: "mun.AppImage", OWD: "/", PATH: `${at}:${at}/usr/sbin:/usr/bin`, LD_LIBRARY_PATH: `${at}/usr/lib`, XDG_DATA_DIRS: `${at}/usr/share/:/usr/share/` };
  await fixPath(env, "linux");
  assert.deepEqual(env, { TERM: "xterm", APPIMAGE: "/home/bo/mun.AppImage", PATH: "/usr/bin", XDG_DATA_DIRS: "/usr/share/" });
});

test("windows keeps its path", async () => {
  const env = { PATH: "C:\\Windows", SHELL: shell };
  await fixPath(env, "win32");
  assert.equal(env.PATH, "C:\\Windows");
});
