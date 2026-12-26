import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { chromium } from "playwright-core";
import { mockServer } from "../mock.js";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const [cmd, ...args] = process.argv.slice(2);
const web = args.includes("web");
const port = await new Promise((done) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => {
    const p = s.address().port;
    s.close(() => done(p));
  });
});
const mock = await mockServer();
const home = fs.mkdtempSync(path.join(os.homedir(), "my home "));
const bin = path.join(home, "bin");
const opened = path.join(home, "opened.txt");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "xdg-open"), `#!/bin/sh\necho "$1" >> "${opened}"\n`, { mode: 0o755 });

async function until(what, fn, ms = 30000) {
  const end = Date.now() + ms;
  for (;;) {
    const got = await (async () => fn())().catch(() => null);
    if (got) return got;
    if (Date.now() > end) throw new Error(`${what} didn't happen`);
    await wait(200);
  }
}

let said = "";
const env = { TERM: "dumb", ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, MUN_OLLAMA_HOST: mock.url, MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_NO_OPEN: "", PORT: String(port) };
const app = spawn(cmd, web ? args : [...args, `--remote-debugging-port=${port}`], { env, detached: true });
for (const s of [app.stdout, app.stderr]) s.on("data", (d) => (said += d));
app.on("error", (e) => (said += e.message));

let ok = false;
try {
  let url;
  let page;
  if (web) url = (await until("The web link", () => /running at (\S+)/.exec(said)))[1];
  else {
    const browser = await until("The window", () => chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 2000 }));
    page = await until("The page", () => browser.contexts()[0].pages().find((p) => p.url().startsWith("http://127.0.0.1")));
    await page.locator('form.quick[data-form="try"]').waitFor({ timeout: 15000 });
    url = page.url();
  }
  const at = new URL(url);
  const token = page ? await page.locator('meta[name="mun-token"]').getAttribute("content") : at.searchParams.get("k");
  const headers = { "x-mun-token": token, "content-type": "application/json" };
  const api = async (method, to, data) => {
    const res = await fetch(at.origin + to, { method, headers, body: data && JSON.stringify(data) });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error);
    return out;
  };

  mock.queue.tags.push("small:1b");
  const ada = await api("POST", "/api/agents", { keyId: "local", name: "Ada", model: "small:1b", role: "Helper" });
  mock.queue.ollama.push([{ tool: "run_command", input: { command: "echo hi > made.txt", reason: "try it" } }], [{ tool: "send_message", input: { to: "user", text: "It works." } }], [{ text: "" }]);
  await api("POST", "/api/chat", { to: "Ada", text: "make a file" });
  const ask = await until("The ask", async () => (await api("GET", "/api/state")).requests[0]);
  await api("POST", `/api/requests/${ask.id}`, { choice: "once" });
  await until("The answer", async () => (await api("GET", "/api/state")).chat.find((m) => m.from === "Ada" && m.text === "It works."));
  assert.equal(fs.readFileSync(path.join(ada.folder, "made.txt"), "utf8"), "hi\n");
  assert.ok(ada.folder.startsWith(fs.realpathSync(home)));

  if (page) {
    await page.evaluate(() => window.open("https://mun.wnbase.com/"));
    await until("The link opening", () => fs.readFileSync(opened, "utf8").includes("https://mun.wnbase.com/"));
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  } else await until("The browser opening", () => fs.readFileSync(opened, "utf8").includes(url));
  if (process.env.SANDBOX) assert.doesNotMatch(execFileSync("ps", ["-ww", "-u", String(process.getuid()), "-o", "args"], { encoding: "utf8" }), /--no-sandbox/);
  const log = fs.readFileSync(path.join(home, ".mun", "log.txt"), "utf8");
  // a container can lack what the wall needs, and mun says so there
  assert.deepEqual(log.split("\n").filter((l) => / error (?!Walls: Commands aren't walled in, because (?:bubblewrap isn't installed|this Linux doesn't let bubblewrap start))/.test(l)), []);
  ok = true;
  console.log(`ok ${[cmd, ...args].join(" ")}`);
} catch (err) {
  console.log(`FAILED ${[cmd, ...args].join(" ")}\n${err.stack}\n${said.slice(-3000)}`);
}
try {
  process.kill(-app.pid, "SIGTERM");
} catch {}
await until("The end", () => app.exitCode !== null || app.signalCode, 5000).catch(() => process.kill(-app.pid, "SIGKILL"));
process.exit(ok ? 0 : 1);
