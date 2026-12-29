import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";
import { own, watched } from "../e2e/launch.js";
import { mockServer } from "../mock.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const scope = "chatgpt.tokens.use.direct email offline_access openid profile resource.invoke";
let n = 0;

export async function until(check, ms = 15000, every = 100) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, every));
  }
  throw new Error("timed out");
}

const done = (output) => ({ type: "response.completed", response: { id: "r", status: "completed", output, usage: { input_tokens: 50, output_tokens: 5 } } });

export function call(name, args) {
  n++;
  return [{ type: "response.output_item.added" }, done([{ type: "reasoning", id: `rs_${n}`, summary: [], encrypted_content: "enc" }, { type: "function_call", id: `fc_${n}`, call_id: `c${n}`, namespace: "mun", name, arguments: JSON.stringify(args), status: "completed" }])];
}

export const say = (to, text) => call("send_message", { to, text });

export async function open(tag, env = {}) {
  const home = fs.mkdtempSync(path.join(process.platform === "darwin" ? os.homedir() : os.tmpdir(), `.mun-${tag}-`));
  const mock = await mockServer();
  const app = watched(await _electron.launch({
    cwd: root,
    args: [".", ...(process.platform === "linux" ? ["--no-sandbox"] : []), own({ MUN_HOME: home })],
    env: { ...process.env, MUN_TEST_QUIT: "stop", MUN_HOME: home, MUN_CHATGPT_AUTH: mock.url, MUN_CHATGPT_URL: mock.url + "/cg", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", ...env },
    timeout: 60000,
  }), home);
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.waitForLoadState("domcontentloaded");
  const shots = process.env.MUN_E2E_SHOTS;
  const it = {
    home,
    mock,
    app,
    page,
    errors,
    go: (hash) => page.evaluate((h) => (location.hash = h), hash),
    api: (method, url, body) => page.evaluate(async ([method, url, body]) => {
      const k = document.querySelector('meta[name="mun-token"]').content;
      const res = await fetch(url, { method, headers: { "x-mun-token": k, "content-type": "application/json" }, body: body && JSON.stringify(body) });
      return res.json();
    }, [method, url, body]),
    async snap(name) {
      if (!shots) return;
      fs.mkdirSync(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, `${tag}-${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
    },
    note(line) {
      console.log(line);
      if (!shots) return;
      fs.mkdirSync(shots, { recursive: true });
      fs.appendFileSync(path.join(shots, `${tag}.txt`), line + "\n");
    },
    async close() {
      await app.close().catch(() => {});
      mock.server.close();
      fs.rmSync(home, { recursive: true, force: true });
    },
  };
  return it;
}

export async function signIn(it) {
  const { app, page, mock } = it;
  await app.evaluate(({ shell }) => {
    globalThis.opened = [];
    shell.openExternal = async (u) => void globalThis.opened.push(u);
  });
  await it.go("#/keys");
  await page.locator('button[data-act="chatgpt"]', { hasText: "Sign in with ChatGPT" }).click();
  const url = await until(() => app.evaluate(() => globalThis.opened[0]));
  const q = new URL(url).searchParams;
  mock.queue.siwc = { nonce: q.get("nonce"), scope };
  await fetch(`${q.get("redirect_uri")}?code=abc&scope=${encodeURIComponent(scope)}&state=${q.get("state")}&client_id=oaiapp_test`);
  await page.locator("section.group", { hasText: "Uses your ChatGPT plan" }).waitFor();
}

export async function newAgent(it, { name, key, model, screen = false }) {
  const { page } = it;
  await it.go("#/agents");
  await page.locator('.head [data-act="add-agent"]').click();
  const form = page.locator('#sheet form[data-form="agent"]');
  await form.locator('select[name="keyId"]').selectOption(key);
  await form.locator('input[name="name"]').fill(name);
  await form.locator('input[name="model"]').fill(model);
  await form.locator(".extra summary").click();
  await form.locator('input[name="screen"]').setChecked(screen);
  await form.locator("button.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await page.waitForURL(/#\/agent\/\w+$/);
  await page.locator("main h1", { hasText: name }).waitFor();
  return page.url().split("/").at(-1);
}

export async function send(it, text) {
  await it.page.locator(".composer textarea").fill(text);
  await it.page.locator(".composer .send").click();
}
