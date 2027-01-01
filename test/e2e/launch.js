import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";

const root = fileURLToPath(new URL("../..", import.meta.url));
export const exe = process.env.MUN_APP;
export const cwd = exe ? path.parse(root).root : root;
export const args = exe ? [] : [".", ...(process.platform === "linux" ? ["--no-sandbox"] : [])];

function finder({ PATH }) {
  const ZDOTDIR = fs.mkdtempSync(path.join(os.tmpdir(), "mun-zsh-"));
  fs.writeFileSync(path.join(ZDOTDIR, ".zshrc"), `export PATH=${JSON.stringify(PATH)}\n`);
  return { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", SHELL: "/bin/zsh", ZDOTDIR };
}

function homed({ USERPROFILE: home }) {
  if (!home || home === process.env.USERPROFILE) return {};
  const [APPDATA, LOCALAPPDATA] = ["Roaming", "Local"].map((n) => path.join(home, "AppData", n));
  for (const d of [APPDATA, LOCALAPPDATA]) fs.mkdirSync(d, { recursive: true });
  return { APPDATA, LOCALAPPDATA };
}

const kept = new Set();
process.on("exit", () => {
  for (const d of kept) try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
});

export function own({ MUN_HOME, HOME, USERPROFILE }) {
  const dir = path.join(os.tmpdir(), `mun-window-${createHash("sha1").update(String(MUN_HOME || USERPROFILE || HOME)).digest("hex").slice(0, 12)}`);
  kept.add(dir);
  return `--user-data-dir=${dir}`;
}

let last = null;

export function watched(app, home) {
  const now = (last = { app, home, at: Date.now(), out: "", bad: [] });
  for (const s of ["stdout", "stderr"]) app.process()[s]?.on("data", (d) => (now.out = (now.out + String(d).replace(/^\[\d+:.*(dbus|gpu|viz|zygote).*\r?\n/gm, "")).slice(-3000)));
  const watch = (page) => {
    page.on("pageerror", (e) => now.bad.push(e.stack || e.message));
    page.on("console", (m) => m.type() === "error" && now.bad.push(m.text()));
  };
  app.evaluate(({ app }) => {
    app.on("child-process-gone", (ev, d) => console.error(`GONE ${JSON.stringify(d)}`));
    app.on("render-process-gone", (ev, w, d) => console.error(`GONE window ${JSON.stringify(d)}`));
  }).catch(() => {});
  app.windows().forEach(watch);
  app.on("window", watch);
  return app;
}

export async function launch({ env, args: mine = args, ...more }) {
  const bare = exe && process.platform === "darwin" && finder(env);
  return watched(await _electron.launch({ cwd, args: [...mine, own(env)], ...(exe && { executablePath: exe }), env: { MUN_TEST_QUIT: "stop", ...env, ...homed(env), ...bare }, timeout: 60000, ...more }), env.MUN_HOME);
}

const state = async () => {
  const s = await (await fetch("/api/state", { headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content } })).json();
  const on = document.activeElement;
  return JSON.stringify({ focus: `${on.localName} ${on.id || on.name || on.dataset?.act || on.textContent.trim().slice(0, 40)}`, project: s.project, agents: s.agents.map((a) => [a.id, a.name, a.status, a.last?.slice(0, 150)]), asks: s.requests.map((r) => [r.agent, r.kind, r.target]), wall: s.wall?.status, box: s.box?.status });
};

async function look({ app, home, at, out, bad }) {
  const parts = [`${Math.round((Date.now() - at) / 1000)}s after it opened, load ${os.loadavg()[0].toFixed(1)} on ${os.cpus().length} cores, ${(os.freemem() / 1024 ** 3).toFixed(1)} GB free`];
  const { exitCode, signalCode } = app.process();
  if (exitCode !== null || signalCode) parts.push(`The app ended with ${signalCode || exitCode}.`);
  const add = async (what, get) => {
    const late = new Promise((done) => setTimeout(done, 5000, "no answer in 5 seconds").unref());
    const text = String(await Promise.race([Promise.resolve().then(get).catch((e) => e.message.split("\n")[0]), late]) || "").trim();
    if (text) parts.push(`${what}\n${text}`);
  };
  for (const page of app.windows()) {
    await add(`Window ${page.url().replace(/[?&]k=\w+/, "")}`, async () => {
      const spots = page.locator("main, #sheet, #toast").filter({ visible: true });
      const all = (await spots.count()) ? await spots.all() : [page.locator("body")];
      return (await Promise.all(all.map((x) => x.ariaSnapshot({ timeout: 4000 })))).join("\n").slice(0, 5000);
    });
    for (const f of page.frames().slice(1)) await add(`Frame ${f.name() || f.url()}`, async () => (await f.locator("body").innerText({ timeout: 2000 })).slice(0, 1500));
    await add("mun", () => page.evaluate(state));
  }
  await add("Errors", () => bad.slice(-8).join("\n"));
  await add("mun's log", () => fs.readFileSync(path.join(home, "log.txt"), "utf8").split("\n").slice(-20).join("\n"));
  await add("What it printed", () => out);
  return parts.join("\n\n");
}

test.afterEach(async (t) => {
  if (!t.passed && last) console.log(`WHAT IT LOOKED LIKE as "${t.name}" failed, ${await look(last)}\n`);
});

// on a busy mac the first press in a frame that just came up can get lost
export async function pressUntil(button, done) {
  for (const end = Date.now() + 20000; Date.now() < end; ) {
    await button.click({ timeout: 3000 }).catch(() => {});
    for (const soon = Date.now() + 2000; Date.now() < soon; await new Promise((r) => setTimeout(r, 50))) if (await done()) return;
  }
  throw new Error("The press never landed.");
}

// waitForFunction takes the promise of an async check for a yes and never waits
export async function until(page, check, arg) {
  for (const end = Date.now() + 20000; Date.now() < end; await page.waitForTimeout(50)) if (await page.evaluate(check, arg)) return;
  throw new Error(`This never came true: ${check}`);
}
