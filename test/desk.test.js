import v8 from "node:v8";
import vm from "node:vm";
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import { register } from "node:module";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-desk-")));
Object.assign(process.env, { MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_REST_MS: "20" });
let asked = 0;
let release = { tag_name: "v0.3.0", html_url: "https://x/page", assets: [] };
const server = http.createServer((req, res) => (asked++, res.end(JSON.stringify(release))));
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
process.env.MUN_RELEASES_URL = `http://127.0.0.1:${server.address().port}/`;

const el = (globalThis.el = { boxes: [], opened: [], shown: [], press: 1, badge: 0, held: new Set(), n: 0 });
class Notification extends EventEmitter {
  static isSupported = () => true;
  constructor(x) {
    super();
    Object.assign(this, x);
  }
  show() {
    el.shown.push(this);
  }
}
const up = Object.assign(new EventEmitter(), { asked: 0, restarts: 0, checkForUpdates: async () => (up.asked++, Promise.reject(new Error("offline"))), quitAndInstall: () => up.restarts++ });
Object.assign(el, {
  Notification,
  app: { isPackaged: false, getVersion: () => "0.2.6", setBadgeCount: (n) => (el.badge = n) },
  dialog: { showMessageBox: async (...a) => (el.boxes.push(a.at(-1)), { response: el.press }) },
  shell: { openExternal: (u) => el.opened.push(u) },
  powerSaveBlocker: { start: (kind) => (el.held.add(++el.n), el.n), stop: (id) => el.held.delete(id) },
  up,
});
const stand = { electron: "export const { app, dialog, shell, Notification, powerSaveBlocker } = globalThis.el;", "electron-updater": "export default { autoUpdater: globalThis.el.up };" };
register(`data:text/javascript,${encodeURIComponent(`const s = ${JSON.stringify(stand)}; export const resolve = (n, c, next) => s[n] ? { url: "data:text/javascript," + encodeURIComponent(s[n]), shortCircuit: true } : next(n, c);`)}`);
const { swap, updates } = await import("../desktop/update.js");
const { alerts } = await import("../desktop/alerts.js");
const { awake } = await import("../desktop/awake.js");
const { send } = await import("../src/bus.js");
const store = await import("../src/store.js");

const until = async (fn) => {
  for (let i = 0; i < 5000 && !fn(); i++) await new Promise((r) => setImmediate(r));
  assert.ok(fn());
};
const settle = async () => {
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const on = (os, fn) => {
  const was = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...was, value: os });
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  return fn().finally(() => {
    Object.defineProperty(process, "platform", was);
    mock.timers.reset();
  });
};

test.after(() => {
  server.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("a Mac says once that a new version is out and opens its download only when you ask", () => on("darwin", async () => {
  updates(() => null);
  mock.timers.tick(20000);
  el.app.isPackaged = true;
  updates(() => null);
  mock.timers.tick(10000);
  await until(() => el.boxes.length);
  assert.match(el.boxes[0].message, /^mun 0\.3\.0 is out$/);
  assert.match(el.boxes[0].detail, /^You have 0\.2\.6\./);
  await settle();
  assert.deepEqual(el.opened, []);
  const had = asked;
  mock.timers.tick(6 * 3600e3);
  await until(() => asked > had);
  await new Promise((r) => setImmediate(r));
  release = { ...release, tag_name: "v0.4.0" };
  el.press = 0;
  await settle();
  assert.equal(el.boxes.length, 1);
  mock.timers.tick(6 * 3600e3);
  await until(() => el.opened.length);
  assert.deepEqual([el.boxes.length, el.opened], [2, ["https://x/page"]]);
}));

let ready = true;

test("Windows and Linux restart into an update only when you say so, and being offline is fine", () => on("win32", async () => {
  Object.assign(el, { boxes: [], press: 1 });
  updates(() => null, (go) => ready && go());
  mock.timers.tick(10000);
  mock.timers.tick(6 * 3600e3);
  assert.equal(up.asked, 2);
  assert.equal(up.autoInstallOnAppQuit, true);
  up.emit("error", new Error("offline"));
  up.emit("update-downloaded", { version: "0.5.0" });
  up.emit("update-downloaded", { version: "0.5.0" });
  await settle();
  assert.deepEqual([el.boxes.length, up.restarts], [1, 0]);
  el.press = 0;
  ready = false;
  up.emit("update-downloaded", { version: "0.5.1" });
  await settle();
  assert.deepEqual([el.boxes.length, up.restarts], [2, 0]);
  ready = true;
  up.emit("update-downloaded", { version: "0.5.2" });
  await settle();
  assert.deepEqual([el.boxes.length, up.restarts], [3, 1]);
}));

test("an AppImage update never leaves you without mun", () => {
  const dir = fs.mkdtempSync(path.join(home, "apps-"));
  const got = path.join(dir, "got");
  const told = [];
  const ran = [];
  const go = (name, how, wrong) => {
    fs.mkdirSync(got, { recursive: true });
    const at = path.join(dir, name);
    const up = { installerPath: path.join(got, "mun-0.3.0-linux-x86_64.AppImage"), spawnLog: (file) => ran.push(path.basename(file)) };
    fs.writeFileSync(at, "old");
    fs.writeFileSync(up.installerPath, "new");
    const fakes = Object.entries(wrong || {}).map(([fn, code]) => {
      const real = fs[fn];
      return mock.method(fs, fn, (from, to) => {
        if (from !== up.installerPath) return real(from, to);
        if (fn === "copyFileSync") fs.writeFileSync(to, "ne");
        throw Object.assign(new Error(code), { code });
      });
    });
    swap(up, at, (text) => told.push(text));
    const ok = up.doInstall(how);
    for (const f of fakes) f.mock.restore();
    const left = Object.fromEntries(fs.readdirSync(dir).filter((f) => f !== "got").map((f) => [f, fs.readFileSync(path.join(dir, f), "utf8")]));
    for (const f of Object.keys(left)) fs.rmSync(path.join(dir, f));
    return [ok, left];
  };
  const now = { isSilent: false, isForceRunAfter: true };
  assert.deepEqual(go("mun.AppImage", now), [true, { "mun.AppImage": "new" }]);
  assert.deepEqual(go("mun-0.2.8-linux-x86_64.AppImage", now), [true, { "mun-0.3.0-linux-x86_64.AppImage": "new" }]);
  assert.deepEqual(go("mun-0.2.8.AppImage", { isSilent: true }, { renameSync: "EXDEV" }), [true, { "mun-0.3.0-linux-x86_64.AppImage": "new" }]);
  assert.deepEqual(ran, ["mun.AppImage", "mun-0.3.0-linux-x86_64.AppImage"]);
  assert.deepEqual(go("mun.AppImage", now, { renameSync: "EACCES" }), [false, { "mun.AppImage": "old" }]);
  assert.deepEqual(go("mun-0.2.8.AppImage", now, { renameSync: "EXDEV", copyFileSync: "ENOSPC" }), [false, { "mun-0.2.8.AppImage": "old" }]);
  assert.deepEqual(told, ["The new version couldn't be put in place. This one still works.", "There's no room for the new version. This one still works."]);
  assert.deepEqual(go("mun.AppImage", { isSilent: true }, { renameSync: "EACCES" }), [false, { "mun.AppImage": "old" }]);
  assert.equal(told.length, 2);
  assert.equal(ran.length, 2);
});

test("a notification says who needs you and opens the right place", () => {
  const seen = [];
  let focused = false;
  alerts({ focused: () => focused, up: () => true, open: (h) => seen.push(h) });
  const other = store.addProject("Other").id;
  store.setSettings({ project: "main" });
  const last = () => [el.shown.at(-1).title, el.shown.at(-1).body];
  send({ op: "request", request: { id: "q1", agent: "Ada", agentId: "a1", kind: "command", target: "npm test" } });
  assert.deepEqual(last(), ["Ada needs your OK", "wants to run a command"]);
  send({ op: "request", request: { id: "q2", agent: "Ada", agentId: "a1", kind: "command", target: "ls" } });
  assert.equal(el.badge, 2);
  send({ op: "answered", id: "q1" });
  assert.equal(el.badge, 1);
  el.shown.at(-1).emit("click");
  assert.deepEqual(seen, ["#/agent/a1"]);
  send({ op: "chat", msg: { to: "user", from: "Bo", text: "x".repeat(500), project: other } });
  assert.deepEqual(last(), ["Bo", `${"x".repeat(139)}…`]);
  el.shown.at(-1).emit("click");
  assert.equal(store.current(), other);
  const n = el.shown.length;
  send({ op: "chat", msg: { to: "Ada", from: "Bo", text: "hi", project: other } });
  focused = true;
  send({ op: "budget", text: "Ada has used $8 of $10." });
  focused = false;
  store.setSettings({ alerts: false });
  send({ op: "budget", text: "Ada has used $8 of $10." });
  store.setSettings({ alerts: true });
  assert.equal(el.shown.length, n);
  send({ op: "agent", agent: { id: "a1", name: "Ada", status: "error", last: "No key" } });
  send({ op: "agent", agent: { id: "a1", name: "Ada", status: "error", last: "No key" } });
  assert.equal(el.shown.length, n + 1);
  assert.deepEqual(last(), ["Ada hit an error", "No key"]);
  const race = (state, status = "open") => send({ op: "race", race: { id: "r", status, project: "main", lanes: [{ state }, { state: "done" }] } });
  race("running");
  assert.equal(el.shown.length, n + 1);
  race("done");
  race("done");
  assert.equal(el.shown.length, n + 2);
  assert.equal(last()[0], "The race is done");
});

test("one you press much later still opens its place", async () => {
  v8.setFlagsFromString("--expose-gc");
  const gc = vm.runInNewContext("gc");
  send({ op: "budget", text: "Ada has used $9 of $10." });
  const one = new WeakRef(el.shown.pop());
  await settle();
  gc();
  assert.equal(one.deref()?.body, "Ada has used $9 of $10.");
});

test("the computer stays awake while an agent works and may sleep once all are done", async () => {
  awake();
  const is = (id, status) => send({ op: "agent", agent: { id, name: id, status } });
  is("a", "idle");
  assert.equal(el.held.size, 0);
  is("a", "working");
  is("b", "limit");
  is("a", "idle");
  await wait(40);
  assert.equal(el.held.size, 1);
  send({ op: "removed", agentId: "b" });
  is("a", "working");
  await wait(40);
  assert.equal(el.held.size, 1);
  is("a", "idle");
  await wait(40);
  assert.equal(el.held.size, 0);
});
