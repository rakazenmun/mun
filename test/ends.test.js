import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".mun-ends-")));
process.env.MUN_HOME = path.join(top, "mun");
test.after(() => fs.rmSync(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

const src = (f) => JSON.stringify(pathToFileURL(path.resolve("src", f)).href);
const folder = path.join(top, "work");
const plug = path.join(top, "plug");
for (const d of [folder, plug]) fs.mkdirSync(d);
fs.writeFileSync(path.join(plug, "mun-plugin.json"), JSON.stringify({ id: "still", name: "Still", main: "main.mjs", access: ["tools"] }));
fs.writeFileSync(path.join(plug, "main.mjs"), `export function activate(mun) { mun.tools.add({ name: "hi", run: async () => ({ output: "hello" }) }); }`);

const start = `const wall = await import(${src("wall/wall.js")});
const { run } = await import(${src("tools.js")});
const agent = { id: "ends1", name: "Ada", folder: ${JSON.stringify(folder)}, rules: [] };
const go = async (command) => run(command, agent.folder, new AbortController().signal, false, agent.id, 20000, agent.id, wall.up(agent) ? wall.build(agent, agent.folder, command) : undefined);
await wall.online();`;

const jobs = {
  "a command": `console.log(await go("echo done"));`,
  "a command that went online": `const s = (await import("node:http")).createServer((q, r) => r.end("done")).listen(0, "127.0.0.1");
await new Promise((r) => s.once("listening", r));
await wall.online();
const get = 'require("http").get("http://127.0.0.1:' + s.address().port + '/",(r)=>r.pipe(process.stdout))';
console.log(await go(JSON.stringify(process.execPath) + " -e " + JSON.stringify(get.replaceAll('"', "'"))));
s.closeAllConnections();
s.close();`,
  "a plugin": `const plugins = await import(${src("plugins.js")});
await plugins.install((await plugins.inspect(${JSON.stringify(plug)})).stage);
console.log((await plugins.call(agent, { name: "hi", input: {} }, { signal: new AbortController().signal })).output === "hello" && "done");`,
};

for (const [name, code] of Object.entries(jobs)) test(`a program that used ${name} ends by itself`, async () => {
  const file = path.join(top, `${name.replaceAll(" ", "-")}.mjs`);
  fs.writeFileSync(file, `${start}\n${code}\nconsole.log("over");`);
  const env = { ...process.env, MUN_HOME: path.join(top, name.replaceAll(" ", "-")), MUN_OLLAMA_HOST: "http://127.0.0.1:9" };
  delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, [file], { env, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  for (const s of [child.stdout, child.stderr]) s.setEncoding("utf8").on("data", (d) => (said += d));
  const slow = setTimeout(() => ((said += "\nSTUCK"), child.kill("SIGKILL")), 40000);
  const [exit] = await new Promise((done) => child.on("close", (...x) => done(x)));
  clearTimeout(slow);
  assert.match(said, /done[\s\S]*over/);
  assert.equal(exit, 0, said);
});

test("a command stopped before it starts never runs", async () => {
  const { run } = await import("../src/tools.js");
  const file = path.join(folder, "ran.txt");
  assert.equal(await run(`echo ran > "${file}"`, folder, AbortSignal.abort(), false, "ends2"), "stopped\n");
  assert.ok(!fs.existsSync(file));
});

test("a run in a terminal stays under the exit listeners Node warns at", async () => {
  await import("../src/server.js");
  await import("../src/term/serve.js");
  assert.ok(process.listenerCount("exit") + ["log", "keyboard"].length <= 10, `${process.listenerCount("exit")}`);
});

test("mun clears what a killed one left in the temp folder", { skip: process.platform !== "linux" && "only Linux has it" }, async (t) => {
  const wall = await import("../src/wall/wall.js");
  const at = fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), "mun-net-"));
  const live = fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), "mun-net-"));
  const s = net.createServer().listen(path.join(live, "p"));
  await new Promise((r) => s.once("listening", r));
  t.after(() => (s.close(), [at, live].forEach((d) => fs.rmSync(d, { recursive: true, force: true }))));
  for (const d of [at, live]) fs.utimesSync(d, new Date(0), new Date(0));
  await wall.online();
  if (!wall.perSite()) return;
  for (let i = 0; i < 40 && fs.existsSync(at); i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual([fs.existsSync(at), fs.existsSync(live)], [false, true]);
});
