import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-phone-")));
Object.assign(process.env, { MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_BRIDGE_WAIT: "0" });
const calls = [];
const rules = [];
const inbox = [];
let mid = 100;
const fake = http.createServer((req, res) => {
  let data = "";
  req.on("data", (c) => (data += c)).on("end", () => {
    const call = { url: req.url, method: req.method, body: data ? JSON.parse(data) : {} };
    calls.push(call);
    const send = (code, x) => res.writeHead(code, { "content-type": "application/json" }).end(x === undefined ? undefined : JSON.stringify(x));
    const i = rules.findIndex(([re, code, body, left = 1]) => re.test(`${req.method} ${req.url}`) && left > 0);
    if (i >= 0) {
      const [[, code, body]] = rules.splice(i, 1);
      return send(code, body);
    }
    if (req.url === "/dc/users/@me") return send(200, { username: "munbot" });
    if (req.url === "/dc/users/@me/channels") return send(200, { id: "555" });
    if (req.url.startsWith("/dc/users/")) return send(200, { username: "ben", global_name: "Ben" });
    if (/limit=1$/.test(req.url)) return send(200, [{ id: "10" }]);
    if (/after=/.test(req.url)) return send(200, inbox.splice(0));
    if (req.method === "PATCH") return send(204);
    if (/getMe/.test(req.url)) return send(200, { ok: true, result: { username: "mun_bot" } });
    send(200, { id: String(++mid), ok: true, result: [] });
  });
});
await new Promise((ok) => fake.listen(0, "127.0.0.1", ok));
const host = `http://127.0.0.1:${fake.address().port}`;
Object.assign(process.env, { MUN_TELEGRAM_API: `${host}/tg`, MUN_DISCORD_API: `${host}/dc` });
const store = await import("../src/store.js");
const agents = await import("../src/agent.js");
const broker = await import("../src/broker.js");
const bridge = await import("../src/bridge.js");
const { send } = await import("../src/bus.js");
bridge.boot();

const ada = agents.create({ name: "Ada", keyId: "test", model: "mun-test" });
const bo = agents.create({ name: "Bo Lee", keyId: "test", model: "mun-test" });
const me = "111111111111111111";
const until = async (fn) => {
  for (let i = 0; i < 500 && !fn(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(fn());
};
const said = () => calls.filter((c) => c.method === "POST" && c.url === "/dc/channels/555/messages").map((c) => c.body.content);
const ask = (more) => {
  const wait = broker.ask(ada, { kind: "command", target: "ls", ...more });
  return { wait, id: broker.list().at(-1).id };
};
const say = (text, ref) => bridge.handle(text, ref, "telegram");

test.beforeEach(() => {
  for (const x of [ada, bo]) agents.pause(x.id);
});
test.after(() => {
  bridge.shutdown();
  for (const x of [ada, bo]) agents.stop(x.id);
  fake.closeAllConnections();
  fake.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("the phone can list the agents and stop them all", () => {
  assert.equal(say("/agents"), "Ada: paused\nBo Lee: paused");
  assert.match(say("/help"), /^Write a message and the router picks who gets it/);
  const other = store.addProject("Other").id;
  const far = agents.create({ name: "Far", keyId: "test", model: "mun-test", project: other });
  agents.pause(far.id);
  agents.get(ada.id).inbox.push({ from: "user", text: "wait", hop: 0 });
  assert.equal(say(" /stop "), "Stopped every agent in this project.");
  assert.deepEqual([ada, bo, far].map((x) => agents.get(x.id).paused), [false, false, true]);
  assert.deepEqual(agents.get(ada.id).inbox, []);
});

test("a message from the phone goes to the agent it names", () => {
  const last = () => store.chatLog().at(-1);
  assert.equal(say("@bo lee, look at this"), null);
  assert.deepEqual([last().to, last().text, last().typed], ["Bo Lee", "look at this", true]);
  assert.equal(say("Ada: and this"), null);
  assert.deepEqual([last().to, last().text], ["Ada", "and this"]);
  assert.equal(say("@Zed hi"), "No agent called Zed. Try Ada, Bo Lee.");
  assert.equal(say("Ada wrote it"), null);
  assert.equal(last().to, "everyone");
  assert.equal(say("   "), null);
});

test("each answer from the phone says what happened", async () => {
  const one = ask();
  assert.equal(say("yes"), "Reply to the ask itself to answer it.");
  assert.equal(say("allow", ""), "That message isn't a waiting ask.");
  assert.equal(say("Allow.", one.id), "Allowed once: Ada.");
  assert.equal((await one.wait).choice, "once");
  assert.equal(say("allow", one.id), "That ask already ended.");
  const two = ask();
  assert.equal(say("deny, too slow", two.id), "Denied: Ada. It got your reason.");
  assert.deepEqual(await two.wait, { choice: "deny", why: "too slow" });
  const plan = ask({ kind: "plan", detail: "1. Look" });
  assert.equal(say("always", plan.id), "Plans take go ahead or not yet.");
  assert.equal(say("not yet", plan.id), "Not yet: Ada.");
  assert.equal((await plan.wait).choice, "deny");
  const go = ask({ kind: "plan", detail: "1. Look" });
  assert.equal(say("go ahead", go.id), "Go ahead: Ada.");
  await go.wait;
  const rule = ask({ rule: "Touch main" });
  assert.equal(say("always", rule.id), "Your rule says to ask each time, so this takes allow or deny.");
  assert.equal(say("no", rule.id), "Denied: Ada.");
  await rule.wait;
  const always = ask({ target: "pwd" });
  assert.equal(say("always", always.id), "Allowed always: Ada.");
  assert.equal(broker.allowed(ada, "command", "pwd"), true);
  assert.deepEqual(broker.list(), []);
});

test("Discord problems read as what to do about them", async () => {
  const no = (input, why) => assert.rejects(bridge.connect("discord", { token: "t", owner: me, ...input }), why);
  await no({ token: " " }, /Paste the bot token/);
  await no({ owner: "ben" }, /Paste your Discord user ID/);
  rules.push([/users\/@me$/, 401, {}]);
  await no({}, /Discord turned down that bot token/);
  rules.push([/users\/1/, 404, {}]);
  await no({}, /can't find that user ID/);
  rules.push([/@me\/channels/, 403, { message: "x" }]);
  await no({}, /can't message you\. Share a server with it/);
  rules.push([/@me\/channels/, 400, { code: 50007, message: "x" }]);
  await no({}, /can't message you/);
  rules.push([/@me\/channels/, 400, { message: "Odd thing" }]);
  await no({}, /^Error: Odd thing$/);
  await assert.rejects(bridge.connect("pigeon", { token: "t" }), /Pick Telegram or Discord/);
  await assert.rejects(bridge.connect("telegram", { token: "" }), /Paste the bot token/);
  assert.deepEqual(bridge.view(), {});
  assert.deepEqual(store.load("bridge.json", {}), {});
});

test("Discord gets each message once, in order, when it's busy or down for a moment", async () => {
  await bridge.connect("discord", { token: "t", owner: me });
  assert.deepEqual(bridge.view().discord, { bot: "munbot", owner: "Ben", paired: true, code: "", locked: false, error: "" });
  await until(() => said().length === 1);
  rules.push([/POST .*messages/, 429, { retry_after: 0.01 }], [/POST .*messages/, 500, {}], [/after=/, 500, {}]);
  for (const text of ["one", "two", "three"]) send({ op: "chat", msg: { from: "Ada", to: "user", text, project: "main" } });
  await until(() => said().filter((t) => /three/.test(t)).length);
  const got = said().slice(1);
  assert.deepEqual(got, ["Ada (Main): one", "Ada (Main): one", "Ada (Main): one", "Ada (Main): two", "Ada (Main): three"]);
  await until(() => bridge.view().discord.error === "");
});

test("words you send on Discord arrive in the order you wrote them, and a stranger's never do", async () => {
  const msg = (id, content, author = me) => ({ id, content, author: author && { id: author } });
  inbox.push(msg("9999999999999999999", "@Ada two"), msg("999", "@Ada one"), msg("1000", "@Ada nope", "222"), msg("1001", "@Ada nope", ""));
  await until(() => store.chatLog().at(-1).text === "two");
  assert.deepEqual(store.chatLog().slice(-2).map((m) => m.text), ["one", "two"]);
  assert.ok(!store.chatLog().some((m) => m.text === "nope"));
  await until(() => calls.at(-1).url.includes("after=9999999999999999999"));
});

test("an ask on the phone shows what it's for and how it ended", async () => {
  const { wait, id } = ask({ kind: "web", target: "a.com", detail: "https://a.com/x", reason: "docs" });
  await until(() => /reach a\.com/.test(said().at(-1)));
  assert.equal(said().at(-1), "Ada wants to reach a.com:\nhttps://a.com/x\n\nReason: docs\n\nReply to this message with allow, always or deny. You can say why after deny.");
  broker.answer(id, "deny", "not that one");
  await wait;
  await until(() => calls.some((c) => c.method === "PATCH"));
  assert.equal(calls.findLast((c) => c.method === "PATCH").body.content, "Ada wants to reach a.com:\nhttps://a.com/x\n\nReason: docs\n\nDenied. Reason: not that one");
  const test1 = ask({ test: true, target: "npm test", detail: "Ada's copy" });
  await until(() => /ready to test/.test(said().at(-1)));
  assert.match(said().at(-1), /^Ada has a copy ready to test:\nnpm test\n\nAda's copy\n/);
  broker.answer(test1.id, "once");
  await test1.wait;
  bridge.disconnect("discord");
  const n = said().length;
  send({ op: "chat", msg: { from: "Ada", to: "user", text: "gone", project: "main" } });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(said().length, n);
  assert.deepEqual(store.load("bridge.json", {}), {});
});
