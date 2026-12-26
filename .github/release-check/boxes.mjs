import assert from "node:assert/strict";
import { execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";
import { mockServer } from "../../test/mock.js";
import { call, say, signIn, until } from "../../test/mac/app.js";

const [exe, dist] = process.argv.slice(2);
const { FROM, TO, KIND } = process.env;
const mac = process.platform === "darwin";
const win = process.platform === "win32";
const same = FROM.localeCompare("0.2.4", "en", { numeric: true }) >= 0;
const left = same ? "mine" : "rebuilt";
const shots = path.resolve("update-shots");
const start = Date.now();
fs.mkdirSync(shots, { recursive: true });
const note = (line) => console.log(`${Math.round((Date.now() - start) / 1000)}s ${line}`);

const mock = await mockServer();
const env = { ...process.env, MUN_CHATGPT_AUTH: mock.url, MUN_CHATGPT_URL: `${mock.url}/cg`, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" };
delete env.MUN_HOME;

// App
async function open() {
  const app = await _electron.launch({ executablePath: exe, args: [], env, timeout: 120000 });
  const page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
  const api = (method, url, body) =>
    page.evaluate(async ([method, url, body]) => {
      const k = document.querySelector('meta[name="mun-token"]').content;
      const res = await fetch(url, { method, headers: { "x-mun-token": k, "content-type": "application/json" }, body: body && JSON.stringify(body) });
      const out = await res.json();
      if (!res.ok) throw new Error(`${method} ${url}: ${out.error || res.status}`);
      return out;
    }, [method, url, body]);
  return { app, page, api, errors, mock, go: (hash) => page.evaluate((h) => (location.hash = h), hash) };
}

const state = () => it.api("GET", "/api/state");

async function ready() {
  let last = "";
  const box = await until(async () => {
    const b = (await state()).box;
    if (b.status !== last) note(`boxes ${b.status} ${b.error || ""}`);
    last = b.status;
    return ["ready", "error"].includes(b.status) && b;
  }, 25 * 60000, 2000);
  assert.equal(box.status, "ready", box.error);
}

async function back() {
  await ready().catch(async (err) => {
    note(`opening mun right after closing it: ${err.message.split("\n")[0]}`);
    await until(async () => {
      await it.api("POST", "/api/box");
      return (await state()).box.status === "ready";
    }, 15 * 60000, 5000);
    note("boxes ready after Try Again");
  });
}

async function run(who, command, reply) {
  mock.queue.cgBy[who.name] = [call("run_command", { command, reason: "check the box" }), say("user", reply)];
  await it.api("POST", "/api/chat", { to: who.name, text: `run it: ${reply}` });
  await until(async () => {
    const s = await state();
    assert.equal(s.requests.length, 0, `asked: ${JSON.stringify(s.requests)}`);
    return s.chat.some((m) => m.from === who.name && m.text === reply) && s.agents.find((a) => a.id === who.id).status === "idle";
  }, 10 * 60000, 500);
  const { events } = await it.api("GET", `/api/agents/${who.id}`);
  const out = events.filter((e) => e.type === "tool" && e.name === "run_command").at(-1).output;
  note(`${who.name}: ${out.replace(/\s+/g, " ")}`);
  assert.match(out, /^\[box\]/);
  return out;
}

const boxes = async (who) => {
  const { log } = await it.api("GET", "/api/box/log");
  return log.filter((e) => e.kind === "cmd" && / run -d /.test(e.text) && e.text.includes(`mun-${who.id}-`)).length;
};

const install = () => {
  const file = (end) => path.join(dist, fs.readdirSync(dist).find((f) => f.endsWith(end)));
  if (mac) {
    const bundle = exe.replace(/\/Contents\/.*/, "");
    execSync(`hdiutil attach "${file(`-mac-${process.arch}.dmg`)}" -nobrowse -mountpoint /Volumes/mun-new && rm -rf "${bundle}" && ditto /Volumes/mun-new/mun.app "${bundle}" && hdiutil detach /Volumes/mun-new`, { stdio: "inherit" });
  } else if (win) execFileSync(file("-win-x64.exe"), ["/S", "/currentuser"]);
  else execFileSync("sudo", ["dpkg", "-i", file("-linux-amd64.deb")], { stdio: "inherit" });
};

const close = async () => {
  const gone = new Promise((r) => it.app.process().once("exit", r));
  await it.app.close();
  await gone;
};

// Run
let it;
try {
  it = await open();
  assert.equal((await state()).version, FROM);
  await signIn(it);
  const keyId = (await state()).keys.find((k) => k.provider === "chatgpt").id;
  await it.api("PATCH", "/api/settings", { boxes: true, boxMemory: 0.5 });
  await ready();
  const make = (name) => it.api("POST", "/api/agents", { keyId, name, model: "gpt-6.2-sol" });
  const [ada, gus] = [await make("Ada"), await make("Gus")];
  execFileSync("git", ["init", "-q", gus.folder]);
  const seed = "mkdir -p sub; echo kept > sub/note.txt; echo mine > /tmp/extra; uname";
  assert.match(await run(ada, seed, "Ada is set up."), /Linux/);
  assert.match(await run(gus, `${seed}; echo local > .git/info/exclude`, "Gus is set up."), /Linux/);
  const old = await state();
  await it.page.screenshot({ path: path.join(shots, "boxes-old.png") });
  await close();

  install();
  note(`installed ${TO}`);
  it = await open();
  assert.equal((await state()).version, TO);
  await back();
  const now = await state();
  assert.deepEqual(now.chat.map((m) => [m.from, m.text]), old.chat.map((m) => [m.from, m.text]), "chat changed");
  assert.deepEqual(now.agents.map((a) => [a.id, a.name, a.folder]), old.agents.map((a) => [a.id, a.name, a.folder]), "agents changed");

  const look = "cat sub/note.txt; cat /tmp/extra 2>/dev/null || echo rebuilt; echo again > /tmp/extra; uname";
  assert.match(await run(ada, look, "Ada looked."), new RegExp(`kept\\s+${left}\\s+Linux`));
  const git = await run(gus, `${look}; cat .git/info/exclude; echo bad >> .git/config; echo bad > .git/hooks/post-commit; true`, "Gus looked.");
  assert.match(git, new RegExp(`kept\\s+${left}\\s+Linux\\s+local`));
  assert.doesNotMatch(fs.readFileSync(path.join(gus.folder, ".git", "config"), "utf8"), /bad/);
  assert.ok(!fs.existsSync(path.join(gus.folder, ".git", "hooks", "post-commit")));
  assert.equal(await boxes(ada), same ? 0 : 1);
  assert.equal(await boxes(gus), same ? 0 : 1);
  await it.page.screenshot({ path: path.join(shots, "boxes-new.png") });
  await close();

  it = await open();
  await back();
  const files = "cat sub/note.txt /tmp/extra";
  assert.match(await run(ada, files, "Ada is the same."), /kept\s+again/);
  assert.match(await run(gus, files, "Gus is the same."), /kept\s+again/);
  const live = (await until(async () => {
    await it.api("POST", "/api/box/look");
    const b = (await state()).box.boxes;
    return b.length >= 2 && b;
  }, 120000, 1000)).map((b) => b.name);
  note(`running: ${live.join(", ")}`);
  assert.equal(live.length, 2, "an old box is still there");
  assert.deepEqual(it.errors, []);
  await close();
  note(`${FROM} to ${TO} (${KIND}, boxes) ok`);
} catch (err) {
  console.error(err);
  await it?.page.screenshot({ path: path.join(shots, "boxes-failed.png"), timeout: 5000 }).catch(() => {});
  const log = await Promise.race([it?.api("GET", "/api/box/log").catch(() => null), new Promise((r) => setTimeout(r, 5000))]);
  console.log((log?.log || []).slice(-25).map((e) => `${e.kind} ${e.text} ${e.out}`).join("\n"));
  await Promise.race([it?.app.close().catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
  process.exit(1);
}
process.exit(0);
