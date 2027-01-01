import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { launch } from "./launch.js";
import { mockServer } from "../mock.js";
import { zip } from "../../src/office/zip.js";
import { make } from "../../src/docs.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-docs-")));
const shots = process.env.MUN_E2E_SHOTS;
const LATE = Number(process.env.MUN_E2E_LATE) || 20000;
const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const folder = path.join(top, "club");
const errors = [];
const hits = [];
let trap;
let mock;
let app;
let page;
let ada;

const deck = `# Volcanoes
A short tour

---

# What is a volcano?

- An opening in the crust
- Magma, ash and gas come out

---

# The biggest ones

| Volcano | Year |
|---|--:|
| Tambora | 1815 |
| Krakatoa | 1883 |
`;
const budget = "# Budget\nWhat,A month\nRent,$1200\nFood,$400\nTotal,=SUM(B2:B3)\n\n# Trips\nPlace,Days\nHue,3\n";
const letter = "# The heater\n\nDear Mr. Ortiz,\n\nIt broke on **December 12**.\n\n1. Come by\n2. Fix it";

const call = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
  const res = await fetch(url, { method, headers, ...(data && { body: JSON.stringify(data) }) });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error);
  return out;
}, [method, url, data]);

async function until(fn, what = "It") {
  for (const end = Date.now() + LATE; Date.now() < end; await page.waitForTimeout(50)) {
    const got = await fn();
    if (got) return got;
  }
  throw new Error(`${what} never came.`);
}

const paper = () => page.frameLocator("mun-page mun-doc iframe");
const shot = async (name) => shots && (await page.waitForTimeout(500), await page.screenshot({ path: path.join(shots, `docs-${name}.png`) }));
const idle = () => until(async () => (await call("GET", `/api/agents/${ada.id}`)).agent.status === "idle" && !mock.queue.by.Ada?.length, "The end");

async function does(steps, text) {
  mock.queue.by.Ada = [...steps.map((s) => [{ tool: s[0], input: s[1] }]), [{ text: "Done." }]];
  await call("POST", "/api/chat", { to: "Ada", text });
  await idle();
}

test.before(async () => {
  if (shots) fs.mkdirSync(shots, { recursive: true });
  fs.mkdirSync(folder);
  trap = http.createServer((req, res) => (hits.push(req.url), res.end("x")));
  await new Promise((go) => trap.listen(0, "127.0.0.1", go));
  mock = await mockServer();
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  app = await launch({ env: { ...env, MUN_HOME: path.join(top, ".mun"), MUN_CHROME_BIN: "", MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(LATE);
  page.on("pageerror", (e) => errors.push(e.stack));
  await page.waitForLoadState("domcontentloaded");
  await page.evaluate(axe);
  const key = await call("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "made-up-key-for-docs" });
  ada = await call("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-test", folder });
  await page.locator(`#side-agents [data-agent="${ada.id}"]`).click();
});

test.after(async () => {
  await app?.close().catch(() => {});
  mock?.server.close();
  trap?.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("slides an agent makes show next to the chat", async () => {
  await does([["write_file", { path: "volcanoes.pptx", content: deck }]], "Make slides about volcanoes");
  await page.locator("#page-btn").click();
  await paper().locator(".slide").nth(2).waitFor();
  assert.equal(await page.locator('mun-page [name="address"]').inputValue(), "volcanoes.pptx");
  assert.equal(await paper().locator(".slide").count(), 3);
  await paper().getByText("Tambora").waitFor();
  const box = await paper().locator(".slide").first().boundingBox();
  assert.ok(Math.abs(box.width / box.height - 16 / 9) < 0.02, "the slide has the wrong shape");
  await shot("slides");
});

test("a page beside the chat is no taller than the window", async () => {
  const [needs, has] = await page.evaluate(() => {
    const [main, feed] = ["main", "feed"].map((id) => document.getElementById(id));
    feed.hidden = true;
    const out = [main.scrollHeight, main.clientHeight];
    feed.hidden = false;
    return out;
  });
  assert.ok(needs <= has, `${needs} in ${has}`);
});

test("a change shows at once, and undo takes it back", async () => {
  await does([["edit_file", { path: "volcanoes.pptx", old: "A short tour", new: "For class 7B" }]], "Say it's for class 7B");
  await paper().getByText("For class 7B").waitFor();
  const { changes } = await call("GET", `/api/agents/${ada.id}/changes`);
  const seen = await call("GET", `/api/agents/${ada.id}/changes/${changes.at(-1).id}/0`);
  assert.deepEqual(seen.lines.filter((l) => l.t !== " " && l.t !== "gap").map((l) => [l.t, l.s ?? l.text]), [["-", "A short tour"], ["+", "For class 7B"]]);
  await call("POST", `/api/agents/${ada.id}/undo`, { change: changes.at(-1).id });
  await paper().getByText("A short tour").waitFor();
});

test("a sheet shows its numbers and its tabs", async () => {
  await does([["write_file", { path: "budget.xlsx", content: budget }]], "Make a budget");
  await page.locator('#files [data-path="budget.xlsx"]').first().evaluate((el) => el.click());
  await paper().getByText("$1,600").waitFor();
  assert.equal(await paper().getByText("$1,600").getAttribute("title"), "=SUM(B2:B3)");
  await shot("sheet");
  await page.locator(".doc-tabs button", { hasText: "Trips" }).click();
  await paper().getByText("Hue").waitFor();
  assert.ok(await paper().getByText("$1,600").isHidden());
  await page.evaluate(() => Promise.all(document.getAnimations().filter((x) => x.effect.getComputedTiming().endTime !== Infinity).map((x) => x.finished.catch(() => {}))));
  const found = await page.evaluate(async () => (await window.axe.run("mun-page", { resultTypes: ["violations"], iframes: false })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)}`)));
  assert.deepEqual(found, []);
});

test("pointing at a line tells the agent which one", async () => {
  await does([["write_file", { path: "letter.docx", content: letter }]], "Write the letter");
  await page.locator('#files [data-path="letter.docx"]').first().evaluate((el) => el.click());
  await paper().getByText("Dear Mr. Ortiz").waitFor();
  await page.locator('[data-pv="point"]').click();
  await paper().getByText("Dear Mr. Ortiz").hover();
  await page.locator(".pv-box span", { hasText: "a paragraph" }).waitFor();
  await paper().getByText("Dear Mr. Ortiz").click();
  await page.locator(".pv-ask textarea").fill("Use their first name, Luis");
  await shot("point");
  mock.queue.by.Ada = [[{ text: "Done." }]];
  await page.keyboard.press("Enter");
  await page.locator(".pv-ask").waitFor({ state: "detached" });
  await idle();
  const sent = JSON.stringify(mock.seen.at(-1).body.messages.at(-1));
  assert.match(sent, /I pointed at a paragraph in letter\.docx/);
  assert.match(sent, /> Dear Mr\. Ortiz,/);
  assert.match(sent, /Use their first name, Luis/);
  await page.keyboard.press("ArrowUp");
  await page.locator(".pv-box span", { hasText: "a heading" }).waitFor();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.locator(".pv-ask textarea").waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
});

test("a document you send opens from the chat, and it all fits a phone in the dark", async () => {
  const { data } = await make("plan.docx", "# Our plan\n\nPlant the beans.");
  const up = await call("POST", "/api/uploads", { name: "plan.docx", type: "application/octet-stream", data: data.toString("base64") });
  mock.queue.by.Ada = [[{ text: "Got it." }]];
  await call("POST", "/api/chat", { to: "Ada", text: "Here it is", files: [up.id] });
  await idle();
  await page.locator("#feed .doc", { hasText: "plan.docx" }).click();
  await page.frameLocator(".sheet mun-doc iframe").getByText("Plant the beans.").waitFor();
  await page.locator('.sheet [data-act="download"]').waitFor();
  await shot("sent");
  await page.keyboard.press("Escape");
  await page.locator(".sheet mun-doc").waitFor({ state: "detached" });
  const size = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
  await page.emulateMedia({ colorScheme: "dark" });
  await app.evaluate(({ BrowserWindow }) => (BrowserWindow.getAllWindows()[0].setMinimumSize(300, 300), BrowserWindow.getAllWindows()[0].setSize(420, 800)));
  await page.evaluate(() => document.querySelector("mun-page").go("volcanoes.pptx"));
  await paper().locator(".slide").nth(2).waitFor();
  await until(async () => (await page.evaluate(() => innerWidth)) < 500, "The narrow window");
  const [slide, view] = [await paper().locator(".slide").first().boundingBox(), await page.locator("mun-page").boundingBox()];
  assert.ok(slide.x >= view.x && slide.x + slide.width <= view.x + view.width, "the slide sticks out");
  await shot("phone");
  await page.emulateMedia({ colorScheme: null });
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), size);
});

test("a made document downloads as it is, and opens in the file window from the team chat", async () => {
  await app.evaluate(({ session }, dir) => {
    globalThis.downs = [];
    session.defaultSession.on("will-download", (ev, item) => {
      const row = { name: item.getFilename(), at: `${dir}/${globalThis.downs.length}.down` };
      globalThis.downs.push(row);
      item.setSavePath(row.at);
      item.once("done", (e, state) => (row.state = state));
    });
  }, top);
  const gets = async (press) => {
    const n = await app.evaluate(() => globalThis.downs.length);
    await press();
    const got = await until(() => app.evaluate((_, n) => globalThis.downs[n]?.state && globalThis.downs[n], n), "The download");
    return [got.name, got.state, fs.readFileSync(got.at).equals(fs.readFileSync(path.join(folder, got.name)))];
  };
  assert.deepEqual(await gets(() => page.locator('#files [data-get="budget.xlsx"]').first().evaluate((el) => el.click())), ["budget.xlsx", "completed", true]);
  mock.queue.by.Ada = [[{ tool: "send_message", input: { to: "user", text: "The slides, and `budget.xlsx` for the money.", files: ["volcanoes.pptx"] } }]];
  await call("POST", "/api/chat", { to: "Ada", text: "Send me the slides" });
  await idle();
  await page.evaluate(() => (location.hash = "#/chat"));
  const inside = page.frameLocator(".sheet mun-doc iframe");
  await page.locator("#room .doc", { hasText: "volcanoes.pptx" }).last().click();
  await inside.locator(".slide").nth(2).waitFor();
  assert.deepEqual(await gets(() => page.locator('.sheet [data-act="download"]').click()), ["volcanoes.pptx", "completed", true]);
  await page.keyboard.press("Escape");
  await page.locator(".sheet mun-doc").waitFor({ state: "detached" });
  await page.locator("#room .file-link", { hasText: "budget.xlsx" }).last().click();
  await inside.getByText("$1,600").waitFor();
  await shot("window");
  assert.deepEqual(await gets(() => page.locator('.sheet [data-act="download"]').click()), ["budget.xlsx", "completed", true]);
  await page.keyboard.press("Escape");
  await page.locator(".sheet mun-doc").waitFor({ state: "detached" });
  await page.locator(`#side-agents [data-agent="${ada.id}"]`).click();
  await page.locator("mun-page").waitFor();
});

test("a document from outside can't run anything, load anything or reach mun", async () => {
  const url = `http://127.0.0.1:${trap.address().port}`;
  const evil = `<img src=x onerror="parent.document.title='got'"><script>parent.document.title="got"</script></style></article><iframe src="${url}/a"></iframe><meta http-equiv="refresh" content="0;url=${url}/b"><link rel=stylesheet href="${url}/c">`;
  const safe = evil.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const styled = `red;background:url(${url}/d)`;
  fs.writeFileSync(path.join(folder, "evil.docx"), zip({
    "word/document.xml": `<w:document xmlns:w="${W}" xmlns:r="${rel}" xmlns:a="a" xmlns:wp="wp"><w:body><w:p><w:pPr><w:jc w:val="${styled}"/></w:pPr><w:r><w:rPr><w:color w:val="${styled}"/><w:sz w:val="${styled}"/></w:rPr><w:t>${safe}</w:t></w:r></w:p><w:p><w:hyperlink r:id="rId1"><w:r><w:t>press me</w:t></w:r></w:hyperlink><w:r><w:drawing><wp:docPr descr="${safe}"/><a:blip r:embed="rId2"/></w:drawing></w:r><w:r><w:drawing><a:blip r:embed="rId3"/></w:drawing></w:r></w:p></w:body></w:document>`,
    "word/_rels/document.xml.rels": `<Relationships><Relationship Id="rId1" Type="${rel}/hyperlink" Target="javascript:parent.document.title='got'" TargetMode="External"/><Relationship Id="rId2" Type="${rel}/image" Target="${url}/e.png" TargetMode="External"/><Relationship Id="rId3" Type="${rel}/image" Target="media/x.svg"/></Relationships>`,
    "word/media/x.svg": `<svg xmlns="http://www.w3.org/2000/svg" onload="parent.document.title='got'"><image href="${url}/f"/></svg>`,
  }));
  await call("POST", `/api/agents/${ada.id}/doc`, { page: "evil.docx" });
  await until(() => page.locator('#files [data-path="letter.docx"]').count());
  await page.evaluate(() => document.querySelector("mun-page").go("evil.docx"));
  await paper().getByText("press me").click();
  await page.waitForTimeout(500);
  assert.equal(await paper().locator("script, iframe, link, a, svg, [onerror], [onload]").count(), 0);
  assert.notEqual(await page.title(), "got");
  assert.deepEqual(hits, []);
  const frame = await page.locator("mun-page mun-doc iframe").evaluate((el) => {
    const s = el.contentDocument.createElement("script");
    s.textContent = "parent.document.title = 'got'";
    el.contentDocument.body.append(s);
    el.contentDocument.body.insertAdjacentHTML("beforeend", `<img src="/api/state">`);
    return el.getAttribute("sandbox");
  });
  assert.equal(frame, "allow-same-origin");
  await page.waitForTimeout(300);
  assert.notEqual(await page.title(), "got");
  assert.deepEqual(hits, []);
});

test("a document that changes while it opens doesn't leave the first one waiting", async () => {
  const said = await page.evaluate(async () => {
    const doc = document.createElement("mun-doc");
    document.body.append(doc);
    const got = (n) => ({ kind: "Word", html: `<article class="paper"><p>${n}</p></article>` });
    const all = await Promise.race([Promise.all([doc.show(got(1), "a.docx"), doc.show(got(2), "a.docx")]), new Promise((done) => setTimeout(done, 5000, "stuck"))]);
    const text = doc.frame.contentDocument.body.textContent;
    doc.remove();
    return [all, text];
  });
  assert.deepEqual(said, [[false, true], "2"]);
});

test("nothing broke along the way", () => {
  assert.deepEqual(errors, []);
});
