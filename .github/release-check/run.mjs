import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";

const exe = process.argv[2];
const model = process.env.MODEL || "qwen2.5:0.5b";
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-check-"));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const app = await _electron.launch({
  executablePath: exe,
  args: process.platform === "linux" ? ["--no-sandbox"] : [],
  env: { ...process.env, MUN_HOME: home },
  timeout: 120000,
});
const page = await app.firstWindow();
await page.waitForLoadState("domcontentloaded");

const api = (method, url, data) =>
  page.evaluate(async ([method, url, data]) => {
    const token = document.querySelector('meta[name="mun-token"]').content;
    const res = await fetch(url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || res.status);
    return body;
  }, [method, url, data]);

let ok = false;
try {
  const first = await api("GET", "/api/state");
  console.log(`version ${first.version}, local ${first.local.status}`);
  if (first.version !== process.env.VERSION) throw new Error(`expected ${process.env.VERSION}, got ${first.version}`);

  await api("POST", "/api/keys/local/pull", { model });
  let last = "";
  for (let i = 0; ; i++) {
    const s = await api("GET", "/api/state");
    const line = `${s.local.status} ${s.local.done || 0}/${s.local.total || 0} ${s.local.error || ""}`;
    if (line.split(" ")[0] !== last.split(" ")[0] || i % 12 === 0) console.log(`local: ${line}`);
    last = line;
    if (s.local.status === "error") throw new Error(`ollama setup failed: ${s.local.error}`);
    if (["running", "outside"].includes(s.local.status)) {
      const { models } = await api("GET", "/api/keys/local/models");
      if (models.some((m) => m === model || m === `${model}:latest`)) break;
    }
    if (i > 360) throw new Error("ollama or the model took over 30 minutes");
    await wait(5000);
  }
  console.log(`model ${model} ready`);

  const agent = await api("POST", "/api/agents", { keyId: "local", name: "Ada", model, role: "A general helper." });
  await api("POST", "/api/chat", { to: "Ada", text: "Reply with one short sentence that says hello." });
  const start = Date.now();
  while (Date.now() - start < 600000) {
    const s = await api("GET", "/api/state");
    const reply = s.chat.find((m) => m.from === "Ada" && String(m.text || "").trim());
    if (reply) {
      console.log(`Ada replied after ${Math.round((Date.now() - start) / 1000)}s: ${reply.text.slice(0, 200)}`);
      ok = true;
      break;
    }
    const a = s.agents.find((x) => x.id === agent.id);
    if (a?.error) console.log(`agent error: ${a.error}`);
    await wait(5000);
  }
  if (!ok) {
    const s = await api("GET", "/api/state");
    console.log(JSON.stringify({ chat: s.chat.slice(-10), agent: s.agents.find((x) => x.id === agent.id) }, null, 1).slice(0, 4000));
    throw new Error("Ada did not reply in 10 minutes");
  }
} catch (err) {
  console.error(`FAILED: ${err.message}`);
  await page.screenshot({ path: "release-check.png" }).catch(() => {});
} finally {
  await app.close().catch(() => {});
}
process.exit(ok ? 0 : 1);
