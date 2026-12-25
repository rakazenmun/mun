import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { place, wipe } from "./term-run.js";

const top = place("term-install");
const { add, remove, view } = await import("../src/term/install.js");
const unix = { skip: process.platform === "win32" };

test.after(() => wipe(top));

function packed(name) {
  const dir = path.join(top, name, "resources");
  fs.mkdirSync(path.join(dir, "bin"), { recursive: true });
  for (const f of [path.join(top, name, "mun"), path.join(dir, "bin", "mun.cmd")]) fs.writeFileSync(f, '#!/bin/sh\necho "ran $1"\n', { mode: 0o755 });
  return path.join(dir, "app.asar");
}

test("a copy of the code has no command to add", () => {
  assert.equal(view(), null);
  assert.throws(() => add(), /npm link/);
});

test("the command goes in a folder your terminal looks in, and comes out again", unix, () => {
  const home = path.join(top, "me");
  const bin = path.join(home, ".local", "bin");
  const was = process.env.HOME;
  process.env.HOME = home;
  try {
    const o = { root: packed("it's here"), system: "linux", env: { PATH: `/nowhere:${bin}` } };
    assert.deepEqual(view(o), { on: false, own: false });
    assert.throws(() => add(o), /sudo ln|sudo mkdir/);
    fs.mkdirSync(bin, { recursive: true });
    assert.deepEqual(add(o), { on: true, own: true });
    assert.equal(execFileSync(path.join(bin, "mun"), ["run"], { encoding: "utf8" }), "ran run\n");
    assert.deepEqual(remove(o), { on: false, own: false });
    assert.deepEqual(fs.readdirSync(bin), []);
    fs.writeFileSync(path.join(bin, "mun"), "#!/bin/sh\necho another\n");
    assert.throws(() => add(o), /another program called mun/);
    remove(o);
    assert.deepEqual(fs.readdirSync(bin), ["mun"]);
  } finally {
    process.env.HOME = was;
  }
});

test("Windows gets it next to the store apps", { skip: process.platform !== "win32" }, () => {
  const apps = path.join(top, "Local", "Microsoft", "WindowsApps");
  fs.mkdirSync(apps, { recursive: true });
  const o = { root: packed("win"), system: "win32", env: { Path: `C:\\Windows;${apps}\\`, LOCALAPPDATA: path.join(top, "Local") } };
  assert.deepEqual(view(o), { on: false, own: false });
  assert.deepEqual(add(o), { on: true, own: true });
  assert.match(fs.readFileSync(path.join(apps, "mun.cmd"), "utf8"), /resources\\bin\\mun\.cmd" %\*/);
  assert.deepEqual(remove(o), { on: false, own: false });
});

test("mun won't point at a copy that goes away", () => {
  const root = "/private/var/folders/x/AppTranslocation/1/d/mun.app/Contents/Resources/app.asar";
  assert.throws(() => add({ root, system: "darwin", env: { PATH: "/usr/local/bin" } }), /Applications folder/);
});
