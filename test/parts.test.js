import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const top = fs.mkdtempSync(path.join(os.tmpdir(), "mun parts é "));
test.after(() => fs.rmSync(top, { recursive: true, force: true }));

async function clone(name) {
  const at = path.join(top, name);
  fs.mkdirSync(at);
  for (const d of ["bin", "desktop", "scripts", "src", "web", "package.json"]) await fs.promises.cp(path.join(root, d), path.join(at, d), { recursive: true });
  return at;
}

const run = (at, ...words) => spawnSync(process.execPath, words, { cwd: at, encoding: "utf8", timeout: 30000, env: { ...process.env, MUN_HOME: path.join(top, "home"), MUN_NO_OPEN: "1", DISPLAY: ":77" } });

test("a fresh clone says to run npm install first", async () => {
  const at = await clone("fresh");
  for (const words of ["scripts/start.js", "bin/mun.js", "bin/mun.js run hello"]) {
    const { status, stderr } = run(at, ...words.split(" "));
    assert.equal(status, 1, words);
    assert.match(stderr, /^mun needs its packages first\. Run npm install in mun's folder, then start mun again\.\n$/, words);
  }
});

test("so does a git pull that brought a new package", async () => {
  const { short } = await import("../src/parts.js");
  const at = await clone("pulled");
  const all = Object.keys(JSON.parse(fs.readFileSync(path.join(at, "package.json"), "utf8")).dependencies).filter((d) => !/xterm|node-pty/.test(d));
  for (const d of all) fs.mkdirSync(path.join(at, "node_modules", d), { recursive: true }), fs.writeFileSync(path.join(at, "node_modules", d, "package.json"), "{}");
  assert.equal(short(at), false);
  fs.rmSync(path.join(at, "node_modules", all.at(-1)), { recursive: true });
  assert.equal(short(at), true);
  fs.mkdirSync(path.join(top, "node_modules", all.at(-1)), { recursive: true });
  fs.writeFileSync(path.join(top, "node_modules", all.at(-1), "package.json"), "{}");
  assert.equal(short(at), false, "packages one folder up count");
});

test("npm install leaves the lock file as it is", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const own = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8")).packages[""];
  for (const k of ["dependencies", "devDependencies", "optionalDependencies"]) assert.deepEqual(own[k], pkg[k], k);
});

// ldd on the app against what a bare Ubuntu gets, the builder's own list leaves these two out
test("the deb brings the libraries the window needs", () => {
  const { depends } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).build.deb;
  for (const lib of ["libgtk-3-0", "libnss3", "libgbm1", "libasound2"]) assert.ok(depends.some((d) => d.split(" | ").includes(lib)), lib);
});
