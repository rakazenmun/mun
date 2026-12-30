import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mockServer } from "./mock.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-undo-cut-")));
const mock = await mockServer();
const cut = path.join(top, "cut.mjs");
fs.writeFileSync(cut, `import fs from "node:fs";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";
const { MUN_HOME: home, CUT: file, CUT_WAS: was } = process.env;
const now = () => { try { return real.readFileSync(file, "utf8"); } catch { return ""; } };
const real = { ...fs };
for (const name of ["writeFileSync", "appendFileSync", "renameSync"]) fs[name] = (p, ...more) => {
  if (path.resolve(String(p)).startsWith(home) && now() !== was) { process.kill(process.pid, "SIGKILL"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000); }
  return real[name](p, ...more);
};
syncBuiltinESMExports();`);

const going = [];

function open(home, env = {}, cutting) {
  const child = spawn(process.execPath, [...(cutting ? ["--import", pathToFileURL(cut).href] : []), path.join(root, "bin", "mun.js")], { env: { ...process.env, MUN_HOME: home, PORT: "0", MUN_NO_OPEN: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", ...env } });
  const gone = new Promise((done) => child.on("exit", done));
  going.push(child);
  return new Promise((done, fail) => {
    let out = "";
    child.stderr.on("data", (d) => (out += d));
    child.stdout.on("data", (d) => {
      out += d;
      const m = /localhost:(\d+)\/\?k=(\w+)/.exec(out);
      if (m) done({ gone, end: () => (child.kill("SIGKILL"), gone), api: async (method, at, body) => (await fetch(`http://localhost:${m[1]}${at}`, { method, headers: { "x-mun-token": m[2], "content-type": "application/json" }, body: body && JSON.stringify(body) })).json() });
    });
    gone.then(() => fail(new Error(out)));
  });
}

test.after(async () => {
  for (const c of going) c.kill("SIGKILL");
  mock.server.close();
  await fs.promises.rm(top, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
});

let n = 0;
for (const [tool, input, was] of [
  ["write_file", { path: "a.txt", content: "new\n" }, "old\n"],
  ["write_file", { path: "a.txt", content: "new\n" }, ""],
  ["edit_file", { path: "a.txt", old: "old", new: "new" }, "old\n"],
  ["run_command", { command: "echo new> a.txt", reason: "test" }, "old\n"],
  ["delete_file", { path: "a.txt" }, "old\n"],
  ["move_file", { path: "a.txt", to: "b.txt" }, "old\n"],
]) {
  test(`mun killed right after ${tool} ${was ? "changed" : "made"} a file can still undo it`, async () => {
    const home = path.join(top, `home${++n}`);
    const folder = path.join(top, `work${n}`);
    fs.mkdirSync(home);
    fs.mkdirSync(folder);
    const file = path.join(folder, "a.txt");
    if (was) fs.writeFileSync(file, was);
    fs.writeFileSync(path.join(home, "keys.json"), JSON.stringify([{ id: "k1", provider: "ollama", label: "Ollama", secret: "", url: mock.url, added: 1 }]));
    fs.writeFileSync(path.join(home, "agents.json"), JSON.stringify([{ id: "a1", keyId: "k1", name: "Doall", model: "qwen3:8b", role: "", folder, full: true, added: 1 }]));
    mock.queue.ollama.length = 0;
    mock.queue.ollama.push([{ tool: "list_files", input: {} }], ...(was ? [[{ tool: "read_file", input: { path: "a.txt" } }]] : []), [{ tool, input }], [{ text: "" }]);
    const one = await open(home, { CUT: file, CUT_WAS: was }, true);
    // killed before it could answer
    await one.api("POST", "/api/chat", { to: "Doall", text: "go" }).catch(() => {});
    await Promise.race([one.gone, new Promise((r) => setTimeout(r, 8000, "")).then(() => one.end()).then(() => assert.fail("nothing changed"))]);
    assert.notEqual(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "", was);
    const two = await open(home);
    const { changes } = await two.api("GET", "/api/agents/a1/changes");
    assert.equal(changes.length, 1);
    await two.api("POST", "/api/agents/a1/undo", { change: changes[0].id });
    await two.end();
    assert.equal(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "", was);
  });
}
