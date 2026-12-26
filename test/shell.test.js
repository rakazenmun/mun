import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-shell-")));
Object.assign(process.env, { MUN_HOME: path.join(top, ".mun"), MUN_TEST_MODEL: "1", MUN_OUT_PORT: "47476", MUN_OLLAMA_HOST: "http://127.0.0.1:9", ELECTRON_RUN_AS_NODE_X: "1", MUN_SHELL_TEST: "kept" });
const win = process.platform === "win32";
if (!win) process.env.SHELL = "/bin/sh";
const { start } = await import("../src/server.js");
const store = await import("../src/store.js");
const agents = await import("../src/agent.js");
const keys = await import("../src/shell/keys.js");
const run = await import("../src/shell/run.js");
const { shell, envFor } = await import("../src/shell/where.js");
const { send } = await import("../src/bus.js");
const at = { host: "homepc.example.ts.net", origin: "https://homepc.example.ts.net" };
const server = await start({ port: 0, at });
const { port } = server.address();
const local = `127.0.0.1:${port}`;
const folder = path.join(top, "shop");
fs.mkdirSync(folder);
const LATE = win || process.env.CI ? 30000 : 8000;

test.after(async () => {
  for (const a of store.listAgents()) run.closeAll(a.id);
  server.close();
  server.closeAllConnections();
  await new Promise((done) => setTimeout(done, 500));
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  setTimeout(() => process.exit(), 1000).unref();
});

function ask(method, url, { token, shell: key, body, host = local, on, ...headers } = {}) {
  return new Promise((done, fail) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, agent: false, headers: { host, "content-type": "application/json", ...(token && { "x-mun-token": token }), ...(key && { "x-mun-shell": key }), ...headers } }, (res) => {
      res.setEncoding("utf8");
      if (on && res.statusCode === 200) return done(on(res, req));
      let text = "";
      res.on("data", (d) => (text += d)).on("end", () => done({ status: res.statusCode, headers: res.headers, text, body: /^[[{]/.test(text) ? JSON.parse(text) : null })).on("error", fail);
    });
    req.on("error", fail);
    req.end(body && JSON.stringify(body));
  });
}

const until = async (fn, what) => {
  for (const end = Date.now() + LATE; Date.now() < end; await new Promise((r) => setTimeout(r, 30))) {
    const got = await fn();
    if (got) return got;
  }
  throw new Error(`${what} never came.`);
};

const make = (name, more = {}) => agents.create({ keyId: "test", name, model: "test", folder, ...more });
const keyFor = async (o = { token: server.token }) => (await ask("POST", "/api/shell", o)).body.key;

const follow = (key, id, tid) => ask("GET", `/shell/run/${id}/${tid}/live`, { shell: key, on(res, req) {
  const s = { text: "", all: [], over: false, end: () => req.destroy() };
  let left = "";
  let view;
  let [n, told] = [0, 0];
  res.on("data", (d) => {
    const lines = (left + d).split("\n");
    left = lines.pop();
    for (const l of lines.filter(Boolean)) {
      const x = JSON.parse(l);
      s.all.push(x);
      s.text += x.past ?? x.out ?? "";
      if (x.view) view = x.view;
      if (!x.out) continue;
      n += x.out.length;
      if (n - told > 1e5) ask("POST", `/shell/run/${id}/${tid}/saw`, { shell: key, body: { view, n: (told = n) } });
    }
  }).on("close", () => (s.over = true)).on("error", () => (s.over = true));
  return s;
} });

const type = (key, id, tid, text) => ask("POST", `/shell/run/${id}/${tid}/type`, { shell: key, body: { text } });
const open = async (key, id, body = { cols: 90, rows: 25 }) => (await ask("POST", `/shell/run/${id}`, { shell: key, body })).body;
const says = (text) => (win ? `Write-Output ('${text.slice(0, 2)}' + '${text.slice(2)}')\r` : `echo ${text.slice(0, 2)}''${text.slice(2)}\r`);
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function signIn(o = {}) {
  const { code } = (await ask("POST", "/api/devices/code", { token: server.token, body: o })).body;
  return (await ask("POST", "/api/devices", { body: { code } })).body.token;
}

test("a terminal opens in the agent's folder, takes a size and says what it runs in", async () => {
  const a = make("Ada");
  const key = await keyFor();
  const t = await open(key, a.id);
  assert.equal(t.place, "own");
  const s = await follow(key, a.id, t.id);
  await type(key, a.id, t.id, win ? "Write-Output \"at=$((Get-Location).Path) w=$($Host.UI.RawUI.WindowSize.Width) env=$env:MUN_SHELL_TEST[$env:ELECTRON_RUN_AS_NODE_X]\"\r" : 'echo "at=$PWD w=$(stty size) env=$MUN_SHELL_TEST[$ELECTRON_RUN_AS_NODE_X] $TERM"; test -t 0 && echo real tty\r');
  await until(() => s.text.replace(/\s+/g, "").includes(`at=${folder}w=${win ? "90" : "2590"}env=kept[]`.replace(/\s+/g, "")), `The folder, in ${JSON.stringify(s.text)}`);
  if (!win) await until(() => /real tty\r/.test(s.text), "A real tty");
  await ask("POST", `/shell/run/${a.id}/${t.id}/size`, { shell: key, body: { cols: 61, rows: 17 } });
  await type(key, a.id, t.id, win ? "Write-Output \"now=$($Host.UI.RawUI.WindowSize.Width)\"\r" : 'echo "now=$(stty size)"\r');
  await until(() => s.text.includes(win ? "now=61" : "now=17 61"), "The new size");
  const list = (await ask("GET", `/shell/run/${a.id}`, { shell: key })).body;
  assert.deepEqual([list.agent, list.terms.length, list.place, list.folders], ["Ada", 1, "own", [""]]);
  s.end();
});

test("it's still there when you come back, and ends with its programs when you close it", async () => {
  const a = make("Bo");
  const key = await keyFor();
  const t = await open(key, a.id);
  const first = await follow(key, a.id, t.id);
  assert.equal(first.all[0].fresh, true);
  await type(key, a.id, t.id, says("remember"));
  await until(() => /remember\r/.test(first.text), "What it printed");
  const file = path.join(folder, "pid.txt");
  fs.writeFileSync(path.join(folder, "stay.cjs"), `require("fs").writeFileSync(${JSON.stringify(file)}, String(process.pid)); setInterval(() => {}, 1000)`);
  await type(key, a.id, t.id, `${win ? "& " : ""}"${process.execPath}" stay.cjs\r`);
  const pid = Number(await until(() => fs.existsSync(file) && fs.readFileSync(file, "utf8"), "The program"));
  first.end();
  const again = await follow(await keyFor(), a.id, t.id);
  assert.equal(again.all[0]?.fresh ?? (await until(() => again.all[0], "The past")).fresh, false);
  assert.match(again.text, /remember\r/);
  assert.ok(alive(pid));
  assert.equal((await ask("DELETE", `/shell/run/${a.id}/${t.id}`, { shell: key })).status, 200);
  await until(() => !alive(pid), "The end of its program");
  assert.equal((await ask("GET", `/shell/run/${a.id}/${t.id}/live`, { shell: key })).status, 404);
  again.end();
});

test("exit closes it, and one that ends by itself stays to be read", { skip: win }, async () => {
  const a = make("Cy");
  const key = await keyFor();
  const [one, two] = [await open(key, a.id), await open(key, a.id)];
  const [s1, s2] = [await follow(key, a.id, one.id), await follow(key, a.id, two.id)];
  await new Promise((r) => setTimeout(r, 1600));
  await type(key, a.id, one.id, "false; exit\r");
  assert.equal((await until(() => s1.all.find((x) => x.end), "Its end")).stays, false);
  await type(key, a.id, two.id, "echo pid=$$; exec sleep 100\r");
  const pid = Number((await until(() => /pid=(\d+)/.exec(s2.text), "Its pid"))[1]);
  await new Promise((r) => setTimeout(r, 2100));
  process.kill(pid, "SIGKILL");
  assert.equal((await until(() => s2.all.find((x) => x.end), "Its end")).stays, true);
  assert.deepEqual((await ask("GET", `/shell/run/${a.id}`, { shell: key })).body.terms.map((t) => t.id), [two.id]);
  s1.end();
  s2.end();
});

test("deleting the agent ends its terminals, and one agent's terminal isn't another's", async () => {
  const [a, b] = [make("Di"), make("Ed")];
  const key = await keyFor();
  const t = await open(key, a.id);
  const s = await follow(key, a.id, t.id);
  assert.equal((await type(key, b.id, t.id, "x")).status, 404);
  assert.equal((await ask("DELETE", `/shell/run/${b.id}/${t.id}`, { shell: key })).status, 404);
  agents.remove(a.id);
  assert.equal((await until(() => s.all.find((x) => x.end), "Its end")).stays, false);
  assert.equal((await open(key, a.id)).error, "That agent is gone.");
  s.end();
});

test("eight at most", { skip: win }, async () => {
  const a = make("Flo");
  const key = await keyFor();
  const all = await Promise.all(Array.from({ length: 10 }, () => open(key, a.id)));
  assert.equal(all.filter((t) => t.id).length, 8);
  assert.match(all.find((t) => t.error).error, /^Flo has 8 terminals open/);
  run.closeAll(a.id);
});

test("mun's own key alone opens nothing, and no other page gets in", async () => {
  const a = make("Gus");
  const key = await keyFor();
  const t = await open(key, a.id);
  for (const o of [{}, { token: server.token }, { shell: server.token }, { shell: "app" }, { shell: "undefined" }, { "x-mun-shell": "" }]) for (const [m, url] of [["GET", ""], ["POST", ""], ["GET", `/${t.id}/live`], ["POST", `/${t.id}/type`], ["DELETE", `/${t.id}`]]) assert.equal((await ask(m, `/shell/run/${a.id}${url}`, o)).status, 401, JSON.stringify([m, url, o]));
  assert.equal((await ask("POST", "/api/shell")).status, 401);
  assert.equal((await ask("POST", `/shell/run/${a.id}/${t.id}/type`, { shell: key, origin: "http://localhost:3000", body: { text: "x" } })).status, 403);
  assert.equal((await ask("POST", "/api/shell", { token: server.token, origin: "http://localhost:3000" })).status, 403);
  assert.equal((await ask("GET", `/shell/run/${a.id}`, { shell: key, host: "evil.example" })).status, 403);
  const page = await ask("GET", "/shell/index.html");
  assert.match(page.headers["content-security-policy"], /frame-ancestors 'self'$/);
  assert.match(page.headers["content-security-policy"], /default-src 'none'/);
  assert.equal(page.headers["access-control-allow-origin"], undefined);
  assert.ok(!page.text.includes(key));
  for (const f of ["xterm.js", "xterm.css", "fit.js", "links.js", "frame.js", "text.js"]) assert.equal((await ask("GET", `/shell/${f}`)).status, 200, f);
  for (const f of ["../keys.js", "nope.js"]) assert.notEqual((await ask("GET", `/shell/${f}`)).status, 200, f);
  run.closeAll(a.id);
});

test("phones and other computers can't, until you turn it on, and only as long as it's on", async () => {
  const a = make("Hal");
  const token = await signIn();
  const far = { token, host: at.host };
  assert.match((await ask("POST", "/api/shell", { token })).body.error, /^Terminals are off for phones/);
  assert.match((await ask("GET", "/api/state", { token })).body.shell.why, /^Terminals are off/);
  assert.equal((await ask("GET", "/api/state", { token: server.token })).body.shell.why, "");
  assert.match((await ask("PATCH", "/api/settings", { ...far, body: { farShell: true } })).body.error, /on the computer mun runs on/);
  assert.equal(store.settings().farShell, undefined);
  await ask("PATCH", "/api/settings", { token: server.token, body: { farShell: true } });
  const key = (await ask("POST", "/api/shell", far)).body.key;
  const t = await open(key, a.id);
  const s = await ask("GET", `/shell/run/${a.id}/${t.id}/live`, { shell: key, host: at.host, on: (res) => (res.on("error", () => {}).resume(), res) });
  await ask("PATCH", "/api/settings", { token: server.token, body: { farShell: false } });
  await until(() => s.destroyed, "The end of its line");
  assert.equal((await type(key, a.id, t.id, "x")).status, 401);
  await ask("PATCH", "/api/settings", { token: server.token, body: { farShell: true } });
  assert.equal((await ask("GET", `/shell/run/${a.id}`, { shell: key, host: at.host })).status, 200);
  const { devices } = (await ask("GET", "/api/state", { token: server.token })).body;
  await ask("DELETE", `/api/devices/${devices.at(-1).id}`, { token: server.token });
  assert.equal((await ask("GET", `/shell/run/${a.id}`, { shell: key, host: at.host })).status, 401, "signed out");
  await ask("PATCH", "/api/settings", { token: server.token, body: { farShell: false } });
  run.closeAll(a.id);
});

test("what was printed comes back whole, and a long past keeps its screen modes", () => {
  const modes = new Map();
  run.modesIn("a\x1b[?1049h\x1b[?2004;1000hb\x1b[?1000l", modes);
  assert.deepEqual([...modes], [["1049", "h"], ["2004", "h"], ["1000", "l"]]);
});

test("a flood is held back while someone watches, and a slow watcher is let go", { skip: win }, async () => {
  const a = make("Ida");
  const key = await keyFor();
  const t = await open(key, a.id);
  const s = await ask("GET", `/shell/run/${a.id}/${t.id}/live`, { shell: key, on: (res) => res });
  const quick = await follow(key, a.id, t.id);
  await type(key, a.id, t.id, "yes 0123456789012345678901234567890123456789 | head -c 20000000; echo do''ne\r");
  await until(() => /done\r/.test(quick.text.slice(-400)), "The end of it");
  assert.ok(process.memoryUsage().rss < 900e6);
  s.destroy();
  quick.end();
  const back = await follow(key, a.id, t.id);
  await until(() => back.all.length, "The past");
  assert.ok(back.text.length < 2.2e6 && /done\r/.test(back.text), `${back.text.length}`);
  back.end();
  run.closeAll(a.id);
});

test("it runs your own shell, never one from the agent's folder", () => {
  const has = (...all) => (p) => all.includes(p);
  const w = { ProgramFiles: "C:\\Program Files", SystemRoot: "C:\\Windows" };
  assert.deepEqual(shell({ platform: "win32", env: w, has: has() }), ["C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", ["-NoLogo"]]);
  assert.equal(shell({ platform: "win32", env: w, has: () => true })[0], "C:\\Program Files\\PowerShell\\7\\pwsh.exe");
  assert.deepEqual(shell({ platform: "darwin", env: {}, user: "/bin/zsh", has: has("/bin/zsh") }), ["/bin/zsh", ["-l"]]);
  assert.deepEqual(shell({ platform: "linux", env: { SHELL: "/usr/bin/fish" }, user: "/bin/bash", has: () => true }), ["/usr/bin/fish", []]);
  assert.equal(shell({ platform: "linux", env: { SHELL: "/usr/sbin/nologin" }, user: "/bin/false", has: () => true })[0], "/bin/bash");
  assert.equal(shell({ platform: "linux", env: { SHELL: "./sh" }, user: undefined, has: has("/bin/sh") })[0], "/bin/sh");
  const env = envFor({ PATH: "/bin", ELECTRON_RUN_AS_NODE: "1", CHROME_DESKTOP: "mun.desktop", NoDefaultCurrentDirectoryInExePath: "1" }, "darwin");
  assert.deepEqual(env, { PATH: "/bin", LANG: "en_US.UTF-8", TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "mun" });
});

test("a branch whose .git an agent swapped doesn't get a shell", async () => {
  const repo = path.join(top, "repo");
  fs.mkdirSync(repo);
  const git = (...args) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args]);
  git("init", "-qb", "main");
  git("commit", "-q", "--allow-empty", "-m", "one");
  const a = make("Jo", { folder: undefined });
  const b = await agents.useGit(a.id, repo, {});
  const key = await keyFor();
  assert.ok((await open(key, b.id)).id);
  fs.rmSync(path.join(b.folder, ".git"));
  fs.mkdirSync(path.join(b.folder, ".git"));
  assert.match((await open(key, b.id)).error, /\.git file was changed/);
  run.closeAll(b.id);
});

test("in a browser, a plugin with code in mun's page ends terminals until mun starts again", async () => {
  const a = make("Kit");
  const key = await keyFor();
  const t = await open(key, a.id);
  const s = await follow(key, a.id, t.id);
  send({ op: "plugins", plugins: [{ name: "Theme Studio", on: true, web: "web.js", from: "built in" }, { name: "Off", on: false, web: "x.js" }, { name: "Tools only", on: true, web: "" }] });
  assert.equal((await ask("GET", `/shell/run/${a.id}`, { shell: key })).status, 200);
  send({ op: "plugins", plugins: [{ name: "Fancy", on: true, web: "web.js", from: "https://github.com/x/y" }] });
  await until(() => s.over, "The end of its line");
  assert.equal((await type(key, a.id, t.id, "x")).status, 401);
  send({ op: "plugins", plugins: [] });
  assert.match((await ask("POST", "/api/shell", { token: server.token })).body.error, /^Fancy runs its own code in mun's page/);
  assert.equal((await ask("GET", `/shell/run/${a.id}`, { shell: keys.forApp() })).status, 200, "the app's own window goes on");
  run.closeAll(a.id);
});
