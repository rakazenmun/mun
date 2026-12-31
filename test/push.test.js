import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";

const home = (process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-push-")));
process.env.MUN_OUT_PORT = "47472";
process.env.MUN_TEST_MODEL = "1";
process.env.MUN_TEST_AWAY = "600";
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const { start } = await import("../src/server.js");
const store = await import("../src/store.js");
const push = await import("../src/push.js");
const broker = await import("../src/broker.js");
const { send } = await import("../src/bus.js");
const at = { host: "homepc.example.ts.net", origin: "https://homepc.example.ts.net" };
const server = await start({ port: 0, at });
const { port } = server.address();
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const un = (s) => Buffer.from(s, "base64url");

const real = globalThis.fetch;
let posts = [];
let code = 201;
globalThis.fetch = async (url, o) => {
  if (!String(url).includes("push.apple.com")) return real(url, o);
  posts.push({ url: String(url), ...o });
  return new Response(null, { status: code });
};

test.after(() => {
  globalThis.fetch = real;
  server.close();
  server.closeAllConnections();
});

function ask(method, url, { token = server.token, body, host = `localhost:${port}` } = {}) {
  return new Promise((done, fail) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, agent: false, headers: { host, "x-mun-token": token, "content-type": "application/json" } }, (res) => {
      let text = "";
      res.setEncoding("utf8").on("data", (d) => (text += d)).on("end", () => done(JSON.parse(text)));
    });
    req.on("error", fail);
    req.end(body && JSON.stringify(body));
  });
}

function phone(name) {
  const ec = crypto.createECDH("prime256v1");
  ec.generateKeys();
  const auth = crypto.randomBytes(16);
  const endpoint = `https://web.push.apple.com/${name}`;
  const body = { endpoint, keys: { p256dh: ec.getPublicKey("base64url"), auth: auth.toString("base64url") } };
  const open = (sealed) => {
    const key = (k, salt, info, n) => Buffer.from(crypto.hkdfSync("sha256", k, salt, info, n));
    const theirs = sealed.subarray(21, 86);
    const ikm = key(ec.computeSecret(theirs), auth, Buffer.concat([Buffer.from("WebPush: info\0"), ec.getPublicKey(), theirs]), 32);
    const salt = sealed.subarray(0, 16);
    const aes = crypto.createDecipheriv("aes-128-gcm", key(ikm, salt, "Content-Encoding: aes128gcm\0", 16), key(ikm, salt, "Content-Encoding: nonce\0", 12));
    aes.setAuthTag(sealed.subarray(-16));
    const text = Buffer.concat([aes.update(sealed.subarray(86, -16)), aes.final()]).toString();
    return JSON.parse(text.slice(0, text.lastIndexOf("\x02")));
  };
  return { body, endpoint, open };
}

async function signIn(name) {
  const p = phone(name);
  const { code } = await ask("POST", "/api/devices/code");
  p.token = (await ask("POST", "/api/devices", { body: { code } })).token;
  p.ask = (method, url, body) => ask(method, url, { token: p.token, host: at.host, body });
  p.id = (await p.ask("GET", "/api/state")).device;
  return p;
}

const ada = (await ask("POST", "/api/agents", { body: { keyId: "test", name: "Ada", model: "mun-test" } })).id;
const bo = (await ask("POST", "/api/agents", { body: { keyId: "test", name: "Bo", model: "mun-test" } })).id;
const wants = (id, target = "rm -rf secret-folder") => broker.ask(store.getAgentData(id), { kind: "command", target, reason: "private reason" });
const answerAll = () => broker.list().forEach((r) => broker.answer(r.id, "deny"));
const titles = (p) => posts.map((x) => p.open(x.body).notification.title);
const fresh = async () => {
  answerAll();
  await wait(700);
  posts = [];
};

test("alerts are sealed the way the standard's own example is", () => {
  const to = { key: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" };
  const out = push.seal("When I grow up, I want to be a watermelon", to, { salt: un("DGv6ra1nlYgDCS1FRnbzlw"), own: un("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"), pad: 0 });
  assert.equal(out.toString("base64url"), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});

test("only a signed in phone can turn alerts on, and only at a known service", async () => {
  const p = await signIn("known");
  assert.match((await ask("POST", "/api/push", { body: p.body })).error, /signed in with a link/);
  for (const endpoint of ["https://example.com/x", "http://web.push.apple.com/x", "https://web.push.apple.com:8443/x", "https://web.push.apple.com@127.0.0.1/x", "https://127.0.0.1/x", "https://localhost/x", "https://push.apple.com.evil.example/x", "https://evilpush.apple.com/x", "https://xfcm.googleapis.com/x", "https://storage.googleapis.com/x", "https://notify.windows.com/x", "file:///etc/passwd", "", undefined, 5]) {
    assert.match((await p.ask("POST", "/api/push", { ...p.body, endpoint })).error || `took ${endpoint}`, /doesn't know the service/);
  }
  for (const endpoint of ["https://fcm.googleapis.com/fcm/send/a", "https://updates.push.services.mozilla.com/wpush/v2/a", "https://wns2-par02p.notify.windows.com/w/?token=a", p.endpoint]) assert.deepEqual(await p.ask("POST", "/api/push", { ...p.body, endpoint }), {});
  assert.match((await p.ask("POST", "/api/push", { ...p.body, keys: { p256dh: "BAAA", auth: "AA" } })).error, /key doesn't work/);
  assert.match((await p.ask("POST", "/api/push", { endpoint: p.endpoint })).error, /key doesn't work/);
  assert.equal((await p.ask("GET", "/api/state")).devices.find((d) => d.id === p.id).alerts, true);
  assert.ok(!JSON.stringify(await p.ask("GET", "/api/state")).includes(p.endpoint));
  await p.ask("DELETE", "/api/push");
  assert.equal((await p.ask("GET", "/api/state")).devices.find((d) => d.id === p.id).alerts, false);
});

test("a waiting agent rings once, with its name and nothing of the work", async () => {
  await fresh();
  const p = await signIn("once");
  await p.ask("POST", "/api/push", p.body);
  wants(ada);
  wants(ada, "second");
  wants(bo);
  await wait(300);
  wants(ada, "third");
  await wait(300);
  assert.deepEqual(titles(p).sort(), ["Ada needs your OK", "Bo needs your OK"]);
  const [one, two] = posts;
  const note = p.open(one.body);
  assert.deepEqual(Object.keys(note.notification).sort(), ["navigate", "silent", "tag", "title"]);
  assert.equal(note.web_push, 8030);
  assert.equal(note.notification.navigate, `${at.origin}/#/agent/${ada}`);
  assert.ok(!/secret-folder|private|rm|second/.test(JSON.stringify(note)));
  assert.equal(one.body.length, two.body.length);
  assert.notEqual(one.headers.topic, two.headers.topic);
  assert.match(one.headers.topic, /^[\w-]{32}$/);
  assert.equal(one.redirect, "manual");
  const [, jwt, k] = /^vapid t=(.+), k=(.+)$/.exec(one.headers.authorization);
  const [head, body, sign] = jwt.split(".");
  const claims = JSON.parse(un(body));
  assert.equal(claims.aud, "https://web.push.apple.com");
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp < Date.now() / 1000 + 86400);
  assert.equal(k, (await p.ask("GET", "/api/state")).pushKey);
  const pub = un(k);
  const jwk = { kty: "EC", crv: "P-256", x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url") };
  assert.ok(crypto.verify("sha256", Buffer.from(`${head}.${body}`), { key: crypto.createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" }, un(sign)));
  answerAll();
  await wait(50);
  wants(ada);
  await wait(200);
  assert.equal(titles(p).filter((t) => t.startsWith("Ada")).length, 2);
  await p.ask("DELETE", "/api/push");
});

// a busy machine can stop for longer than the time that counts as away here
async function here(steps, wants) {
  for (let n = 0; n < 5; n++) {
    await fresh();
    let most = 0;
    let at = Date.now();
    const tick = async () => {
      await ask("POST", "/api/here");
      most = Math.max(most, Date.now() - at);
      at = Date.now();
    };
    await tick();
    wants();
    for (let i = 0; i < steps; i++) {
      await wait(100);
      await tick();
    }
    if (most < 400) return;
  }
}

test("nothing rings while someone is in mun, and a wait they left does", async (t) => {
  const p = await signIn("here");
  t.after(() => p.ask("DELETE", "/api/push"));
  await p.ask("POST", "/api/push", p.body);
  await here(8, () => wants(ada));
  assert.equal(posts.length, 0);
  await wait(900);
  assert.deepEqual(titles(p), ["Ada needs your OK"]);
  await here(2, () => wants(bo));
  answerAll();
  await wait(700);
  assert.equal(posts.length, 0);
});

test("messages, errors and budgets ring once until someone opens mun", async () => {
  await fresh();
  const p = await signIn("news");
  await p.ask("POST", "/api/push", p.body);
  const says = (text, o) => send({ op: "chat", msg: { from: "Ada", to: "user", text, project: "main", ...o } });
  says("the private words");
  says("more");
  says("a quiet one", { from: "Bo", quiet: true });
  send({ op: "agent", agent: { id: bo, name: "Bo", status: "budget" } });
  await wait(200);
  assert.deepEqual(titles(p).sort(), ["Ada wrote to you", "Bo reached its budget"]);
  says("again");
  await wait(200);
  assert.equal(posts.length, 2);
  wants(ada);
  await wait(200);
  assert.equal(titles(p).at(-1), "Ada needs your OK");
  answerAll();
  await ask("POST", "/api/here");
  says("seen on the computer");
  await wait(750);
  assert.equal(posts.length, 3);
  says("while away");
  await wait(200);
  assert.equal(titles(p).at(-1), "Ada wrote to you");
  await p.ask("DELETE", "/api/push");
});

test("signing a phone out stops its alerts, and so does the phone's own service", async () => {
  await fresh();
  const p = await signIn("lost");
  const q = await signIn("gone");
  await p.ask("POST", "/api/push", p.body);
  await q.ask("POST", "/api/push", q.body);
  assert.ok(fs.readFileSync(path.join(home, "devices.json"), "utf8").includes(p.endpoint));
  await ask("DELETE", `/api/devices/${p.id}`);
  assert.ok(!fs.readFileSync(path.join(home, "devices.json"), "utf8").includes(p.endpoint));
  code = 410;
  wants(ada);
  await wait(200);
  assert.deepEqual(posts.map((x) => x.url), [q.endpoint]);
  assert.ok(!fs.readFileSync(path.join(home, "devices.json"), "utf8").includes(q.endpoint));
  code = 201;
  wants(bo);
  await wait(200);
  assert.equal(posts.length, 1);
});

test("a phone that signed in again rings once, not twice", async () => {
  await fresh();
  const p = await signIn("twice");
  const again = await signIn("twice");
  await p.ask("POST", "/api/push", p.body);
  await again.ask("POST", "/api/push", again.body);
  wants(ada);
  await wait(200);
  assert.equal(posts.length, 1);
  assert.equal(again.open(posts[0].body).notification.title, "Ada needs your OK");
});

test("sounds off makes the phone's alerts silent too", async () => {
  await fresh();
  const p = await signIn("still");
  await p.ask("POST", "/api/push", p.body);
  await ask("PATCH", "/api/settings", { body: { sound: "off" } });
  wants(ada);
  await wait(200);
  assert.equal(p.open(posts.find((x) => x.url === p.endpoint).body).notification.silent, true);
});

test("the phone shows an alert with the page closed, stays silent with it open, and a press opens the agent", async () => {
  const hears = {};
  const shown = [];
  let pages = [];
  const opened = [];
  const self = {
    addEventListener: (k, fn) => (hears[k] = fn),
    clients: { matchAll: async () => pages, openWindow: async (url) => opened.push(url) },
    registration: { showNotification: async (title, o) => shown.push({ title, ...o }) },
  };
  vm.runInNewContext(fs.readFileSync(new URL("../web/sw.js", import.meta.url), "utf8"), { self });
  const fire = async (k, ev) => {
    let done;
    hears[k]({ ...ev, waitUntil: (p) => (done = p) });
    await done;
  };
  const data = { json: () => ({ web_push: 8030, notification: { title: "Ada needs your OK", navigate: `${at.origin}/#/agent/a1`, tag: "t", silent: false } }) };
  await fire("push", { data });
  assert.deepEqual([shown[0].title, shown[0].silent, shown[0].body], ["Ada needs your OK", false, undefined]);
  const press = { notification: { data: shown[0].data, close() {} } };
  await fire("notificationclick", press);
  assert.deepEqual(opened, [`${at.origin}/#/agent/a1`]);
  const told = [];
  pages = [{ visibilityState: "visible", focus: async () => {}, postMessage: (m) => told.push(m.open) }];
  await fire("push", { data });
  assert.equal(shown[1].silent, true);
  await fire("notificationclick", press);
  assert.deepEqual([told, opened.length], [[`${at.origin}/#/agent/a1`], 1]);
});
