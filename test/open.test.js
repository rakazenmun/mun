import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { print, same } from "../src/procs.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-open-")));
const going = [];
let n = 0;

function folder(files = {}) {
  const home = path.join(top, `home${++n}`);
  fs.mkdirSync(home);
  for (const [name, x] of Object.entries(files)) fs.writeFileSync(path.join(home, name), JSON.stringify(x));
  return home;
}

function start(home, env = {}) {
  const child = spawn(process.execPath, [path.join(root, "bin", "mun.js")], { env: { ...process.env, MUN_HOME: home, PORT: "0", MUN_NO_OPEN: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", ...env } });
  going.push(child);
  return new Promise((done) => {
    let out = "";
    const read = (d) => {
      out += d;
      const m = /localhost:(\d+)\/\?k=(\w+)/.exec(out);
      if (m) done({ child, api: async (at, method = "GET", body) => (await fetch(`http://localhost:${m[1]}${at}`, { method, headers: { "x-mun-token": m[2], "content-type": "application/json" }, body: body && JSON.stringify(body) })).json() });
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.on("close", (code) => done({ code, out }));
  });
}

const until = async (check) => {
  for (let i = 0; i < 300; i++) {
    const got = await check();
    if (got) return got;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error("timed out");
};
const end = (x) => new Promise((done) => (x.child.on("exit", done), x.child.kill("SIGKILL")));

test.after(async () => {
  await Promise.all(going.filter((c) => c.exitCode === null && !c.signalCode).map((child) => end({ child })));
  await fs.promises.rm(top, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
});

test("two muns started in the same moment don't both open the folder", async () => {
  for (let i = 0; i < 3; i++) {
    const home = folder();
    const both = await Promise.all([start(home), start(home)]);
    const [open, shut] = both.sort((a, b) => !!b.api - !!a.api);
    assert.ok(open.api);
    assert.match(shut.out, /mun is already open/);
    await end(open);
  }
});

test("a folder that's open on another computer isn't opened here too", async () => {
  const home = folder({ "running.json": { pid: 1, at: 1, host: "studio-mac", port: 4747 } });
  const x = await start(home);
  assert.equal(x.code, 1);
  assert.match(x.out, /mun is open on studio-mac with this same folder\. Close it there first\./);
  const kit = `${os.cpus()[0]?.model} ${os.totalmem()} ${os.release()}`;
  const same = await start(folder({ "running.json": { pid: 999999, at: 1, host: "my-mac.lan", kit } }));
  assert.ok(same.api);
  await end(same);
  fs.utimesSync(path.join(home, "running.json"), 1, 1);
  const later = await start(home);
  assert.ok(later.api);
  await end(later);
});

test("a mun that lost its folder to another one stops saving and says so", async () => {
  const home = folder({ "settings.json": { theme: "candy" } });
  const one = await start(home, { MUN_BEAT_MS: "50" });
  await one.api("/api/state");
  fs.writeFileSync(path.join(home, "next.json"), JSON.stringify({ pid: 1, at: 1, host: "studio-mac", port: 4747 }));
  fs.renameSync(path.join(home, "next.json"), path.join(home, "running.json"));
  const { saves } = await until(async () => {
    const s = await one.api("/api/state");
    return s.saves.stuck && s;
  });
  assert.match(saves.stuck, /^Another mun has .+ open now\./);
  await one.api("/api/settings", "POST", { theme: "sunset" });
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, "settings.json"), "utf8")).theme, "candy");
  await end(one);
});

test("a clock that jumps doesn't make a running program look like another one", { skip: process.platform !== "linux" }, () => {
  const was = print(process.pid);
  assert.ok(was);
  assert.ok(same(process.pid, Date.now() - 1e9, was));
  assert.ok(!same(process.pid, Date.now() - process.uptime() * 1000, `${was}1`));
});

test("mun opens on a full disk and says it can't save", async () => {
  const home = folder({ "keys.json": [{ id: "k1", provider: "ollama", label: "Ollama", secret: "", added: 1 }], "agents.json": [{ id: "a1", keyId: "k1", name: "Ada", model: "x", folder: top, added: 1 }] });
  const full = path.join(top, "full.mjs");
  fs.writeFileSync(full, `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
for (const name of ["writeFileSync", "appendFileSync", "mkdirSync", "copyFileSync"]) {
  const real = fs[name];
  fs[name] = (p, ...more) => {
    if (String(p).startsWith(process.env.MUN_HOME) && !(name === "mkdirSync" && fs.existsSync(p))) throw Object.assign(new Error("ENOSPC: no space left on device, " + name), { code: "ENOSPC", path: String(p) });
    return real(p, ...more);
  };
}
syncBuiltinESMExports();`);
  const x = await start(home, { NODE_OPTIONS: `--import ${pathToFileURL(full).href}` });
  assert.ok(x.api, x.out);
  const s = await x.api("/api/state");
  assert.deepEqual(s.agents.map((a) => a.name), ["Ada"]);
  assert.match(s.saves.stuck, /^mun can't save right now\. Your disk is full, so free up some space\./);
  await end(x);
});

test("a file where mun's folder should be is said, and left alone", async () => {
  const file = path.join(top, "a-file");
  fs.writeFileSync(file, "yours");
  for (const [home, says] of [[file, /^There's a file at .+a-file, where mun keeps its folder\. Move that file, then open mun again\.\s*$/], [path.join(file, "mun"), /^mun can't make its folder at .+mun\. If that's on another drive, plug it in, then open mun again\.\s*$/]]) {
    const x = await start(home);
    assert.equal(x.code, 1);
    assert.match(x.out, says);
  }
  assert.equal(fs.readFileSync(file, "utf8"), "yours");
});
