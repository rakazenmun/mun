import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const home = (process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-devices-")));
process.env.MUN_TEST_MODEL = "1";
process.env.MUN_OUT_PORT = "47471";
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const { start } = await import("../src/server.js");
const store = await import("../src/store.js");
const { bus } = await import("../src/bus.js");
const at = { host: "homepc.example.ts.net", origin: "https://homepc.example.ts.net" };
const server = await start({ port: 0, at });
const { port } = server.address();
const local = `localhost:${port}`;

test.after(() => {
  server.close();
  server.closeAllConnections();
});

function ask(method, url, { token, body, host = local, ...headers } = {}) {
  return new Promise((done, fail) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, agent: false, headers: { host, "content-type": "application/json", ...(token && { "x-mun-token": token }), ...headers } }, (res) => {
      let text = "";
      res.setEncoding("utf8").on("data", (d) => (text += d)).on("end", () => done({ status: res.statusCode, headers: res.headers, text, body: /^[[{]/.test(text) ? JSON.parse(text) : null })).on("error", fail);
    });
    req.on("error", fail);
    req.end(body && JSON.stringify(body));
  });
}

const code = async (o = {}) => (await ask("POST", "/api/devices/code", { token: server.token, body: o })).body.code;
const enter = (code, o) => ask("POST", "/api/devices", { body: { code }, ...o });
const signIn = async (o, h) => (await enter(await code(o), h)).body.token;
const list = async () => (await ask("GET", "/api/state", { token: server.token })).body.devices;

test("the page holds no key, sets no cookie and can't be framed", async () => {
  for (const url of ["/", `/?k=${server.token}`, "/index.html"]) {
    const res = await ask("GET", url);
    assert.equal(res.status, 200);
    assert.ok(!res.text.includes(server.token));
    assert.equal(res.headers["set-cookie"], undefined);
    assert.match(res.headers["content-security-policy"], /frame-ancestors 'none'/);
  }
  assert.equal((await ask("GET", "/api/state", { cookie: `mun=${server.token}` })).status, 401);
  assert.equal((await ask("GET", `/api/events?token=${server.token}`)).status, 401);
});

test("a link signs in one browser, once", async () => {
  const c = await code();
  assert.match(c, /^[\da-z]{5}-[\da-z]{5}$/);
  const first = await enter(c.toUpperCase().replace("-", " "));
  assert.equal(first.status, 200);
  assert.equal((await ask("GET", "/api/state", { token: first.body.token })).status, 200);
  const again = await enter(c);
  assert.equal(again.status, 401);
  assert.match(again.body.error, /wrong, used or older/);
  for (const bad of ["", "aaaaa-aaaaa", null, 5, {}, "x".repeat(900)]) assert.equal((await enter(bad)).status, 401);
  assert.equal((await ask("POST", "/api/devices/code", { body: {} })).status, 401);
});

test("a code stops working after 10 minutes", async (t) => {
  const c = await code();
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 10 * 60000 + 1);
  assert.equal((await enter(c)).status, 401);
});

test("only a hash of the key is saved, and a month without use ends it", async (t) => {
  const token = await signIn();
  const saved = fs.readFileSync(path.join(home, "devices.json"), "utf8");
  assert.ok(!saved.includes(token));
  for (const d of JSON.parse(saved)) assert.equal((await ask("GET", "/api/state", { token: d.hash })).status, 401);
  assert.equal((await ask("GET", "/api/state", { token })).status, 200);
  assert.ok(store.secrets().includes(token));
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 31 * 86400000);
  assert.equal((await ask("GET", "/api/state", { token })).status, 401);
});

test("signing a browser out ends its open page, its key and its pictures right away", async () => {
  const token = await signIn({ name: "phone" });
  const { device, pass } = (await ask("GET", "/api/state", { token })).body;
  const page = ask("GET", "/api/events", { token }).catch(() => "cut");
  for (let n = 0; n < 100 && !(await list()).find((d) => d.id === device)?.on; n++) await new Promise((r) => setTimeout(r, 20));
  assert.equal((await list()).find((d) => d.id === device).on, true);
  assert.equal((await ask("GET", `/look/${pass}/theme-studio/web.js`)).status, 200);
  await ask("DELETE", `/api/devices/${device}`, { token: server.token });
  assert.equal(await page, "cut");
  assert.equal((await ask("GET", "/api/state", { token })).status, 401);
  assert.equal((await ask("GET", `/look/${pass}/theme-studio/web.js`)).status, 401);
});

test("connecting again from the same computer takes the old place", async () => {
  const mac = { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36" };
  const old = await signIn({ name: "macbook", how: "ssh" }, mac);
  const now = await signIn({ name: "macbook", how: "ssh" }, mac);
  assert.equal((await ask("GET", "/api/state", { token: old })).status, 401);
  assert.equal((await ask("GET", "/api/state", { token: now })).status, 200);
  assert.deepEqual((await list()).filter((d) => d.how === "ssh").map((d) => d.name), ["Chrome (Mac) on macbook"]);
});

test("signing out a lost device takes everything it let in with it", async () => {
  const lost = await signIn();
  const mint = async (token) => (await ask("POST", "/api/devices/code", { token, body: {} })).body.code;
  const second = (await enter(await mint(lost))).body.token;
  const third = (await enter(await mint(second))).body.token;
  const spare = await mint(third);
  const mine = await signIn();
  const { device } = (await ask("GET", "/api/state", { token: lost })).body;
  assert.equal((await ask("DELETE", `/api/devices/${device}`, { token: server.token })).body.more, 2);
  for (const token of [lost, second, third]) assert.equal((await ask("GET", "/api/state", { token })).status, 401);
  assert.equal((await enter(spare)).status, 401);
  assert.equal((await ask("GET", "/api/state", { token: mine })).status, 200);
});

test("a laptop that connects again keeps the phone it let in", async () => {
  const laptop = await signIn({ name: "air", how: "ssh" });
  const phone = (await enter((await ask("POST", "/api/devices/code", { token: laptop, body: {} })).body.code)).body.token;
  const again = await signIn({ name: "air", how: "ssh" });
  assert.equal((await ask("GET", "/api/state", { token: laptop })).status, 401);
  assert.equal((await ask("GET", "/api/state", { token: phone })).status, 200);
  const { device } = (await ask("GET", "/api/state", { token: again })).body;
  await ask("DELETE", `/api/devices/${device}`, { token: server.token });
  assert.equal((await ask("GET", "/api/state", { token: phone })).status, 401);
});

test("other sites and other names get nothing", async () => {
  for (const host of ["evil.example", `evil.example:${port}`, "localhost.evil.example", "homepc.example.ts.net.evil.example", "127.0.0.1.nip.io"]) assert.equal((await ask("GET", "/", { host })).status, 403, host);
  for (const origin of ["https://evil.example", "http://localhost:5173", "null", `https://${local}`]) {
    assert.equal((await enter(await code(), { origin })).status, 403, origin);
    assert.equal((await ask("POST", "/api/chat", { token: server.token, origin, body: { text: "hi" } })).status, 403, origin);
  }
  assert.equal((await enter(await code(), { origin: `http://${local}` })).status, 200);
});

test("a proxy has to use the address mun was started with", async () => {
  for (const h of ["x-forwarded-for", "x-forwarded-host", "forwarded", "via"]) {
    const res = await ask("GET", "/", { [h]: "1.2.3.4" });
    assert.equal(res.status, 403);
    assert.match(res.body.error, /mun serve --at/);
  }
  const far = { host: at.host, "x-forwarded-for": "1.2.3.4" };
  assert.equal((await ask("GET", "/", far)).status, 200);
  assert.equal((await ask("GET", "/api/state", { ...far, token: server.token })).status, 401);
  assert.equal((await ask("POST", "/api/quit", { ...far, token: server.token, body: {} })).status, 401);
  assert.equal((await enter(await code(), { ...far, origin: `http://${at.host}` })).status, 403);
  const token = (await enter(await code(), { ...far, origin: at.origin })).body.token;
  const res = await ask("GET", "/api/state", { ...far, token });
  assert.equal(res.status, 200);
  assert.match(res.headers["strict-transport-security"], /max-age/);
  assert.equal(res.body.hooks, at.origin);
  assert.equal((await ask("POST", "/api/quit", { token, body: {} })).status, 401);
});

test("each tab keeps the project it has open", async () => {
  const heard = [];
  const hear = (p) => p.op === "projects" && heard.push(p);
  bus.on("out", hear);
  const one = await signIn();
  const two = await signIn();
  const p = (await ask("POST", "/api/projects", { token: one, "x-mun-tab": "a", "x-mun-project": "main", body: { name: "Shop" } })).body;
  bus.off("out", hear);
  assert.deepEqual(heard.map((h) => [h.project, h.by]), [[p.id, "a"]]);
  const task = async (token, project) => (await ask("POST", "/api/tasks", { token, "x-mun-project": project, body: { title: "x" } })).body.project;
  assert.equal(await task(two, "main"), "main");
  assert.equal(await task(one, p.id), p.id);
  assert.equal(await task(one, "gone"), p.id);
});

test("folder names come up as you type and stay names", async () => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), "mun-hint-"));
  for (const d of ["app", "apple", ".hidden", "zoo"]) fs.mkdirSync(path.join(top, d));
  fs.writeFileSync(path.join(top, "apart.txt"), "");
  const hints = async (at) => (await ask("POST", "/api/folders", { token: server.token, body: { at } })).body.folders;
  assert.deepEqual(await hints(`${top}/`), ["app", "apple", "zoo"].map((d) => `${top}/${d}`));
  assert.deepEqual(await hints(`${top}/AP`), ["app", "apple"].map((d) => `${top}/${d}`));
  assert.deepEqual(await hints(`${top}/.h`), [`${top}/.hidden`]);
  assert.deepEqual(await hints("relative/x"), []);
  assert.deepEqual(await hints(`${top}/nowhere/`), []);
  assert.equal((await ask("POST", "/api/folders", { body: { at: "/" } })).status, 401);
});

test("signing a browser out ends the screen it's watching", { skip: process.platform === "win32" }, async () => {
  const engine = path.join(home, "engine.sh");
  fs.writeFileSync(engine, `#!/bin/sh
case "$1" in
  ps) echo "$(cat "${home}/box") Up 1 second" ;;
  exec) case "$*" in *ffmpeg*pkill*|*pkill*) ;; *ffmpeg*) while :; do printf '\\377\\330x\\377\\331'; sleep 0.1; done ;; esac ;;
esac
while [ $# -gt 0 ]; do [ "$1" = --name ] && printf %s "$2" > "${home}/box"; shift; done
exit 0
`, { mode: 0o755 });
  process.env.MUN_BOX_ENGINE = engine;
  const agents = await import("../src/agent.js");
  const box = await import("../src/box.js");
  store.setSettings({ boxes: true });
  const a = agents.create({ name: "Pix", keyId: "test", model: "mun-test" });
  store.updateAgent(a.id, { screen: true });
  await box.run(store.getAgentData(a.id), "true");
  const token = await signIn();
  const { pass, device } = (await ask("GET", "/api/state", { token })).body;
  const watch = (files) => new Promise((done, fail) => http.get({ host: "127.0.0.1", port, path: `/api/agents/${a.id}/screen?files=${files}`, agent: false, headers: { host: local } }, (res) => {
    const got = { res, end: new Promise((r) => res.on("close", r)) };
    res.once("data", () => done(got)).on("error", () => {});
    if (res.statusCode !== 200) done(got);
  }).on("error", fail));
  const phone = await watch(pass);
  const mine = await watch((await ask("GET", "/api/state", { token: server.token })).body.pass);
  assert.equal(phone.res.statusCode, 200);
  await ask("DELETE", `/api/devices/${device}`, { token: server.token });
  assert.equal(await Promise.race([phone.end.then(() => "ended"), new Promise((r) => setTimeout(r, 3000, "still open"))]), "ended");
  assert.equal(mine.res.destroyed, false);
  mine.res.destroy();
  assert.equal((await watch(pass)).res.statusCode, 401);
  store.setSettings({ boxes: false });
});

test("a browser on another computer can't open files on this one", async () => {
  const agent = (await ask("POST", "/api/agents", { token: server.token, body: { keyId: "test", name: "Ada", model: "mun-test" } })).body;
  const open = async (o) => (await ask("POST", `/api/agents/${agent.id}/open`, { body: { path: "none.txt" }, ...o })).body.error;
  const see = async (o) => (await ask("GET", "/api/state", o)).body;
  const phone = { token: await signIn(), host: at.host };
  const ssh = { token: await signIn({ how: "ssh" }) };
  const tunnel = { token: await signIn() };
  for (const o of [phone, ssh, tunnel]) {
    assert.equal(await open(o), "Files only open on the computer mun runs on.");
    assert.deepEqual((await see(o)).editors, []);
  }
  assert.equal(await open({ token: server.token }), "That file is gone.");
});
