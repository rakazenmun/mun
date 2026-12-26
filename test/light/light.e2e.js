import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mockServer } from "../mock.js";
import { open, exe, sleep } from "./drive.js";

const system = process.platform;
const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-light-app-")));
const home = path.join(top, ".mun");
const look = !!process.env.MUN_LIGHT_LOOK;
const mock = await mockServer();
const env = { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" };
let app;

// about twice what mun takes on GitHub's machines, so only a real change fails
const most = {
  code: 45e6,
  ...{
    linux: { download: 125e6, start: 1800, open: 1.5, hidden: 1, wakes: 15, memory: 900 },
    darwin: { download: 145e6, start: 5000, open: 1.5, hidden: 1, wakes: 15, memory: 750 },
    win32: { download: 145e6, start: 2500, open: 1.5, hidden: 1, wakes: Infinity, memory: 550 },
  }[system],
};

fs.mkdirSync(home);
const put = (file, data) => fs.writeFileSync(path.join(home, file), JSON.stringify(data));
put("settings.json", { skipGranite: true });
put("keys.json", [{ id: "k1", provider: "anthropic", label: "one", secret: "sk-ant-light-key-1", added: 1 }]);
put("agents.json", ["Ada", "Bo", "Cy", "Di"].map((name, i) => {
  fs.mkdirSync(path.join(top, name));
  return { id: `a${i}`, keyId: "k1", name, model: "claude-test", role: "", folder: path.join(top, name), full: false, think: "medium", cap: 0, mcp: [], project: "main", lead: !i, added: 1 };
}));

const lines = [];
function tell(what, value, limit) {
  lines.push(`${what}: ${value}`);
  console.log(`# light ${what}: ${value}`);
  if (limit !== undefined && !look) assert.ok(limit, `${what} got a lot worse: ${value}`);
}

const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;
const weigh = (p) => {
  const s = fs.lstatSync(p);
  return s.isDirectory() ? fs.readdirSync(p).reduce((n, f) => n + weigh(path.join(p, f)), 0) : s.isFile() ? s.size : 0;
};
const middle = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];
// mun touches running.json once a minute, so another computer on the same folder knows it's still open
const files = () => fs.readdirSync(home, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => {
  const s = fs.statSync(path.join(f.parentPath, f.name));
  return `${f.name} ${s.size} ${f.name === "running.json" ? "" : s.mtimeMs}`;
}).sort().join("\n");

function switches(pids) {
  if (system !== "linux") return 0;
  return pids.flatMap((p) => fs.readdirSync(`/proc/${p}/task`).map((t) => `/proc/${p}/task/${t}/status`)).reduce((n, f) => {
    try {
      return n + Number(/^voluntary_ctxt_switches:\s+(\d+)/m.exec(fs.readFileSync(f, "utf8"))[1]);
    } catch {
      return n;
    }
  }, 0);
}

async function idle(seconds) {
  const take = () => app.main(({ app }) => app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, cpu: m.cpu.cumulativeCPUUsage || 0, wakes: m.cpu.idleWakeupsPerSecond, mb: m.memory.workingSetSize / 1024 })));
  const was = await take();
  const before = switches(was.map((m) => m.pid));
  const at = Date.now();
  await sleep(seconds * 1000);
  const took = (Date.now() - at) / 1000;
  const after = switches(was.map((m) => m.pid));
  const now = await take();
  const sum = (list, f) => list.reduce((n, m) => n + f(m), 0);
  return {
    cpu: ((sum(now, (m) => m.cpu) - sum(was, (m) => m.cpu)) / took) * 100,
    wakes: system === "linux" ? (after - before) / took : sum(now, (m) => m.wakes),
    memory: sum(now, (m) => m.mb),
    parts: now.map((m) => `${m.type} ${Math.round(m.mb)}`).join(", "),
  };
}

function running() {
  const list = system === "win32"
    ? execFileSync("powershell.exe", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | ForEach-Object { $_.CommandLine }"], { encoding: "utf8", maxBuffer: 2e7 })
    : execFileSync("ps", ["-axo", "command="], { encoding: "utf8", maxBuffer: 2e7 });
  return list.split("\n").filter((l) => l.includes(top));
}

test.after(async () => {
  await app?.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${process.env.MUN_LIGHT_NAME || "mun"} on ${system}\n${lines.map((l) => `- ${l}`).join("\n")}\n`);
});

test("the app holds every file it can reach for, and not much else", { skip: !exe && "needs the packed app" }, () => {
  const inside = system === "darwin" ? path.resolve(exe, "../..") : path.dirname(exe);
  const code = path.join(inside, system === "darwin" ? "Resources" : "resources", "app.asar");
  tell("installed", mb(weigh(inside)));
  tell("mun's own part of it", mb(fs.statSync(code).size), fs.statSync(code).size < most.code);
  const { reached, missing } = JSON.parse(execFileSync(process.execPath, ["--experimental-import-meta-resolve", fileURLToPath(new URL("files.js", import.meta.url)), code], { encoding: "utf8" }));
  assert.ok(reached > 800, `only ${reached} files looked at`);
  if (!look) assert.deepEqual(missing, []);
  for (const f of (process.env.MUN_LIGHT_FILES || "").split("\n").filter(Boolean)) tell(path.basename(f), mb(fs.statSync(f).size), fs.statSync(f).size < most.download);
});

test("the window opens fast", async () => {
  const took = [];
  for (let i = 0; i < 6; i++) {
    const a = await open(top, env);
    took.push(a.ms);
    assert.ok(await a.close(), "mun didn't close on its own");
  }
  tell("first start", `${took[0]} ms`);
  tell("start", `${middle(took.slice(1))} ms, all ${took.slice(1).join(", ")}`, middle(took.slice(1)) < most.start);
  await sleep(1000);
  assert.deepEqual(running(), []);
});

test("mun does next to nothing while nobody uses it", async () => {
  app = await open(top, env);
  // the first half minute holds the update check and a cleanup of memory
  await sleep(40000);
  const files1 = files();
  const seen = await idle(20);
  tell("idle in view", `${seen.cpu.toFixed(2)}% of one core, ${seen.wakes.toFixed(1)} wake-ups a second`, seen.cpu < most.open && seen.wakes < most.wakes);
  await app.window("minimize");
  await sleep(3000);
  const away = await idle(20);
  assert.ok(look || (await app.page(() => document.hidden)));
  tell("idle and minimized", `${away.cpu.toFixed(2)}% of one core, ${away.wakes.toFixed(1)} wake-ups a second`, away.cpu < most.hidden && away.wakes < most.wakes);
  tell("memory", `${Math.round(away.memory)} MB (${away.parts})`, away.memory < most.memory);
  if (!look) assert.equal(files(), files1);
});

test("a scheduled message still goes out from a minimized window", async () => {
  mock.queue.by.Bo = [[{ text: "Hi from a hidden window." }]];
  const at = Date.now();
  await app.page(async (when) => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    const res = await fetch("/api/agents/a1/schedules", { method: "POST", headers, body: JSON.stringify({ text: "Say hi", repeat: "once", at: when }) });
    if (!res.ok) throw new Error(await res.text());
  }, at + 3000);
  let sent = false;
  while (!sent && Date.now() - at < 40000) {
    await sleep(500);
    sent = ["chat.json", "chat-new.jsonl"].some((f) => fs.existsSync(path.join(home, f)) && fs.readFileSync(path.join(home, f), "utf8").includes("Hi from a hidden window."));
  }
  assert.ok(sent);
  tell("a message due in 3 seconds was answered after", `${((Date.now() - at) / 1000).toFixed(1)} s, minimized`);
});
