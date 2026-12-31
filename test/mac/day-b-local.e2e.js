import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { open, until, newAgent, send } from "./app.js";

const model = process.env.MUN_LOCAL_MODEL || "qwen3:1.7b";
let it;
let page;
let id;
let sent;

test.before(async () => {
  it = await open("day-b-local");
  page = it.page;
});

async function pace() {
  const { calls } = await it.api("GET", `/api/agents/${id}/calls`);
  let from = sent;
  for (const c of calls) {
    it.note(`${c.kind}: ${c.input} tokens in, ${c.output} out, ${Math.round((c.at - from) / 1000)}s`);
    from = c.at;
  }
  it.note(`${Math.round((Date.now() - from) / 1000)}s since the last answer`);
}

test.afterEach(async (t) => {
  if (id) await pace();
  if (!t.passed && page) await it.snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(() => it?.close());

test(`4.3 Local Models gets Ollama and ${model}`, { timeout: 40 * 60000 }, async () => {
  await it.go("#/local");
  const row = page.locator('[data-models="local"] .row.model', { has: page.locator("b", { hasText: /^Qwen$/ }) });
  await row.waitFor();
  const tag = row.locator("input.tag");
  await tag.fill(model);
  await tag.blur();
  const mine = page.locator('[data-models="local"] .row.model', { has: page.locator(`input.tag[value="${model}"]`) });
  await mine.locator('button[data-act="pull"]').click();
  const at = Date.now();
  let last = "";
  await until(async () => {
    const now = (await page.locator("#runtime").innerText()).trim() + " | " + (await mine.innerText().catch(() => "")).replace(/\s+/g, " ");
    if (now !== last) it.note(`${Math.round((Date.now() - at) / 1000)}s ${now}`);
    last = now;
    if (/Failed/.test(now) || /couldn't|keeps dropping|didn't match/i.test(now)) throw new Error(now);
    return /Downloaded/.test(now);
  }, 35 * 60000, 2000);
  await page.locator("#runtime", { hasText: "Ollama is running inside mun." }).waitFor();
  assert.ok(fs.existsSync(path.join(it.home, "ollama", "app")));
  await it.snap("4.3-downloaded");
});

test(`4.3 a ${model} agent on the Local key writes a file with tools and costs $0`, { timeout: 40 * 60000 }, async () => {
  id = await newAgent(it, { name: "Local", key: "local", model });
  const at = (sent = Date.now());
  await send(it, "make a file called hello.txt that says hi");
  const tool = page.locator("main details.ev-tool", { hasText: "hello.txt" }).first();
  await tool.waitFor({ state: "attached", timeout: 35 * 60000 });
  it.note(`tool call after ${Math.round((Date.now() - at) / 1000)}s: ${(await tool.locator("summary").innerText()).replace(/\s+/g, " ")}`);
  const file = await until(() => fs.readdirSync(path.join(it.home, "sandboxes"), { recursive: true }).find((f) => path.basename(String(f)) === "hello.txt"), 60000);
  assert.match(fs.readFileSync(path.join(it.home, "sandboxes", String(file)), "utf8"), /hi/i);
  await page.locator("#files", { hasText: "hello.txt" }).waitFor();
  await until(async () => (await it.api("GET", "/api/state")).agents.find((a) => a.id === id)?.status === "idle", 10 * 60000, 2000);
  it.note(`done after ${Math.round((Date.now() - at) / 1000)}s`);
  await it.snap("4.3-hello");
  const agent = (await it.api("GET", "/api/state")).agents.find((a) => a.id === id);
  assert.equal(agent.provider, "ollama");
  assert.ok(agent.spent.input + agent.spent.output > 0);
  assert.equal(agent.spent.cost || 0, 0);
  await it.go("#/agents");
  const spent = page.locator(`[data-spent="${id}"]`);
  await spent.waitFor();
  assert.match(await spent.innerText(), /^Free · /);
  assert.doesNotMatch(await spent.innerText(), /\$/);
});

test("the page threw no errors", () => {
  assert.deepEqual(it.errors, []);
});
