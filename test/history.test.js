import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-history-"));
process.env.MUN_TEST_MODEL = "1";
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = server.token;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

test.after(() => server.close());

const say = (text) => ({ role: "user", content: [{ type: "text", text }] });
const reply = (text) => ({ role: "assistant", content: [{ type: "thinking", thinking: "hm", signature: "s" }, { type: "text", text }] });

test("long chats get summarized", async () => {
  const a = await api("POST", "/api/agents", { keyId: "test", name: "Long", model: "mun-test" });
  const r = agents.get(a.id);
  r.history = [];
  for (let i = 0; i < 20; i++) r.history.push(say(`ask ${i} ` + "x".repeat(100)), reply(`answer ${i} ` + "y".repeat(100)));
  let sent = "";
  const fake = {
    ask: async ({ text }) => {
      sent = text;
      return { text: "They asked 20 things.", usage: { input: 1, output: 1 } };
    },
    addUser: (h, text) => h.push({ role: "user", content: [{ type: "text", text }] }),
  };
  const key = { id: "test", provider: "anthropic" };
  assert.equal(await agents.compact(r, fake, key, 1e6, 1000), false);
  assert.equal(await agents.compact(r, fake, key, 2000, 1000), true);
  assert.match(sent, /ask 0/);
  assert.match(r.history[0].content[0].text, /^\[summary\][\s\S]*They asked 20 things\./);
  assert.equal(r.history[1].role, "assistant");
  assert.ok(r.history.length < 20);
  assert.ok(r.history.slice(0, -1).every((m) => m.role === "user" || m.content.every((b) => b.type !== "thinking")));
  assert.equal(r.history.at(-1).content[0].type, "thinking");
  assert.match(r.events.at(-1).text, /Summarized older messages/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(r.dir, "history.json"))).length, r.history.length);
  assert.equal(await agents.compact(r, fake, { id: "test", provider: "test" }, 10, 5), false);
});

test("retry picks a failed reply back up", async () => {
  const a = await api("POST", "/api/agents", { keyId: "test", name: "Again", model: "mun-test" });
  const r = agents.get(a.id);
  r.history.push({ role: "user", content: null });
  agents.retry(a.id);
  await until(() => r.status === "error");
  assert.equal(r.events.at(-1).type, "error");
  r.history = [{ role: "user", content: "[chat] user to you: hi" }];
  await api("POST", `/api/agents/${a.id}/retry`);
  await until(() => r.status === "idle" && r.events.some((e) => e.type === "msg" && e.dir === "out"));
  assert.match(r.events.findLast((e) => e.type === "msg").text, /Test reply to "hi"/);
});

test("editing a sent message reruns from there", async () => {
  const a = await api("POST", "/api/agents", { keyId: "test", name: "Edit", model: "mun-test" });
  const r = agents.get(a.id);
  const replies = () => r.events.filter((e) => e.type === "msg" && e.dir === "out").length;
  await api("POST", "/api/chat", { to: "Edit", text: "first" });
  await until(() => r.status === "idle" && replies() === 1);
  await api("POST", "/api/chat", { to: "Edit", text: "second" });
  await until(() => r.status === "idle" && replies() === 2);
  const first = r.events.find((e) => e.text === "first");
  const out = await api("POST", `/api/agents/${a.id}/rewind`, { n: first.n, text: "changed" });
  assert.deepEqual(out, {});
  await until(() => r.status === "idle" && replies() === 1);
  const text = JSON.stringify(r.history);
  assert.match(text, /user to you: changed/);
  assert.doesNotMatch(text, /first|second/);
  assert.ok(!r.events.some((e) => e.text === "second" || e.text === "first"));
  assert.match(r.events.findLast((e) => e.type === "msg").text, /Test reply to "changed"/);
  const bad = await api("POST", `/api/agents/${a.id}/rewind`, { n: r.events.findLast((e) => e.type === "msg").n, text: "x" });
  assert.match(bad.error, /can't be edited/);
});

test("a chat exports as Markdown", async () => {
  const a = await api("POST", "/api/agents", { keyId: "test", name: "Out", model: "mun-test" });
  const r = agents.get(a.id);
  await api("POST", "/api/chat", { to: "Out", text: "list my files" });
  await until(() => r.status === "idle" && r.events.some((e) => e.type === "msg" && e.dir === "out"));
  const { name, text } = await api("GET", `/api/agents/${a.id}/export`);
  assert.equal(name, "Out");
  assert.match(text, /^# Chat with Out\n\nModel: mun-test/);
  assert.match(text, /\*\*You\*\* to Out · .*\n\nlist my files/);
  assert.match(text, /> list files `\.` · done/);
  assert.match(text, /\*\*Out\*\* to You · .*\n\nDone\. list_files gave back/);
});

test("memory notes stay when the chat is cleared", async () => {
  const a = await api("POST", "/api/agents", { keyId: "test", name: "Keeper", model: "mun-test" });
  const r = agents.get(a.id);
  assert.match(agents.systemPrompt(r), /Your memory is empty/);
  await api("POST", `/api/agents/${a.id}/memory`, { note: "Ben likes short replies" });
  assert.deepEqual((await api("POST", `/api/agents/${a.id}/memory`, { note: "Repo is in ./mun" })).notes, ["Ben likes short replies", "Repo is in ./mun"]);
  assert.match((await api("POST", `/api/agents/${a.id}/memory`, { note: " " })).error, /Write the note first/);
  await api("POST", `/api/agents/${a.id}/clear`);
  const got = await api("GET", `/api/agents/${a.id}`);
  assert.equal(got.notes.length, 2);
  assert.match(agents.systemPrompt(r), /1\. Ben likes short replies\n2\. Repo is in \.\/mun/);
  assert.deepEqual((await api("DELETE", `/api/agents/${a.id}/memory/1`)).notes, ["Repo is in ./mun"]);
  assert.match((await api("DELETE", `/api/agents/${a.id}/memory/5`)).error, /There is no note 5/);
});

test("schedules pick the next time and send their message", async () => {
  const schedule = await import("../src/schedule.js");
  const at = (d, h, m) => new Date(2026, 11, d, h, m).getTime();
  assert.equal(schedule.next({ repeat: "day", time: "09:00" }, at(14, 8, 0)), at(14, 9, 0));
  assert.equal(schedule.next({ repeat: "day", time: "09:00" }, at(14, 9, 0)), at(15, 9, 0));
  assert.equal(schedule.next({ repeat: "weekday", time: "09:00" }, at(12, 10, 0)), at(14, 9, 0));
  assert.equal(schedule.next({ repeat: "week", time: "18:30", day: 3 }, at(14, 10, 0)), at(16, 18, 30));
  assert.equal(schedule.next({ repeat: "hour", time: "00:15" }, at(14, 10, 20)), at(14, 11, 15));
  assert.equal(schedule.next({ repeat: "once", at: at(14, 10, 0) }, at(14, 9, 0)), at(14, 10, 0));
  assert.equal(schedule.next({ repeat: "once", at: at(14, 10, 0), last: 1 }, at(14, 9, 0)), null);
  const a = await api("POST", "/api/agents", { keyId: "test", name: "Timer", model: "mun-test" });
  assert.match((await api("POST", `/api/agents/${a.id}/schedules`, { text: "x", repeat: "once", at: "2001-01-01T00:00:00Z" })).error, /already passed/);
  const { schedules } = await api("POST", `/api/agents/${a.id}/schedules`, { text: "check the build", repeat: "day", time: "07:00" });
  assert.equal(schedules.length, 1);
  assert.equal((await api("GET", `/api/agents/${a.id}`)).schedules[0].text, "check the build");
  const ran = [];
  const onDisk = () => JSON.parse(fs.readFileSync(path.join(home, "schedules.json"), "utf8")).find((s) => s.agentId === a.id).next;
  schedule.tick((s) => ran.push(s.text) && assert.ok(onDisk() > schedules[0].next, "saved before it runs"), schedules[0].next);
  assert.deepEqual(ran, ["check the build"]);
  assert.ok(schedule.forAgent(a.id)[0].next > schedules[0].next);
  await api("POST", `/api/agents/${a.id}/schedules`, { text: "once", repeat: "once", at: new Date(Date.now() + 60000).toISOString() });
  schedule.tick(() => {}, Date.now() + 120000);
  assert.deepEqual(schedule.forAgent(a.id).map((s) => s.text), ["check the build"]);
  assert.deepEqual((await api("DELETE", `/api/agents/${a.id}/schedules/${schedules[0].id}`)).schedules, []);
});

test("a clock change doesn't move the days after it or skip an hour", async () => {
  const schedule = await import("../src/schedule.js");
  const was = process.env.TZ;
  process.env.TZ = "America/Los_Angeles";
  const on = (...x) => new Date(...x).getTime();
  assert.equal(schedule.next({ repeat: "day", time: "02:30" }, on(2026, 2, 8, 12)), on(2026, 2, 9, 2, 30));
  assert.equal(schedule.next({ repeat: "week", time: "02:30", day: 2 }, on(2026, 2, 6, 12)), on(2026, 2, 10, 2, 30));
  const first = Date.UTC(2026, 10, 1, 8, 20);
  assert.equal(schedule.next({ repeat: "hour", time: "00:15" }, first), first + 55 * 60000);
  assert.equal(schedule.next({ repeat: "hour", time: "00:15" }, first + 36e5), first + 115 * 60000);
  if (was === undefined) delete process.env.TZ;
  else process.env.TZ = was;
});

test("old big tool results get cut for local models", () => {
  const big = "x".repeat(9000);
  const history = [
    { role: "user", content: "read it" },
    { role: "tool", content: big, tool_name: "read_file" },
    { type: "function_call_output", call_id: "c1", output: big },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: big }] },
    { role: "user", parts: [{ functionResponse: { name: "read_file", response: { output: big } } }] },
    { role: "tool", content: "small" },
    { role: "tool", content: big, tool_name: "read_file" },
  ];
  agents.shorten(history, 6);
  const cut = [history[1].content, history[2].output, history[3].content[0].content, history[4].parts[0].functionResponse.response.output];
  for (const s of cut) {
    assert.ok(s.length < 1700);
    assert.match(s, /cut this old result from 9000 characters/);
  }
  assert.equal(history[5].content, "small");
  assert.equal(history[6].content, big);
});

test("a lone agent's prompt leaves out the team rules", async () => {
  const a = await api("POST", "/api/projects", { name: "Lone" });
  const one = await api("POST", "/api/agents", { keyId: "test", name: "Lone1", model: "mun-test", project: a.id });
  assert.doesNotMatch(agents.systemPrompt(agents.get(one.id)), /router picks/);
  await api("POST", "/api/agents", { keyId: "test", name: "Lone2", model: "mun-test", project: a.id });
  assert.match(agents.systemPrompt(agents.get(one.id)), /router picks/);
});
