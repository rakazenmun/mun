import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "./mock.js";

export const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-guide-")));
process.env.HOME = process.env.USERPROFILE = top;
process.env.MUN_HOME = path.join(top, ".mun");
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
export const mock = await mockServer();
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
export const agents = await import("../src/agent.js");
export const broker = await import("../src/broker.js");
export const store = await import("../src/store.js");
export const guide = await import("../src/guide.js");
export const server = await start({ port: 0 });

export async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

export async function until(check, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error("timed out");
}

export const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "pipe" }).toString();

export function put(dir, files) {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  return dir;
}

let n = 0;
export function folder(files = {}, repo = false) {
  const dir = path.join(top, `work-${++n}`);
  fs.mkdirSync(dir);
  put(dir, files);
  if (repo) {
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "--allow-empty", "-m", "first");
  }
  return dir;
}

const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-guide-1122334455" });
export const add = (name, dir, more) => api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", folder: dir, ...more });
export const done = [{ tool: "send_message", input: { to: "user", text: "ok" } }];
export const use = (tool, input) => [{ tool, input }];
export const script = (name, ...steps) => (mock.queue.by[name] = [...steps, done]);
export const say = (name, text = "go") => api("POST", "/api/chat", { to: name, text });
export const ask = () => until(() => broker.list()[0]);
export const answer = (choice, id = broker.list()[0].id) => api("POST", `/api/requests/${id}`, { choice });
export const idle = (a) => until(() => !agents.get(a.id).running && agents.get(a.id).status === "idle" && !agents.get(a.id).inbox.length);
export const bodies = (name) => mock.seen.filter((x) => x.body?.stream && JSON.stringify(x.body.system).includes(`You are ${name},`)).map((x) => x.body);
export const sent = (name) => bodies(name).at(-1).messages.flatMap((m) => (typeof m.content === "string" ? [m.content] : m.content.filter((b) => b.type === "text").map((b) => b.text))).join("\n");
export const count = (text, bit) => text.split(bit).length - 1;

export async function run(a, ...steps) {
  script(a.name, ...steps);
  await say(a.name);
  await idle(a);
}

export async function allow(a, ...steps) {
  script(a.name, ...steps);
  await say(a.name);
  await ask();
  await answer("once");
  await idle(a);
}

export function close() {
  server.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 });
}
