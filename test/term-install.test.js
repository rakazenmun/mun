import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { place, wipe } from "./term-run.js";

const top = place("term-install");
const { add, fresh, remove, view } = await import("../src/term/install.js");
const unix = { skip: process.platform === "win32" };

test.after(() => wipe(top));

function packed(name) {
  const dir = path.join(top, name, "resources");
  fs.mkdirSync(path.join(dir, "bin"), { recursive: true });
  for (const f of [path.join(top, name, "mun"), path.join(dir, "bin", "mun.cmd")]) fs.writeFileSync(f, '#!/bin/sh\necho "ran $1"\n', { mode: 0o755 });
  return path.join(dir, "app.asar");
}

test("a copy of the code gets its command from npm link", async () => {
  const at = { env: { PATH: "" } };
  assert.deepEqual(view(at), { on: false, own: false, code: true });
  await assert.rejects(add(at), /npm link/);
  if (process.platform === "win32") return;
  const bin = path.join(top, "linked");
  fs.mkdirSync(bin);
  fs.symlinkSync(fs.realpathSync("bin/mun.js"), path.join(bin, "mun"));
  assert.deepEqual(view({ env: { PATH: bin } }), { on: true, own: false, code: true });
});

test("the command goes in a folder your terminal looks in, and comes out again", unix, async () => {
  const home = path.join(top, "me");
  const bin = path.join(home, ".local", "bin");
  const was = process.env.HOME;
  process.env.HOME = home;
  try {
    const o = { root: packed("it's here"), system: "linux", env: { PATH: `/nowhere:${bin}` } };
    assert.deepEqual(view(o), { on: false, own: false });
    assert.deepEqual(await add(o), { on: true, own: true });
    assert.equal(execFileSync(path.join(bin, "mun"), ["run"], { encoding: "utf8" }), "ran run\n");
    assert.deepEqual(await remove(o), { on: false, own: false });
    assert.deepEqual(fs.readdirSync(bin), []);
    fs.writeFileSync(path.join(bin, "mun"), "#!/bin/sh\necho another\n");
    await assert.rejects(add(o), /another program called mun/);
    await remove(o);
    assert.deepEqual(fs.readdirSync(bin), ["mun"]);
    fs.rmSync(path.join(bin, "mun"));
    const away = { ...o, env: { PATH: "/nowhere" } };
    assert.deepEqual(await add(away), { on: true, own: true, hidden: bin });
  } finally {
    process.env.HOME = was;
  }
});

test("the command follows an app that got a new name, and nothing else is touched", unix, async () => {
  const home = path.join(top, "moved");
  const bin = path.join(home, ".local", "bin");
  const was = process.env.HOME;
  process.env.HOME = home;
  try {
    const app = (n) => {
      const file = path.join(top, `it's mun-${n}.AppImage`);
      fs.writeFileSync(file, `#!/bin/sh\necho "mun ${n}"\n`, { mode: 0o755 });
      return { root: "/tmp/.mount_x/resources/app.asar", system: "linux", env: { PATH: bin, APPIMAGE: file } };
    };
    const [one, two] = [app(1), app(2)];
    const said = () => execFileSync(path.join(bin, "mun"), { encoding: "utf8" });
    await add(one);
    fresh(two);
    assert.equal(said(), "mun 1\n");
    fs.rmSync(one.env.APPIMAGE);
    fresh(two);
    assert.equal(said(), "mun 2\n");
    fs.writeFileSync(path.join(bin, "mun"), "#!/bin/sh\nexec '/gone/other.AppImage.sh' x\n");
    fresh(two);
    assert.match(fs.readFileSync(path.join(bin, "mun"), "utf8"), /gone/);
    fs.rmSync(path.join(bin, "mun"));
    fresh(two);
    assert.deepEqual(fs.readdirSync(bin), []);
  } finally {
    process.env.HOME = was;
  }
});

test("a new Mac asks for the password, and only when you press it", unix, async () => {
  const asked = [];
  const o = { root: "/Applications/it's mun.app/Contents/Resources/app.asar", system: "darwin", env: { PATH: "/usr/bin" }, window: true, admin: async (command) => void asked.push(command) };
  view(o);
  fresh(o);
  assert.deepEqual(asked, []);
  await add(o);
  assert.equal(asked.length, 1);
  const to = path.join(top, "as-root");
  execFileSync("/bin/sh", ["-c", asked[0].replaceAll("/usr/local/bin", to)]);
  assert.equal(fs.readFileSync(path.join(to, "mun"), "utf8"), `#!/bin/sh\nexec '/Applications/it'\\''s mun.app/Contents/Resources/bin/mun' "$@"\n`);
  assert.ok(fs.statSync(path.join(to, "mun")).mode & 0o100);
  await assert.rejects(add({ ...o, window: false }), /sudo mkdir/);
});

test("Windows gets it next to the store apps", { skip: process.platform !== "win32" }, async () => {
  const apps = path.join(top, "Local", "Microsoft", "WindowsApps");
  fs.mkdirSync(apps, { recursive: true });
  const o = { root: packed("win"), system: "win32", env: { Path: `C:\\Windows;${apps}\\`, LOCALAPPDATA: path.join(top, "Local") } };
  assert.deepEqual(view(o), { on: false, own: false });
  assert.deepEqual(await add(o), { on: true, own: true });
  assert.match(fs.readFileSync(path.join(apps, "mun.cmd"), "utf8"), /resources\\bin\\mun\.cmd" %\*/);
  assert.deepEqual(await remove(o), { on: false, own: false });
});

test("the command works for a Windows user with an accent in the name", { skip: process.platform !== "win32" }, async () => {
  const user = path.join(top, "Zoë 100%");
  const local = path.join(user, "AppData", "Local");
  const apps = path.join(local, "Microsoft", "WindowsApps");
  const res = path.join(local, "Programs", "mun", "resources");
  for (const d of [apps, path.join(res, "bin")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(res, "bin", "mun.cmd"), "@echo it runs %*\r\n");
  const env = { ...process.env, Path: apps, PATH: apps, LOCALAPPDATA: local, USERPROFILE: user };
  const o = { root: path.join(res, "app.asar"), system: "win32", env };
  const file = path.join(apps, "mun.cmd");
  const says = () => execFileSync(process.env.COMSPEC, ["/d", "/c", "mun agents"], { cwd: top, encoding: "utf8", env: { ...env, PATH: `${apps};${process.env.SystemRoot}\\System32` } }).trim();
  await add(o);
  assert.equal(says(), "it runs agents");
  // what 0.5.1 wrote
  fs.writeFileSync(file, `@"${path.join(res, "bin", "mun.cmd")}" %*\r\n`);
  fresh(o);
  assert.equal(says(), "it runs agents");
});

test("mun won't point at a copy that goes away", async () => {
  const root = "/private/var/folders/x/AppTranslocation/1/d/mun.app/Contents/Resources/app.asar";
  await assert.rejects(add({ root, system: "darwin", env: { PATH: "/usr/local/bin" } }), /Applications folder/);
});

test("the Linux app runs a job in the terminal when its sandbox is off too", { skip: process.platform !== "linux" }, async () => {
  const dir = fs.mkdtempSync(path.join(top, "packed-"));
  fs.writeFileSync(path.join(dir, "mun"), '#!/bin/sh\necho "$ELECTRON_RUN_AS_NODE" "$@"\n', { mode: 0o755 });
  const { default: { default: pack } } = await import("../build/after-pack.cjs");
  await pack({ electronPlatformName: "linux", appOutDir: dir, packager: { executableName: "mun" } });
  const run = (...args) => execFileSync(path.join(dir, "mun"), args, { encoding: "utf8", env: { PATH: process.env.PATH, DISPLAY: ":0" } }).trim();
  const js = path.join(dir, "resources/app.asar/bin/mun.js");
  assert.equal(run("run", "fix it"), `1 ${js} run fix it`);
  assert.equal(run("--no-sandbox", "run", "fix it"), `1 ${js} run fix it`);
  for (const word of ["news", "agents", "start", "answer", "completion"]) assert.equal(run(word, "x"), `1 ${js} ${word} x`);
  assert.doesNotMatch(run("--type=zygote"), /mun\.js/);
  assert.doesNotMatch(run("--no-sandbox"), /mun\.js/);
});
