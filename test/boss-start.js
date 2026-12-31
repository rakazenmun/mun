import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "./mock.js";

export const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-boss-")));
export const mock = await mockServer();
Object.assign(process.env, { MUN_HOME: path.join(top, "home", ".mun"), MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: mock.url });
const { start } = await import("../src/server.js");
export const desk = await import("../src/boss/desk.js");
export const { book } = await import("../src/boss/book.js");
export const agents = await import("../src/agent.js");
export const broker = await import("../src/broker.js");
export const store = await import("../src/store.js");
export const { heard } = await import("../src/agent/boss.js");
const server = await start({ port: 0, quiet: true });
const base = `http://localhost:${server.address().port}`;

export async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error);
  return out;
}

export async function until(check, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
    const out = await check();
    if (out) return out;
  }
  throw new Error(`timed out waiting for ${check}`);
}

export function repo(name, files = { "a.txt": "one\ntwo\n" }) {
  const cwd = path.join(top, name);
  fs.mkdirSync(cwd, { recursive: true });
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(cwd, f), text);
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "Test"], ["user.email", "test@example.com"], ["core.autocrlf", "false"]]) git("config", k, v);
  git("add", ".");
  git("commit", "-qm", "first");
  return { cwd, git };
}

export const { id: keyId } = await api("POST", "/api/keys", { provider: "anthropic", label: "Work", secret: "sk-ant-test-boss-998877665544" });
export const BOSS = "the boss chat";
export const says = (name, ...steps) => (mock.queue.by[name] ||= []).push(...steps);
export const use = (tool, input) => ({ tool, input });
export const text = (t) => [{ text: t }];
export const ask = (t) => api("POST", "/api/boss", { text: t });
export const boss = () => desk.get();
export const quiet = () => until(() => boss() && !boss().running && !boss().inbox.length && boss().status === "idle");
export const byName = (name) => agents.all().find((a) => a.name === name);
export const jobOf = (name) => book.jobs.findLast((j) => j.name === name);
export const stands = (name, state) => until(() => jobOf(name)?.state === state && jobOf(name));
export const calls = (name = BOSS) => mock.seen.filter((s) => s.url.startsWith("/v1/messages") && JSON.stringify(s.body?.system || "").includes(`You are ${name},`));
export const last = (name) => JSON.stringify(calls(name).at(-1).body.messages);

export async function close() {
  server.closeAllConnections();
  server.close();
  mock.server.closeAllConnections();
  mock.server.close();
  await fs.promises.rm(top, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
}
