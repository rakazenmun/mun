import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { storeApp } from "./store-app.js";

const code = fileURLToPath(new URL("..", import.meta.url));
const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-no-look-")));
const user = path.join(top, "user");
const home = path.join(user, ".mun");
const bin = path.join(top, "bin");
const work = path.join(top, "work");
for (const d of [user, bin, work, path.join(user, ".cursor", "projects"), path.join(user, ".config", "Code", "User")]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(work, "a.txt"), "a\n");
Object.assign(process.env, { MUN_HOME: home, HOME: user, USERPROFILE: user, APPDATA: path.join(user, "AppData", "Roaming"), LOCALAPPDATA: path.join(user, "AppData", "Local"), MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" });
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;

const { start } = await import("../src/server.js");
const clis = await import("../src/clis.js");
const demo = await import("../src/demo.js");
const store = await import("../src/store.js");
const server = await start({ port: 0 });

const ask = (method, at, data) => fetch(`http://localhost:${server.address().port}${at}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data && JSON.stringify(data) });

test.after(() => {
  server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

// what Windows answers for a Store app, for every path that isn't mun's own
function shut(also = () => false) {
  const own = [home, code].map((d) => d.replace(/[\\/]$/, ""));
  const was = {};
  const closed = [];
  for (const name of ["statSync", "lstatSync", "realpathSync", "readdirSync", "readlinkSync", "accessSync"]) {
    was[name] = fs[name];
    const no = (real) => (p, ...rest) => {
      const at = path.resolve(String(p));
      if (typeof p !== "string" || (own.some((d) => at === d || at.startsWith(d + path.sep)) && !also(at))) return real(p, ...rest);
      closed.push(at);
      throw Object.assign(new Error(`EACCES: permission denied, ${name.replace("Sync", "")} '${p}'`), { code: "EACCES" });
    };
    fs[name] = Object.assign(no(was[name]), was[name].native && { native: no(was[name].native) });
  }
  return { closed, open: () => Object.assign(fs, was) };
}

test("a program in PATH that can't be looked at is passed over", () => {
  const at = path.join(bin, process.platform === "win32" ? "python3.exe" : "python3");
  const real = fs.statSync;
  fs.statSync = (p, ...rest) => {
    if (p === at) throw Object.assign(new Error(`EACCES: permission denied, stat '${p}'`), { code: "EACCES" });
    return real(p, ...rest);
  };
  try {
    assert.notEqual(clis.where("python3"), at);
    assert.ok(["python3", "python", ""].includes(demo.python()));
  } finally {
    fs.statSync = real;
  }
});

test("Windows' own python isn't one, and a tool from the Store is", { skip: process.platform !== "win32" }, () => {
  const apps = path.join(top, "Microsoft", "WindowsApps");
  fs.mkdirSync(apps, { recursive: true });
  const at = (n) => path.join(apps, `${n}.exe`);
  storeApp(at("python"), at("python3"), at("made-up-tool"));
  const was = process.env.PATH;
  process.env.PATH = apps;
  try {
    assert.equal(clis.where("python3"), at("python3"));
    assert.equal(clis.where("made-up-tool"), at("made-up-tool"));
    assert.equal(demo.python(), "");
  } finally {
    process.env.PATH = was;
  }
});

test("the page opens on a computer where nothing outside mun can be looked at", async () => {
  const { id } = await (await ask("POST", "/api/agents", { keyId: "test", name: "Ada", model: "mun-test", folder: work })).json();
  assert.ok(id);
  await ask("POST", "/api/mcp", { name: "notes", where: `node ${path.join(work, "a.txt")}`, env: "", headers: "" });
  const { closed, open } = shut();
  try {
    const res = await ask("GET", "/api/state");
    const s = await res.json();
    assert.equal(res.status, 200, s.error);
    assert.ok(closed.length > 5, "nothing was looked at");
    assert.deepEqual(s.agents.map((a) => a.name), ["Ada"]);
    assert.deepEqual(s.mcp.map((m) => m.name), ["notes"]);
    assert.deepEqual(s.editors, []);
    assert.equal(s.python, "");
  } finally {
    open();
  }
});

test("a plugin folder that went away doesn't take the page with it", async () => {
  const at = path.join(home, "plugins", "gone");
  const real = path.join(top, "gone");
  fs.mkdirSync(real);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(real, at, "junction");
  fs.rmdirSync(real);
  const res = await ask("GET", "/api/state");
  fs.unlinkSync(at);
  assert.equal(res.status, 200, (await res.json()).error);
});

test("the page opens without a part that fails, and the log says why", async () => {
  const find = Array.prototype.find;
  Array.prototype.find = function (fn) {
    if (this[0] === "python3" && this[1] === "python") throw new Error("the disk said no");
    return find.call(this, fn);
  };
  try {
    const res = await ask("GET", "/api/state");
    const s = await res.json();
    assert.equal(res.status, 200, s.error);
    assert.equal(s.python, "");
    assert.deepEqual(s.agents.map((a) => a.name), ["Ada"]);
  } finally {
    Array.prototype.find = find;
  }
  assert.match(fs.readFileSync(path.join(home, "log.txt"), "utf8"), /opened without one part\. the disk said no/);
});
