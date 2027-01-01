import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

// the home folders people really have: accents, spaces, signs a shell reads, OneDrive, a network drive
const win = process.platform === "win32";
const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-homes-")));
const shared = (p) => `\\\\127.0.0.1\\${p[0]}$${p.slice(2)}`;
const spots = {
  "an accent, a space and an apostrophe in the home folder": path.join(top, "Zoë O'Brien"),
  "signs a shell reads in the home folder": path.join(top, "R&D (50% #1) $HOME"),
  "a name in another script in the home folder": path.join(top, "Nguyễn 山田"),
  ...(win && fs.existsSync(shared(top)) && { "the home folder on a network drive": path.join(shared(top), "net"), "only the work on a network drive": path.join(top, "here") }),
};
const only = process.env.ONLY_HOME;

test.after(() => fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

for (const [name, user] of Object.entries(spots).filter(([n]) => !only || n.includes(only))) {
  test(`mun works with ${name}`, async (t) => {
    const work = path.join(name.startsWith("only the work") ? path.join(shared(top), "work") : user, "OneDrive - Brien", "my app");
    fs.mkdirSync(work, { recursive: true });
    const mock = await mockServer();
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(node_test_context|mun_home)$/i.test(k)));
    const app = await launch({ env: { ...env, HOME: user, USERPROFILE: user, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
    t.after(async () => {
      await app.close();
      mock.server.close();
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.locator("main h1").first().waitFor();
    assert.ok(fs.existsSync(path.join(user, ".mun", "log.txt")), "it keeps its things in that home");
    const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
      const res = await fetch(url, { method, headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: data && JSON.stringify(data) });
      return res.json();
    }, [method, url, data]);
    const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "made-up-key-for-homes" });
    for (const [who, folder, full] of [["Own", undefined, true], ["Work", work, true], ["Held", work, false]]) {
      const a = await api("POST", "/api/agents", { keyId: key.id, name: who, model: "claude-test", ...(folder && { folder }), full });
      assert.ok(a.id, a.error);
      const at = folder || a.folder;
      mock.queue.anthropic = [
        [{ tool: "write_file", input: { path: "né w/a b.txt", content: "one\n" } }],
        [{ tool: "run_command", input: { command: "echo made here > made.txt", reason: "look" } }],
        [{ tool: "read_file", input: { path: "made.txt" } }],
        [{ tool: "send_message", input: { to: "user", text: `${who} is done.` } }],
      ];
      await page.evaluate((id) => (location.hash = `#/agent/${id}`), a.id);
      await page.locator(".composer textarea").fill("go");
      await page.keyboard.press("Enter");
      const done = page.locator("#feed").getByText(`${who} is done.`);
      for (const end = Date.now() + 30000; !(await done.isVisible()) && Date.now() < end; await page.waitForTimeout(200)) await page.frameLocator("#ask").getByRole("button", { name: "Allow Once" }).click({ timeout: 300 }).catch(() => {});
      assert.ok(await done.isVisible(), await page.locator("#feed").innerText());
      assert.equal(fs.readFileSync(path.join(at, "né w", "a b.txt"), "utf8"), "one\n");
      assert.ok(fs.existsSync(path.join(at, "made.txt")), `a command of ${who} runs in its own folder`);
      assert.match(fs.readFileSync(path.join(at, "made.txt"), "utf8").replaceAll("\0", ""), /made here/);
    }
    for (const h of ["dashboard", "projects", "settings/general", "settings/devices", "plugins", "rules", "local", "old", "settings/import"]) {
      await page.evaluate((h) => (location.hash = `#/${h}`), h);
      await page.locator("main :is(h1, h2)").filter({ visible: true }).first().waitFor();
      assert.equal(await page.getByText("isn't reachable").count(), 0, h);
    }
    await page.evaluate(() => (location.hash = "#/plugins"));
    await page.locator("#plugins .plug", { hasText: "Theme Studio" }).waitFor();
    assert.deepEqual(await page.locator("#plugins .danger").allInnerTexts(), [], "Theme Studio runs");
    assert.deepEqual(errors, []);
  });
}
