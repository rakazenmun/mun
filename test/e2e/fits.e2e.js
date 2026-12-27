import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-fits-"));
const mock = await mockServer();
const put = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
  fs.writeFileSync(path.join(home, file), text);
};
const folder = path.join(home, "box");
fs.mkdirSync(folder);
put("keys.json", JSON.stringify([{ id: "k1", provider: "anthropic", label: "Mine", secret: "sk-ant-test-fits-1", added: 1 }]));
put("agents.json", JSON.stringify([{ id: "a1", keyId: "k1", name: "Ada", model: "claude-test", role: "", folder, added: 1 }]));
put("agents/a1/events.jsonl", `${JSON.stringify({ type: "msg", dir: "in", from: "user", to: "Ada", text: "Tidy the folder", files: [], n: 1, at: 1, agentId: "a1" })}\n`);
put("agents/a1/history.json", JSON.stringify([{ role: "user", content: "Tidy the folder" }]));
put("agents/a1/working", "");
let app;
let page;

test.before(async () => {
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.locator("#version", { hasText: "mun" }).waitFor();
  await size(900, 600);
});

test.after(async () => {
  await app?.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

const go = (name) => page.evaluate((h) => (location.hash = h), `#/${name}`);
const size = async (w, h) => {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [w, h]);
  await page.waitForFunction((w) => Math.abs(innerWidth - w) < 40, w);
  await page.waitForTimeout(200);
};
const spot = (el) => el.evaluate((x) => x.getBoundingClientRect().toJSON());

test("an agent mun closed on needs you, with Retry under the words", async () => {
  await go("dashboard");
  await page.locator(".needs a.row", { hasText: "Ada stopped with an error: mun closed" }).click();
  const box = page.locator("#feed > .ev-error");
  const words = await spot(box.locator("b"));
  const retry = await spot(box.locator(".retry"));
  assert.ok(retry.top >= words.bottom, JSON.stringify({ words, retry }));
  assert.equal(Math.round(retry.left), Math.round(words.left));
  mock.queue.by.Ada = [[{ text: "Tidied." }]];
  await box.locator(".retry").click();
  await page.locator(".bubble", { hasText: "Tidied." }).waitFor();
  await page.locator("#live-pill .pill.idle").waitFor();
});

test("a chat stays at its end when the window gets smaller", async () => {
  mock.queue.by.Ada = [[{ text: `${"One more line of a long answer.\n\n".repeat(60)}The end.` }]];
  await size(1240, 820);
  await page.locator(".composer textarea").fill("Tell me a lot");
  await page.locator(".composer .send").click();
  const last = page.locator(".bubble p", { hasText: "The end." });
  await last.waitFor({ state: "attached" });
  await page.locator('[data-act="more"]').last().click();
  const main = page.locator("#main");
  const shown = async () => ((r, box) => r.top > 0 && r.bottom < box.top)(await spot(last), await spot(page.locator(".composer")));
  await main.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await page.waitForTimeout(100);
  assert.ok(await shown());
  await size(900, 600);
  assert.ok(await shown());
  await main.evaluate((el) => (el.scrollTop = 200));
  await page.waitForTimeout(100);
  await size(1240, 820);
  assert.ok(!(await shown()));
  await size(900, 600);
});

test("the button on an empty page sits under the text", async () => {
  await go("race");
  const words = await spot(page.locator(".empty > div"));
  const button = await spot(page.locator(".empty .btn").first());
  assert.ok(button.top >= words.bottom, JSON.stringify({ words, button }));
});

test("a long name leaves room for the dot, the word and the menu on its card", async () => {
  await page.evaluate(async () => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    await fetch("/api/agents", { method: "POST", headers, body: JSON.stringify({ keyId: "k1", name: "Quarterlyreportswriterforthefinanceteam", model: "claude-test" }) });
  });
  await go("agents");
  const card = page.locator(".card.go", { hasText: "Quarterlyreports" });
  const [name, pill, menu, box] = [await spot(card.locator(".open")), await spot(card.locator(".pill")), await spot(card.locator(".more")), await spot(card)];
  assert.ok(name.right <= pill.left && pill.right <= menu.left && menu.right <= box.right, JSON.stringify({ name, pill, menu, box }));
});

test("the router's reasons stay clear of the names, long ones too", async () => {
  const make = (name) => page.evaluate(async ([name]) => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    await fetch("/api/agents", { method: "POST", headers, body: JSON.stringify({ keyId: "k1", name, model: "claude-test" }) });
  }, [name]);
  await make("Main");
  await make("Nappy");
  const why = { Main: "The user wants the screen ability shown off, which requires capturing the sandbox Linux environment and improving the page's look with AURA.", Nappy: "Nappy's role is to style the prototype and run checks, which is next after the screenshot is done." };
  mock.queue.check = (body) => JSON.stringify({ agents: [...body.messages.at(-1).content.matchAll(/^- (\w+)/gm)].map(([, name]) => ({ name, step_in: name === "Main", reason: why[name] || "Someone else has to go first, so there is nothing to do here until the page is up." })) });
  mock.queue.by.Main = [[{ text: "On it." }]];
  await go("chat");
  await page.locator(".composer textarea").fill("page better look AURA");
  await page.locator(".composer .send").click();
  await page.locator(".bubble", { hasText: "On it." }).waitFor();
  await go("router");
  const rows = page.locator(".route").first().locator("b", { hasText: /^(Main|Nappy|Ada|Quarterly.*)$/ });
  await rows.nth(3).waitFor();
  const clear = async (how) => {
    for (const { name, words, next, box } of await rows.evaluateAll((all) => all.map((b) => {
      const text = document.createRange();
      text.selectNodeContents(b);
      const r = (x) => x.getBoundingClientRect().toJSON();
      return { name: b.textContent, words: r(text), next: r(b.nextElementSibling), box: r(b.closest(".route")) };
    }))) assert.ok(words.right <= box.right && (words.right <= next.left || words.bottom <= next.top + 1), `${how} ${name} ${JSON.stringify({ words, next })}`);
  };
  await clear("small");
  await page.evaluate(() => document.documentElement.style.setProperty("--text", "1.5"));
  await clear("big text");
  await page.evaluate(() => document.documentElement.style.removeProperty("--text"));
  await size(1240, 820);
  await clear("wide");
  await size(900, 600);
});

test("a tall form shows what went wrong, and a toast stays off its buttons", async () => {
  await go("agents");
  await page.locator('.head [data-act="add-agent"]').click();
  const sheet = page.locator("#sheet .sheet");
  await sheet.locator('[name="name"]').fill("Ada");
  await sheet.locator('[name="model"]').fill("claude-test");
  await sheet.locator(".extra summary").click();
  const save = sheet.locator(".btn.blue").last();
  await save.click();
  const err = sheet.locator(".err");
  await err.waitFor();
  const seen = async (el) => {
    const [a, b] = [await spot(el), await spot(sheet)];
    return a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
  };
  assert.ok(await seen(err));
  assert.ok(await seen(save));
  await page.evaluate(() => {
    const t = document.getElementById("toast");
    t.textContent = "Added 1 server.";
    t.hidden = false;
  });
  const [toast, button] = [await spot(page.locator("#toast")), await spot(save)];
  assert.ok(toast.bottom < button.top, JSON.stringify({ toast, button }));
});
