import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const real = fileURLToPath(new URL("..", import.meta.url));
const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-pulled-")));
const root = path.join(top, "mun");
const gone = ["@xterm", "node-pty"];
let mun;

test.before(async () => {
  fs.mkdirSync(path.join(root, "node_modules"), { recursive: true });
  for (const d of ["bin", "src", "web", "plugins", "teams", "package.json"]) fs.cpSync(path.join(real, d), path.join(root, d), { recursive: true });
  for (const d of fs.readdirSync(path.join(real, "node_modules"))) if (!d.startsWith(".") && !gone.includes(d)) fs.symlinkSync(path.join(real, "node_modules", d), path.join(root, "node_modules", d), "junction");
  mun = spawn(process.execPath, [path.join(root, "bin", "mun.js")], { env: { ...process.env, MUN_HOME: path.join(top, ".mun"), PORT: "0", MUN_NO_OPEN: "1", MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9" }, stdio: ["ignore", "pipe", "inherit"] });
  let out = "";
  await new Promise((done) => mun.stdout.on("data", (d) => ((out += d), /localhost:\d+\/\?k=\w+/.test(out) && done())));
  const [, port, token] = /localhost:(\d+)\/\?k=(\w+)/.exec(out);
  Object.assign(mun, { base: `http://localhost:${port}`, token });
});

test.after(async () => {
  const over = new Promise((done) => mun.on("exit", done));
  mun.kill();
  await over;
  await fs.promises.rm(top, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
});

const get = (url, o = {}) => fetch(mun.base + url, { signal: AbortSignal.timeout(5000), ...o, headers: { "x-mun-token": mun.token, "content-type": "application/json", ...o.headers } });

test("new code without npm install opens, and the terminal says what to do", async () => {
  for (const f of ["xterm.js", "xterm.css", "fit.js", "links.js"]) assert.equal((await get(`/shell/${f}`)).status, 404, f);
  const a = await (await get("/api/agents", { method: "POST", body: JSON.stringify({ keyId: "test", name: "Ada", model: "mun-test" }) })).json();
  const { key } = await (await get("/api/shell", { method: "POST" })).json();
  const res = await get(`/shell/run/${a.id}`, { method: "POST", body: "{}", headers: { "x-mun-shell": key } });
  assert.match((await res.json()).error, /Run npm install in mun's folder/);
});
