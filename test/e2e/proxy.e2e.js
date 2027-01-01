import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { args, launch } from "./launch.js";

// an office where the only way out is a proxy the system knows about
test("mun goes out through the system's proxy", async (t) => {
  const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-office-")));
  const seen = [];
  const proxy = net.createServer((c) => c.on("error", () => {}).once("data", (d) => (seen.push(String(d).split(" ")[1]), c.end("HTTP/1.1 502 No\r\n\r\n")))).listen(0, "127.0.0.1");
  await new Promise((r) => proxy.once("listening", r));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(https?_proxy|no_proxy|all_proxy|mun_home)$/i.test(k)));
  const app = await launch({ args: [...args, `--proxy-server=127.0.0.1:${proxy.address().port}`], env: { ...env, HOME: top, USERPROFILE: top, MUN_ANTHROPIC_URL: "https://api.office.test", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  t.after(async () => {
    await app.close();
    proxy.close();
    fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  await page.locator("main h1").first().waitFor();
  await page.evaluate(() => (location.hash = "#/agents"));
  await page.getByLabel("API key").fill("sk-ant-api03-made-up");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.getByText("Couldn't reach Anthropic").waitFor();
  assert.ok(seen.includes("api.office.test:443"), `asked the proxy for ${seen.join(", ") || "nothing"}`);
});
