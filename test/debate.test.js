import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-debate-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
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

const find = async (id) => (await api("GET", "/api/state")).debates.find((d) => d.id === id);
const asked = (name) => mock.seen.filter((s) => s.url.startsWith("/v1/messages") && s.body?.stream && JSON.stringify(s.body.system).includes(`You are ${name},`)).map((s) => JSON.stringify(s.body.messages));

test.after(() => {
  server.close();
  mock.server.close();
});

const secret = "sk-ant-test-debate-1122334455";
let pro;
let con;
let other;

test("a debate needs a question and two different agents", async () => {
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret });
  pro = await api("POST", "/api/agents", { keyId: key.id, name: "Pro", model: "claude-test" });
  con = await api("POST", "/api/agents", { keyId: key.id, name: "Con", model: "claude-test" });
  other = await api("POST", "/api/agents", { keyId: key.id, name: "Other", model: "claude-test" });
  assert.match((await api("POST", "/api/debates", { question: " ", a: pro.id, b: con.id })).error, /question/);
  assert.match((await api("POST", "/api/debates", { question: "Tabs?", a: pro.id, b: pro.id })).error, /two different/);
  assert.match((await api("POST", "/api/debates", { question: "Tabs?", a: pro.id, b: "nope" })).error, /two agents/);
});

test("two agents argue in turns, each sees the other's points and the user's", async () => {
  mock.queue.by.Pro = [
    [{ thinking: "Tabs let people pick their width." }, { tool: "send_message", input: { to: "user", text: "Tabs respect every reader's setting." } }],
    [{ thinking: "Answer the diff point." }, { text: "Diffs look fine with tabs in any modern tool." }],
  ];
  mock.queue.by.Con = [
    [{ thinking: "Spaces look the same everywhere." }, { tool: "send_message", input: { to: "Pro", text: "Spaces look the same in every diff." } }],
    [{ thinking: "Close strong." }, { tool: "send_message", input: { to: "everyone", text: "Consistency beats choice.\n\nsend_message to user" } }],
  ];
  await api("POST", `/api/agents/${con.id}/pause`);
  const d = await api("POST", "/api/debates", { question: "Tabs or spaces?", a: pro.id, b: con.id, rounds: 2 });
  assert.equal(d.status, "running");
  assert.deepEqual(d.sides.map((s) => [s.name, s.side]), [["Pro", "For"], ["Con", "Against"]]);
  assert.match((await api("POST", "/api/debates", { question: "Again?", a: pro.id, b: con.id })).error, /already running/);

  await until(async () => (await find(d.id)).turn === 1);
  const said = await api("POST", "/api/chat", { to: "everyone", text: "What about screen readers?" });
  assert.equal(said.debate, d.id);
  await api("POST", `/api/agents/${con.id}/resume`);
  const done = await until(async () => {
    const x = await find(d.id);
    return x.status === "done" && x;
  });

  assert.deepEqual(done.entries.map((e) => (e.kind === "user" ? "user" : `${e.by} ${e.round}`)), ["Pro 1", "user", "Con 1", "Pro 2", "Con 2"]);
  assert.equal(done.entries[0].text, "Tabs respect every reader's setting.");
  assert.equal(done.entries[3].text, "Diffs look fine with tabs in any modern tool.");
  assert.equal(done.entries[4].text, "Consistency beats choice.");
  assert.ok(done.entries[0].steps.some((s) => s.type === "thinking" && s.text.includes("pick their width")));

  const conFirst = asked("Con")[0];
  assert.match(conFirst, /Tabs or spaces\?/);
  assert.match(conFirst, /You argue: Against/);
  assert.match(conFirst, /Tabs respect every reader's setting/);
  assert.doesNotMatch(conFirst, /screen readers/);
  assert.match(conFirst, /opening argument/);
  const conSecond = asked("Con")[1];
  assert.match(conSecond, /The user said: What about screen readers\?/);
  assert.match(conSecond, /Diffs look fine with tabs/);
  const proSecond = asked("Pro")[1];
  assert.match(proSecond, /Spaces look the same in every diff/);
  assert.match(proSecond, /The user said: What about screen readers\?/);
  assert.match(proSecond, /closing argument/);

  const chat = (await api("GET", "/api/state")).chat.filter((m) => m.debate === d.id);
  assert.deepEqual(chat.map((m) => `${m.from}>${m.to}`), ["user>everyone", "Pro>Con", "user>everyone", "Con>Pro", "Pro>Con", "Con>Pro"]);
  assert.equal(mock.queue.by.Pro.length + mock.queue.by.Con.length, 0);
});

test("other agents don't wake up from debate messages", async () => {
  assert.equal(asked("Other").length, 0);
  assert.ok(!mock.seen.some((s) => s.url.startsWith("/v1/messages") && !s.body?.stream));
});

test("a shared debate is one escaped page with both sides and the repo link", async () => {
  const d = (await api("GET", "/api/state")).debates.at(-1);
  const out = await api("POST", `/api/debates/${d.id}/share`, {});
  assert.equal(out.name, "Debate");
  assert.ok(out.html.startsWith("<!doctype html>"));
  assert.ok(out.html.includes("Tabs or spaces?"));
  assert.ok(out.html.includes("Consistency beats choice."));
  assert.ok(out.html.includes("What about screen readers?"));
  assert.ok(out.html.includes("pick their width"));
  assert.ok(out.html.includes('href="https://github.com/rakazenmun/mun"'));
  assert.match(out.html, /class="turn side-1"/);
  assert.ok(!out.html.includes(secret));
  assert.ok(!out.html.includes(home));
  const bare = await api("POST", `/api/debates/${d.id}/share`, { thinking: false });
  assert.ok(!bare.html.includes("pick their width"));
});

test("an agent that says nothing gets one nudge, then the debate stops", async () => {
  mock.queue.by.Pro = [[{ thinking: "Hmm." }], [{ thinking: "Still nothing." }]];
  const d = await api("POST", "/api/debates", { question: "<b>Vim</b> or Emacs?", a: pro.id, b: con.id });
  const x = await until(async () => {
    const x = await find(d.id);
    return x.status === "stopped" && x;
  });
  assert.equal(x.why, "Pro didn't answer.");
  assert.match(asked("Pro").at(-1), /still your turn/);
  const out = await api("POST", `/api/debates/${d.id}/share`, {});
  assert.ok(!out.html.includes("<b>Vim</b>"));
});

test("stop ends a running debate and the next message goes to the agents as usual", async () => {
  await api("POST", `/api/agents/${pro.id}/pause`);
  const d = await api("POST", "/api/debates", { question: "Light or dark?", a: pro.id, b: con.id });
  const x = await api("POST", `/api/debates/${d.id}/stop`);
  assert.equal(x.status, "stopped");
  assert.equal(x.why, "You stopped it.");
  assert.equal((await find(d.id)).status, "stopped");
  mock.queue.by.Con = [[{ tool: "send_message", input: { to: "user", text: "Hi." } }]];
  const msg = await api("POST", "/api/chat", { to: "Con", text: "hello" });
  assert.equal(msg.debate, undefined);
  await until(async () => !mock.queue.by.Con.length);
});

test("work that comes in during a debate waits until it's over", async () => {
  mock.queue.by.Pro = [[{ tool: "send_message", input: { to: "user", text: "Tea is calm." } }]];
  mock.queue.by.Con = [[{ tool: "send_message", input: { to: "user", text: "Coffee wakes you." } }], [{ text: "On it." }], [{ text: "On it." }]];
  await api("POST", `/api/agents/${con.id}/pause`);
  const d = await api("POST", "/api/debates", { question: "Tea or coffee?", a: pro.id, b: con.id, rounds: 1 });
  await until(async () => (await find(d.id)).turn === 1);
  await api("POST", "/api/tasks", { title: "Water the plants", to: "Con" });
  assert.match((await api("POST", `/api/agents/${pro.id}/goal`, { text: "Fix it", command: "npm test" })).error, /^Pro is in a debate/);
  assert.equal((await api("GET", "/api/state")).goals.length, 0);
  await api("POST", `/api/agents/${con.id}/resume`);
  const x = await until(async () => {
    const x = await find(d.id);
    return x.status === "done" && x;
  });
  assert.deepEqual(x.entries.map((e) => e.text), ["Tea is calm.", "Coffee wakes you."]);
  await until(() => asked("Con").some((t) => /New task #\w+: Water the plants/.test(t)));
  const debate = await import("../src/debate.js");
  debate.all().at(-1).later = [{ from: "user", to: "Con", text: "Kept while mun was closed", project: "main" }];
  debate.boot();
  await until(() => asked("Con").some((t) => t.includes("Kept while mun was closed")));
});

test("a debate goes on when the speaker's budget is raised", async () => {
  const status = async (id) => (await api("GET", `/api/agents/${id}`)).agent.status;
  mock.queue.by.Pro = [Object.assign([{ thinking: "Hm." }], { usage: { input_tokens: 150000, output_tokens: 0 } })];
  const { spend } = await api("GET", `/api/agents/${pro.id}`);
  await api("PATCH", `/api/agents/${pro.id}`, { cap: spend.total.cost + 0.01 });
  const d = await api("POST", "/api/debates", { question: "Cats or dogs?", a: pro.id, b: con.id, rounds: 1 });
  await until(async () => (await status(pro.id)) === "budget");
  assert.equal((await find(d.id)).status, "running");
  mock.queue.by.Pro = [[{ tool: "send_message", input: { to: "user", text: "Cats clean themselves." } }]];
  mock.queue.by.Con = [[{ tool: "send_message", input: { to: "user", text: "Dogs guard the house." } }]];
  await api("PATCH", `/api/agents/${pro.id}`, { cap: 0 });
  const x = await until(async () => {
    const x = await find(d.id);
    return x.status !== "running" && x;
  });
  assert.equal(x.why, "");
  assert.deepEqual(x.entries.map((e) => e.text), ["Cats clean themselves.", "Dogs guard the house."]);
});

test("a debate says why it ended when an agent fails or is deleted", async () => {
  mock.queue.by.Pro = [{ fail: "Your credit balance is too low" }];
  const a = await api("POST", "/api/debates", { question: "Cats or dogs?", a: pro.id, b: con.id, rounds: 99, sideA: " Cats " });
  assert.deepEqual([a.rounds, a.sides[0].side, a.sides[1].side], [5, "Cats", "Against"]);
  const x = await until(async () => {
    const x = await find(a.id);
    return x.status === "stopped" && x;
  });
  assert.equal(x.why, "Pro hit an error.");
  assert.ok(x.end >= x.at);
  await api("POST", `/api/agents/${pro.id}/pause`);
  const temp = await api("POST", "/api/agents", { keyId: pro.keyId, name: "Temp", model: "claude-test" });
  const b = await api("POST", "/api/debates", { question: "Sun or rain?", a: pro.id, b: temp.id });
  await api("DELETE", `/api/agents/${temp.id}`);
  assert.equal((await find(b.id)).why, "One of the agents was deleted.");
  assert.equal((await find(b.id)).status, "stopped");
});

test("only the agent whose turn it is can speak in a debate", async () => {
  await api("POST", `/api/agents/${pro.id}/pause`);
  const d = await api("POST", "/api/debates", { question: "Left or right?", a: pro.id, b: con.id });
  const agents = await import("../src/agent.js");
  assert.throws(() => agents.post({ from: "Con", to: "user", text: "Me first", project: "main" }), /It's Pro's turn/);
  assert.equal((await find(d.id)).entries.length, 0);
  await api("POST", `/api/debates/${d.id}/stop`);
});
