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

test("a mac app opened from finder takes the login shell's path and the homebrew folders", () => {
  const env = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", SHELL: shell };
  fixPath(env, "darwin");
  const parts = env.PATH.split(":");
  assert.equal(parts[0], "/Users/ben/.nvm/versions/node/v22/bin");
  for (const d of ["/opt/homebrew/bin", "/usr/local/bin", "/usr/sbin", "/sbin"]) assert.ok(parts.includes(d), d);
  assert.equal(new Set(parts).size, parts.length);
});

test("a shell that fails keeps the old path and adds the homebrew folders", () => {
  const env = { PATH: "/usr/bin:/bin", SHELL: path.join(dir, "no such shell") };
  fixPath(env, "darwin");
  assert.equal(env.PATH, "/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin:/usr/sbin:/sbin");
});

test("other systems keep their path", () => {
  const env = { PATH: "/usr/bin", SHELL: shell };
  fixPath(env, "linux");
  assert.equal(env.PATH, "/usr/bin");
});
