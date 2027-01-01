import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

// plugins that were fine when they were added and aren't the next time mun opens
const top = fs.mkdtempSync(path.join(os.tmpdir(), "mun-pstart-"));
const kids = [];
test.after(async () => {
  await Promise.all(kids.map((k) => k.exitCode ?? new Promise((done) => (k.on("exit", done), k.kill("SIGKILL")))));
  await fs.promises.rm(top, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
});

async function open(name, all) {
  const home = path.join(top, name);
  for (const [id, { access, code }] of Object.entries(all)) {
    const at = path.join(home, "plugins", id);
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, "mun-plugin.json"), JSON.stringify({ id, name: id, main: "m.js", access }));
    fs.writeFileSync(path.join(at, "m.js"), code);
  }
  fs.writeFileSync(path.join(home, "plugins.json"), JSON.stringify(Object.fromEntries(Object.keys(all).map((id) => [id, { on: true, from: "/x" }]))));
  const kid = spawn(process.execPath, ["bin/mun.js"], { cwd: fileURLToPath(new URL("..", import.meta.url)), env: { ...process.env, MUN_HOME: home, MUN_NO_OPEN: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", PORT: "0", NODE_TEST_CONTEXT: "" }, stdio: ["ignore", "pipe", "pipe"] });
  kids.push(kid);
  let out = "";
  for (const s of [kid.stdout, kid.stderr]) s.on("data", (d) => (out += d));
  const url = await new Promise((done, fail) => {
    const late = setTimeout(() => fail(new Error(`mun never opened. ${out}`)), 40000);
    const look = () => {
      const hit = /http:\/\/localhost:(\d+)\/\?k=(\w+)/.exec(out);
      if (hit) clearTimeout(late), done(hit);
    };
    kid.stdout.on("data", look);
    kid.on("exit", (code) => fail(new Error(`mun ended with ${code}. ${out}`)));
  });
  const state = async () => (await fetch(`http://localhost:${url[1]}/api/state`, { headers: { "x-mun-token": url[2] } })).json();
  return { kid, state, errorOf: async (id) => (await state()).plugins.find((p) => p.id === id).error };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const never = "export default () => new Promise(() => {});";

test("one that waits forever doesn't keep mun shut", { timeout: 60000 }, async () => {
  const { state } = await open("never", { a: { access: ["commands"], code: never }, b: { access: [], code: never }, c: { access: ["commands", "tools"], code: `export default (mun) => mun.tools.add({ name: "c_tool", run: () => "" });` } });
  for (const end = Date.now() + 20000; ; await wait(100)) {
    const c = (await state()).plugins.find((p) => p.id === "c");
    if (c.tools.length) break;
    assert.ok(Date.now() < end, "the one after them starts too");
  }
});

test("one that fails later, in a timer or a socket, doesn't end mun", { timeout: 60000 }, async () => {
  const { kid, errorOf } = await open("late", { a: { access: ["commands"], code: `import net from "node:net"; export default () => { setTimeout(() => { throw new Error("later boom"); }, 300); };` } });
  for (const end = Date.now() + 20000; !(await errorOf("a")); await wait(100)) assert.ok(Date.now() < end);
  assert.equal(await errorOf("a"), "later boom");
  assert.equal(kid.exitCode, null);

  const two = await open("socket", { a: { access: ["commands"], code: `import net from "node:net"; export default () => { net.connect(9, "127.0.0.1"); };` } });
  for (const end = Date.now() + 20000; !(await two.errorOf("a")); await wait(100)) assert.ok(Date.now() < end);
  assert.match(await two.errorOf("a"), /ECONNREFUSED/);
  assert.equal(two.kid.exitCode, null);
});
