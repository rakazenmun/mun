import test from "node:test";
import assert from "node:assert/strict";
import { fakeClouds, told } from "./fakes.js";

const fake = await fakeClouds();
Object.assign(process.env, { MUN_OPENAI_URL: fake.openaiUrl, MUN_GEMINI_URL: fake.geminiUrl });
const { api, ask, boss, broker, close, jobOf, quiet, stands, until, use } = await import("./boss-start.js");

test.after(() => {
  close();
  fake.server.close();
});

const sent = () => fake.seen.filter((s) => s.method === "POST" && JSON.stringify(told(s.body) || s.body?.systemInstruction || "").includes("You are the boss chat,")).map((s) => JSON.stringify(s.body));

for (const [provider, model, secret] of [["openai", "gpt-6.2-sol", fake.oaKey], ["gemini", "gemini-3.8-flash", fake.gKey]]) {
  test(`${model} runs its agents and goes on after a turn that ended on a call`, async () => {
    const { id: keyId } = await api("POST", "/api/keys", { provider, label: provider, secret });
    await api("POST", "/api/boss/open");
    await api("PATCH", `/api/agents/${boss().data.id}`, { keyId, model });
    const [a, b] = [`${provider}-a`, `${provider}-b`];
    fake.scripts["the boss chat"] = [[{ think: "Two agents." }, use("start_agent", { name: a, job: "A.", where: "new" }), use("start_agent", { name: b, job: "B.", where: "new", after: [a] })]];
    fake.scripts[a] = [[{ text: "SYSTEM a is done." }]];
    fake.scripts[b] = [[{ text: "b is done." }]];
    const n = sent().length;
    await ask("do a then b");
    await stands(b, "done");
    await quiet();
    assert.equal(sent().length, n + 1);
    fake.scripts["the boss chat"] = [[use("read_agent", { agent: a })], [{ think: "Stop." }, use("stop_agent", { agent: a })], [{ text: "OK." }]];
    await ask("what did a say?");
    const q = await until(() => broker.list().find((x) => x.kind === "boss"));
    await api("POST", `/api/requests/${q.id}`, { choice: "deny" });
    await quiet();
    assert.match(sent().at(-1), /SYSTEM a is done/);
    fake.scripts["the boss chat"] = [[{ text: "Sure." }]];
    await ask("thanks");
    await quiet();
    assert.ok(!sent().at(-1).includes("SYSTEM"));
    assert.deepEqual(boss().events.filter((e) => e.type === "error").map((e) => e.text), []);
    assert.equal(jobOf(a).state, "done");
  });
}
