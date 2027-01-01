import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-rough-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
const store = await import("../src/store.js");
const { md } = await import("../web/md.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(check, ms = 20000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) {
    const out = await check();
    if (out) return out;
  }
  throw new Error("timed out");
}

test.after(() => {
  server.close();
  mock.server.close();
});

const key = await api("POST", "/api/keys", { provider: "anthropic", label: "one", secret: "sk-ant-first-key-1" });
const early = await api("POST", "/api/chat", { to: "everyone", text: "hello?" });
const make = async (name, more) => agents.get((await api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", full: true, ...more })).id);
const say = (text) => [{ text }];
const rest = (r) => until(() => !r.running && !r.inbox.length && !["working", "waiting"].includes(r.status));
const sent = (name) => mock.seen.filter((s) => s.url.startsWith("/v1/messages") && JSON.stringify(s.body.system).includes(`You are ${name},`)).map((s) => s.body);
const last = (r) => r.events.findLast((e) => ["msg", "error"].includes(e.type));
const upload = (name, type, data) => api("POST", "/api/uploads", { name, type, data: Buffer.from(data).toString("base64") });
const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(20)]);

async function tell(r, text, files) {
  const m = await api("POST", "/api/chat", { to: r.data.name, text, files });
  assert.ok(!m.error, m.error);
  await rest(r);
}

// a company's own no, for every request that still has the thing in it
const refuse = (test, message) => (mock.queue.fail.anthropic = (body) => (test(JSON.stringify(body.messages)) ? { status: 400, message } : null));
const calm = () => delete mock.queue.fail.anthropic;
const pics = (s) => s.split('"type":"image"').length - 1;

test("a picture a company can't read is taken out once, and nothing is asked twice", async () => {
  const r = await make("Ada");
  mock.queue.by.Ada = [say("hi"), say("It was too tall."), say("still here")];
  await tell(r, "hello");
  const tried = [];
  refuse((s) => (tried.push(pics(s)), pics(s)), "messages.2.content.0.image.source.base64.data: At least one of the image dimensions exceed max allowed size: 8000 pixels");
  const f = await upload("tall.png", "image/png", png);
  await tell(r, "what's this?", [f.id]);
  assert.equal(last(r).text, "It was too tall.");
  await tell(r, "never mind");
  assert.equal(last(r).text, "still here");
  assert.deepEqual(tried, [1, 0, 0]);
  assert.equal(r.events.some((e) => e.type === "error"), false);
  const body = JSON.stringify(sent("Ada").at(-1).messages);
  assert.match(body, /what's this\?/);
  assert.equal(body.split("picture was here").length, 2);
  calm();
});

test("a picture refused in words mun doesn't know leaves the chat too", async () => {
  const r = await make("Al");
  mock.queue.by.Al = [say("still here")];
  const tried = [];
  refuse((s) => (tried.push(pics(s)), pics(s)), "messages.0.content.0.image: this one is odd");
  const f = await upload("odd.png", "image/png", png);
  await tell(r, "what's this?", [f.id]);
  assert.equal(last(r).text, "Anthropic couldn't read the picture or PDF in this chat, so mun took it out.");
  assert.match(last(r).fix, /It said: .*this one is odd\. You can go on/);
  await tell(r, "never mind");
  assert.equal(last(r).text, "still here");
  assert.deepEqual(tried, [1, 0]);
  assert.equal(JSON.stringify(sent("Al").at(-1).messages).split("picture or PDF was here").length, 2);
  calm();
});

test("the 21st big screenshot takes old ones out and still gets its answer", async () => {
  const r = await make("Bo");
  let no = 0;
  refuse((s) => pics(s) > 20 && ++no, "messages.9.content.0.image.source.base64.data: At least one of the image dimensions exceed max allowed size for many-image requests: 2000 pixels");
  mock.queue.by.Bo = Array.from({ length: 21 }, (_, i) => say(`seen ${i}`));
  const f = await upload("s.png", "image/png", png);
  for (let i = 0; i < 21; i++) await tell(r, `shot ${i}`, [f.id]);
  assert.equal(last(r).text, "seen 20");
  assert.equal(no, 1);
  assert.equal(r.events.some((e) => e.type === "error"), false);
  assert.equal(pics(JSON.stringify(sent("Bo").at(-1).messages)), 10);
  calm();
});

test("a paste too long for the model goes in a file and gets an answer", async () => {
  const r = await make("Cy");
  refuse((s) => s.length > 200000, "prompt is too long: 250000 tokens > 200000 maximum");
  mock.queue.by.Cy = [say("hi"), say("found it"), say("yes")];
  await tell(r, "hello");
  const long = `${"a line of the log\n".repeat(20000)}the end`;
  await tell(r, long);
  assert.equal(last(r).text, "found it");
  const at = path.join(r.data.folder, "attachments", "long message.txt");
  assert.match(fs.readFileSync(at, "utf8"), /a line of the log\n[\s\S]*the end$/);
  const body = JSON.stringify(sent("Cy").at(-1).messages);
  assert.match(body, /All of it is in attachments\/long message\.txt/);
  assert.match(body, /the end/);
  await tell(r, "and now?");
  assert.equal(last(r).text, "yes");
  calm();
});

test("a long chat that fills the model sooner than mun counts gets summed up and goes on", async () => {
  const r = await make("Di");
  refuse((s) => s.length > 60000, "prompt is too long: 250000 tokens > 200000 maximum");
  const was = mock.queue.check;
  mock.queue.check = () => "They talked about 山.";
  mock.queue.by.Di = Array.from({ length: 14 }, (_, i) => say(`答${i}`));
  for (let i = 0; i < 14; i++) await tell(r, `${i} ${"山".repeat(5000)}`);
  assert.equal(last(r).text, "答13");
  assert.ok(r.events.some((e) => e.text?.startsWith("Summarized older messages")));
  assert.match(JSON.stringify(sent("Di").at(-1).messages), /They talked about 山/);
  mock.queue.check = was;
  calm();
});

test("half an emoji or a reply of only line breaks never reaches a company", async () => {
  const r = await make("Ed");
  const half = (s) => /\\ud[89ab]..(?!\\ud[c-f])/i.test(s);
  refuse((s) => half(s) || /"text":"\\n\\n"/.test(s), "The request body is not valid JSON: no low surrogate in string");
  fs.writeFileSync(path.join(r.data.folder, "e.txt"), `a${"😀".repeat(40000)}`);
  mock.queue.by.Ed = [[{ text: "\n\n" }, { tool: "read_file", input: { path: "e.txt" } }], say("read it"), say("next"), say("third")];
  await tell(r, "read e.txt");
  assert.equal(last(r).text, "read it");
  assert.equal(r.events.some((e) => e.type === "text" && !e.text.trim()), false);
  await tell(r, "b");
  await tell(r, "c");
  assert.equal(last(r).text, "third");
  await api("POST", `/api/agents/${r.data.id}/memory`, { note: `x${"😀".repeat(300)}` });
  r.memo = null;
  mock.queue.by.Ed = [say("fourth")];
  await tell(r, "d");
  assert.ok(sent("Ed").at(-1).system[0].text.isWellFormed());
  calm();
});

test("Keep Going goes on with a job that was cut short, also when the test already passes", async () => {
  const r = await make("Fi");
  fs.writeFileSync(path.join(r.data.folder, "ok.js"), "");
  let go;
  mock.queue.by.Fi = [Object.assign(say("too late"), { when: new Promise((done) => (go = done)) }), [{ tool: "write_file", input: { path: "new.txt", content: "the job" } }], say("done")];
  await api("POST", `/api/agents/${r.data.id}/goal`, { text: "write new.txt", command: "node ok.js", tries: 3 });
  await until(() => sent("Fi").length === 1);
  agents.stop(r.data.id);
  await until(() => !r.running);
  go();
  const goal = async () => (await api("GET", "/api/state")).goals.find((g) => g.agentId === r.data.id);
  assert.equal((await goal()).state, "stop");
  await api("POST", `/api/agents/${r.data.id}/goal/again`);
  await until(async () => (await goal()).state === "pass");
  assert.equal(fs.readFileSync(path.join(r.data.folder, "new.txt"), "utf8"), "the job");
});

test("a message you stopped before it was read can be edited", async () => {
  const r = await make("Gus");
  let go;
  mock.queue.by.Gus = [Object.assign(say("late"), { when: new Promise((done) => (go = done)) }), say("got it")];
  await api("POST", "/api/chat", { to: "Gus", text: "first" });
  await until(() => sent("Gus").length === 1);
  await api("POST", "/api/chat", { to: "Gus", text: "secnd" });
  agents.stop(r.data.id);
  await until(() => !r.running);
  go();
  mock.queue.by.Gus = [say("got it"), say("better")];
  await tell(r, "third");
  const ev = r.events.find((e) => e.text === "secnd");
  assert.deepEqual(await api("POST", `/api/agents/${r.data.id}/rewind`, { n: ev.n, text: "second" }), {});
  await rest(r);
  assert.equal(last(r).text, "better");
  assert.deepEqual(r.events.filter((e) => e.type === "msg" && e.dir === "in").map((e) => e.text), ["first", "third", "second"]);
});

test("a message to everyone waits out a moment without wifi", async () => {
  const p = await api("POST", "/api/projects", { name: "Wifi" });
  const r = await make("Hal", { project: p.id });
  await make("Ivy", { project: p.id });
  const was = mock.queue.check;
  let n = 0;
  mock.queue.fail.anthropic = () => (n++ < 2 ? { status: 503 } : null);
  mock.queue.check = () => JSON.stringify({ Hal: { reason: "his part", step_in: true }, Ivy: { reason: "no", step_in: false } });
  mock.queue.by.Hal = [say("on it")];
  await api("POST", "/api/chat", { to: "everyone", text: "who can fix this", project: p.id });
  await until(() => last(r)?.text === "on it");
  assert.equal(store.chatLog().some((m) => m.project === p.id && m.from === "mun"), false);
  mock.queue.check = was;
  calm();
});

test("text over the limit says what to do", async () => {
  assert.match((await api("POST", "/api/chat", { to: "Ada", text: "x".repeat(3e6) })).error, /too long for mun to take at once/);
});

test("an upload keeps its ending and gets the kind it really is", async () => {
  const long = await upload(`${"a very long paper name ".repeat(9)}.docx`, "application/octet-stream", "x");
  assert.equal(long.name.length, 120);
  assert.match(long.name, /\.docx$/);
  assert.equal((await upload("a.png", "image/png", Buffer.from("ffd8ffe000104a46494600", "hex"))).type, "image/jpeg");
  const phone = await upload("a.jpg", "image/jpeg", Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic")]));
  assert.deepEqual([phone.type, phone.image], ["image/heic", false]);
  assert.equal((await upload("two\nlines.txt", "text/plain", "x")).name, "two lines.txt");
});

test("an agent that's gone or has far too long a name gets a plain answer", async () => {
  for (const [method, url] of [["POST", "pause"], ["POST", "clear"], ["POST", "retry"], ["POST", "schedules"], ["GET", "export"]]) assert.equal((await api(method, `/api/agents/nope/${url}`, method === "POST" ? { text: "x", repeat: "day" } : undefined)).error, "No such agent.");
  assert.equal(store.listSchedules().length, 0);
  assert.equal((await api("POST", "/api/agents", { keyId: key.id, name: "x".repeat(300), model: "m" })).error, "Keep the name under 80 characters.");
});

test("older steps of a long job can be read", async () => {
  const r = await make("Jo");
  for (let i = 0; i < 1000; i++) agents.addEvent(r, { type: "note", text: `step ${i}` });
  const all = await api("GET", `/api/agents/${r.data.id}`);
  assert.equal(all.older, true);
  const one = await api("GET", `/api/agents/${r.data.id}/older/${all.events[0].n}`);
  const two = await api("GET", `/api/agents/${r.data.id}/older/${one.events[0].n}`);
  assert.deepEqual([one.events.at(-1).n, one.more, two.events[0].text, two.more], [all.events[0].n - 1, true, "step 0", false]);
});

test("a list in Arabic has its dots on the right", () => {
  assert.match(md("- بند أول\n- بند ثان"), /^<ul dir="rtl">/);
  assert.match(md("- one بند"), /^<ul>/);
});

test("a schedule that comes up again while its agent rests isn't piled up", async () => {
  const r = await make("Kim");
  agents.pause(r.data.id);
  for (let i = 0; i < 5; i++) agents.timed(r, "check the build");
  agents.timed(r, "something else");
  assert.deepEqual(r.inbox.map((m) => m.text), ["(Scheduled) check the build", "(Scheduled) something else"]);
  mock.queue.by.Kim = [say("checked"), say("checked again")];
  agents.resume(r.data.id);
  await rest(r);
  agents.timed(r, "check the build");
  await rest(r);
  assert.equal(last(r).text, "checked again");
});

test("a bad picture and too many of them can leave a chat with any company", async () => {
  const { unpicture, sound } = await import("../src/agent/mend.js");
  const { refused } = await import("../src/providers/blind.js");
  const { provider } = await import("../src/providers/index.js");
  for (const id of ["openai", "gemini", "ollama", "openrouter", "anthropic"]) {
    const api = provider({ id: `k-${id}`, provider: id, label: id, secret: "made-up" });
    const pic = { name: "a.png", type: "image/png", data: "QUJD" };
    const r = { data: {}, history: [] };
    api.addUser(r.history, "old", [pic]);
    api.addReply(r.history, "ok", [{ id: "c1", name: "list_files", input: {} }]);
    api.addResults(r.history, [{ id: "c1", name: "list_files", output: "a\ud83d" }]);
    api.addUser(r.history, "new", [pic]);
    const count = () => JSON.stringify(r.history).split("QUJD").length - 1;
    const odd = { message: "image: this one is odd" };
    assert.equal(refused({ status: 400, ...odd }, r.history), false, id);
    assert.equal(unpicture(r, { status: 401, ...odd }, { provider: id }), null, id);
    assert.match(unpicture(r, { status: 400, ...odd }, { provider: id }).line, /couldn't read the picture or PDF in this chat/, id);
    assert.equal(count(), 1, `${id}: only the new one goes first`);
    sound(r.history);
    assert.ok(JSON.stringify(r.history).includes("a\ufffd"), id);
    for (let i = 0; i < 12; i++) api.addUser(r.history, `p${i}`, [pic]), api.addReply(r.history, "ok", []);
    api.addUser(r.history, "last", [pic]);
    assert.ok(refused({ status: 400, message: "image dimensions exceed max allowed size for many-image requests: 2000 pixels" }, r.history), id);
    assert.equal(count(), 10, id);
    assert.ok(r.history.every(api.own), id);
    const big = { ...pic, data: "QUJD".repeat(15e5) };
    for (let i = 0; i < 4; i++) api.addUser(r.history, `b${i}`, [big]), api.addReply(r.history, "ok", []);
    assert.ok(refused({ status: 413, message: "Request exceeds the maximum size" }, r.history), id);
    assert.equal(count(), 3e6, `${id}: the newest that fit stay`);
    assert.equal(refused({ status: 413, message: "Request exceeds the maximum size" }, r.history), false, id);
  }
  for (const message of ["You uploaded an unsupported image. Please make sure your image is valid.", "The image was specified using the image/png media type, but the image appears to be a image/jpeg image"]) {
    const history = [{ role: "user", content: [{ type: "input_image", image_url: "x" }] }];
    assert.ok(refused({ status: 400, message }, history), message);
  }
});

test("a message that comes in while an agent goes back isn't lost, and only one edit wins", async () => {
  const r = await make("Lu");
  const slow = [{ tool: "run_command", input: { command: `"${process.execPath}" -e "setTimeout(() => {}, 30000)"`, reason: "x" } }];
  for (const how of ["rewind", "back"]) {
    mock.queue.by.Lu = [slow];
    await api("POST", "/api/chat", { to: "Lu", text: `start ${how}` });
    await until(() => r.events.at(-1)?.type === "tool" && r.events.at(-1).status === "running");
    mock.queue.by.Lu = [say("ok"), say("ok"), say("ok")];
    const { n } = r.events.findLast((e) => e.text === `start ${how}`);
    const going = [1, 2].map((i) => api("POST", `/api/agents/${r.data.id}/${how}`, { n, text: `edit ${i}` }).then((x) => x.error || "ok"));
    await until(() => r.hushed);
    await agents.tell(r.data.id, `between ${how}`);
    assert.deepEqual((await Promise.all(going)).sort(), ["Lu is already going back.", "ok"], how);
    await until(() => JSON.stringify(sent("Lu").at(-1)?.messages).includes(`between ${how}`));
    await rest(r);
    const all = r.events.filter((e) => e.type === "msg" && e.dir === "in").map((e) => e.text);
    assert.ok(all.includes(`between ${how}`), all.join());
    assert.ok(!all.includes(`start ${how}`), all.join());
    assert.equal(all.filter((t) => t.startsWith("edit")).length, 1, all.join());
  }
});

test("a message nobody could read says so, and isn't kept as sent", async () => {
  assert.equal(early.error, "This project has no agents yet. Add one, then send this again.");
  assert.ok(!store.chatLog().some((m) => m.text === "hello?"));
});

test("a file with Windows line ends keeps them when an agent writes it again", async () => {
  const r = await make("Win");
  const at = path.join(r.data.folder, "a.txt");
  fs.writeFileSync(at, "one\r\ntwo\r\nthree\r\n");
  const write = (content) => [{ tool: "write_file", input: { path: "a.txt", content } }];
  mock.queue.by.Win = [[{ tool: "read_file", input: { path: "a.txt" } }], write("one\n2\nthree\n"), say("ok")];
  await api("POST", "/api/chat", { to: "Win", text: "go" });
  await rest(r);
  assert.equal(fs.readFileSync(at, "utf8"), "one\r\n2\r\nthree\r\n");
  assert.match(r.events.findLast((e) => e.name === "write_file").output, /It keeps its Windows line ends/);
  fs.writeFileSync(at, "a\r\nb\n");
  mock.queue.by.Win = [[{ tool: "read_file", input: { path: "a.txt" } }], write("a\nc\n"), say("ok")];
  await api("POST", "/api/chat", { to: "Win", text: "go" });
  await rest(r);
  assert.equal(fs.readFileSync(at, "utf8"), "a\nc\n");
});

test("a message sent while an agent goes into the archive isn't taken", async () => {
  const r = await make("Arc");
  mock.queue.by.Arc = [[{ tool: "run_command", input: { command: `"${process.execPath}" -e "setTimeout(() => {}, 30000)"`, reason: "x" } }]];
  await api("POST", "/api/chat", { to: "Arc", text: "start" });
  await until(() => r.events.at(-1)?.type === "tool" && r.events.at(-1).status === "running");
  const going = api("POST", `/api/agents/${r.data.id}/archive`);
  await until(() => r.leaving);
  assert.equal((await api("POST", "/api/chat", { to: "Arc", text: "during" })).error, "No agent has that name.");
  await api("POST", "/api/chat", { to: "everyone", all: true, text: "all of you" });
  assert.ok((await going).archived);
  assert.ok(!r.events.some((e) => ["during", "all of you"].includes(e.text)));
  assert.ok(!store.chatLog().some((m) => m.text === "during"));
  await until(() => agents.all().every((x) => !x.running));
});

test("names that look the same are the same name", async () => {
  await make("Zo\u00eb");
  for (const name of ["Zoe\u0308", "Z\u200bo\u00eb", "Zo\u00eb\u202e", "Zo\u00eb\u200d", "Z\u00ado\u00eb"]) assert.match((await api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test" })).error, /taken/, name);
});

test("a webhook as big as GitHub's biggest push starts the agent", async () => {
  const r = await make("Hook");
  const { triggers } = await api("POST", `/api/agents/${r.data.id}/triggers`, { source: "web", text: "look" });
  mock.queue.by.Hook = [say("ok")];
  const post = (id, secret) => fetch(`${base}/hook/${id}`, { method: "POST", headers: { "x-mun-secret": secret }, body: JSON.stringify({ note: "a".repeat(3e6) }) }).then((x) => x.status, () => "cut");
  assert.equal(await post(triggers[0].id, triggers[0].secret), 200);
  assert.equal(await post("nobody", "x"), "cut");
  await rest(r);
  assert.equal(last(r).text, "ok");
});

test("a message that isn't text is turned down instead of sent as [object Object]", async () => {
  const r = await make("Obj");
  mock.queue.by.Obj = [[{ tool: "send_message", input: { to: "user", text: { a: 1 } } }], say("sorry")];
  await tell(r, "go");
  assert.ok(!r.events.some((e) => e.text?.includes("[object")));
  assert.match(JSON.stringify(sent("Obj").at(-1).messages), /send_message needs 'text' as text/);
});
