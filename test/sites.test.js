import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".mun-sites-")));
process.env.MUN_HOME = path.join(top, "mun");
const folder = path.join(top, "work");
fs.mkdirSync(folder);

const world = http.createServer();
const seen = [];
world.on("connect", (req, s) => {
  seen.push(req.url);
  s.on("error", () => {});
  s.write("HTTP/1.1 200 OK\r\n\r\n");
  s.once("data", () => s.end("HTTP/1.1 200 OK\r\ncontent-length: 5\r\nconnection: close\r\n\r\nhello"));
}).listen(0, "127.0.0.1");
await new Promise((r) => world.once("listening", r));
for (const k of ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"]) process.env[k] = `http://127.0.0.1:${world.address().port}`;
for (const k of ["NO_PROXY", "no_proxy"]) delete process.env[k];

const { run, runTool, endLeft } = await import("../src/tools.js");
const wall = await import("../src/wall/wall.js");
const room = await import("../src/wall/room.js");
const store = await import("../src/store.js");
await import("../src/broker.js");
await import("../src/rules.js");
await wall.ready();
const on = { skip: !wall.perSite() && (wall.info().why || "can't ask per site here") };

const agent = { id: "sites1", name: "Ada", folder, rules: [] };
store.listAgents().push(agent);
execFileSync("git", ["init", "-q", folder]);
execFileSync("git", ["-C", folder, "remote", "add", "origin", "https://git.mine.example/me/app.git"]);
const q = JSON.stringify(process.execPath);
fs.writeFileSync(path.join(folder, "get.cjs"), `(async () => { for (const u of process.argv.slice(2)) console.log(u.slice(0, 2), await fetch("http://" + u).then((r) => r.text(), (e) => "no " + (e.cause?.code || e.message))); })()`);

async function go(command, say = "deny", wait = 0) {
  const asked = [];
  const ctx = { signal: new AbortController().signal };
  ctx.ask = async (r) => {
    ctx.saw = r.kind === "command" && !r.act;
    if (ctx.saw) return "allow";
    asked.push(r.act || r.target);
    await new Promise((done) => setTimeout(done, wait));
    return say;
  };
  const { output } = await runTool(agent, "run_command", { command, reason: "x" }, ctx);
  return { asked, output };
}

test.after(() => {
  endLeft();
  world.close();
  fs.rmSync(top, { recursive: true, force: true });
});

test("a new site asks once for a command, and a no is final", on, async () => {
  const yes = await go(`${q} get.cjs a1.example.com/x a1.example.com/y`, "allow");
  assert.deepEqual(yes.asked, ["a1.example.com"]);
  assert.match(yes.output, /a1 hello\na1 hello/);
  const no = await go(`${q} get.cjs b1.example.com/x b1.example.com/y`);
  assert.deepEqual(no.asked, ["b1.example.com"]);
  assert.match(no.output, /b1 no ECONNREFUSED[\s\S]*The user said no to b1\.example\.com, so leave it alone\./);
  assert.equal(seen.some((x) => x.startsWith("b1")), false);
});

test("packages, addresses in the command and the repo's own remotes don't ask", on, async () => {
  const { asked, output } = await go(`${q} get.cjs registry.npmjs.org/a git.mine.example/b && curl -s http://c1.example.com/`);
  assert.deepEqual(asked, []);
  assert.match(output, /re hello\ngi hello\nhello/);
});

test("a site you always allow doesn't ask", on, async () => {
  store.addRule(agent.id, { kind: "web", target: "d1.example.com", at: Date.now() });
  const { asked, output } = await go(`${q} get.cjs d1.example.com/a`);
  assert.deepEqual([asked, /d1 hello/.test(output)], [[], true]);
});

test("a program that asks for site after site stops asking you", on, async () => {
  const { asked } = await go(`${q} get.cjs ${[1, 2, 3, 4, 5, 6].map((n) => `e${n}.example.com/`).join(" ")}`);
  assert.deepEqual(asked, ["e1.example.com", "e2.example.com", "e3.example.com"]);
});

test("one that gives up while you read runs again after your yes", on, async () => {
  const { asked, output } = await go(`D=f1.example.com; curl -s -m 1 http://$D/`, "allow", 1800);
  assert.deepEqual(asked, ["f1.example.com"]);
  assert.match(output, /exit code 0\n[\s\S]*hello/);
});

test("an answer that takes longer than the way out stays open still counts", { skip: on.skip || (process.platform !== "linux" && "only linux closes it") }, async () => {
  const secret = path.join(top, "note.txt");
  fs.writeFileSync(secret, "a note");
  let asks = 0;
  const ctx = { signal: new AbortController().signal };
  ctx.ask = async (r) => {
    ctx.saw = r.kind === "command" && !r.act;
    if (ctx.saw) return "allow";
    asks++;
    const { child } = room.now();
    child.kill("SIGKILL");
    await new Promise((done) => child.once("exit", done));
    return "allow";
  };
  const { output } = await runTool(agent, "run_command", { command: `cat ${JSON.stringify(secret)}`, reason: "x" }, ctx);
  assert.equal(asks, 1);
  assert.match(output, /exit code 0\n[\s\S]*a note/);
});

test("an address in a command only counts when you saw the command", on, async () => {
  const command = "curl -s http://g1.example.com/";
  for (const saw of [true, false]) {
    const { who } = wall.build(agent, folder, command, { saw });
    assert.equal(who.saw, saw);
  }
  const asked = [];
  const { who, ...w } = wall.build(agent, folder, command);
  who.ask = (key) => (asked.push(key), false);
  await run(command, folder, new AbortController().signal, false, agent.id, 9000, agent.id, { ...w, who });
  assert.deepEqual(asked, ["g1.example.com"]);
});

test("a remote the agent added itself doesn't open a site", on, async (t) => {
  const own = path.join(top, "empty");
  fs.mkdirSync(own);
  fs.writeFileSync(path.join(own, "make.sh"), "git init -q .\ngit remote add x https://h1.example.com/a\n");
  agent.folder = own;
  t.after(() => (agent.folder = folder));
  const D = "D=h1.example.com; curl -s http://$D/";
  assert.match((await go("sh make.sh")).output, /exit code 0/);
  assert.match(execFileSync("git", ["-C", own, "remote", "-v"]).toString(), /h1\.example/);
  assert.deepEqual((await go(D)).asked, ["h1.example.com"]);
});

test("a later command can't use the way in that an earlier one got", on, async () => {
  fs.writeFileSync(path.join(folder, "later.sh"), "export http_proxy=$(cat way.txt); D=i1.example.com; curl -s http://$D/");
  assert.match((await go("echo $HTTPS_PROXY > way.txt; curl -s http://i1.example.com/")).output, /hello/);
  assert.doesNotMatch((await go("sh later.sh")).output, /hello/);
});

test("many quick calls to a server on this computer all get through", on, async (t) => {
  const near = http.createServer((q, r) => r.end("hi")).listen(0, "127.0.0.1");
  await new Promise((r) => near.once("listening", r));
  t.after(() => near.close());
  fs.writeFileSync(path.join(folder, "many.cjs"), `Promise.all(Array.from({ length: 200 }, () => fetch("http://127.0.0.1:${near.address().port}/", { headers: { connection: "close" } }).then((r) => r.text(), () => "lost"))).then((all) => console.log(all.filter((x) => x !== "hi").length, "lost"))`);
  assert.match((await go(`${q} many.cjs`)).output, /\n0 lost/);
});
