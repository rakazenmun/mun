import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-shell-box-")));
Object.assign(process.env, { MUN_HOME: path.join(top, ".mun"), MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9" });
process.env.MUN_BOX_ENGINE ||= "docker";
process.env.MUN_BOX_IMAGE ||= "mirror.gcr.io/library/alpine:3.20";
const engine = process.env.MUN_BOX_ENGINE.split(" ");

let skip = false;
try {
  execFileSync(engine[0], [...engine.slice(1), "image", "inspect", process.env.MUN_BOX_IMAGE], { stdio: "ignore" });
} catch {
  skip = "no container engine or image here";
}

const store = await import("../src/store.js");
const box = await import("../src/box.js");
const agents = await import("../src/agent.js");
const run = await import("../src/shell/run.js");

const until = async (fn, what) => {
  for (const end = Date.now() + 30000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
    const got = await fn();
    if (got) return got;
  }
  throw new Error(`${what} never came.`);
};

const look = (id, tid) => {
  const s = { text: "", end: null };
  run.watch(id, tid, { send: (x) => (x.end ? (s.end = x) : (s.text += x.past ?? x.out ?? "")), end: () => {} });
  return s;
};

test("an agent in a box gets its terminal in the box", { skip, timeout: 120000 }, async () => {
  store.setSettings({ boxes: true, boxMemory: 0.25 });
  await box.ready();
  const folder = path.join(top, "shop");
  fs.mkdirSync(folder);
  const a = agents.create({ keyId: "test", name: "Ada", model: "test", folder });
  assert.equal(run.list(a.id).place, "box");
  const t = await run.open(a.id, { cols: 71, rows: 19 });
  assert.equal(t.place, "box");
  const s = look(a.id, t.id);
  run.type(a.id, t.id, `echo "at=$PWD $(stty size) $(ls -d ${folder} 2>&1 | head -c 200)"; touch from-box\r`);
  await until(() => /at=\/work 19 71 .*(No such|cannot access)/.test(s.text), `Its folder in the box, in ${JSON.stringify(s.text)}`);
  await until(() => fs.existsSync(path.join(folder, "from-box")), "The file");
  run.resize(a.id, t.id, { cols: 50, rows: 12 });
  run.type(a.id, t.id, 'sleep 0.5; echo "now=$(stty size)"\r');
  await until(() => s.text.includes("now=12 50"), "The new size");
  run.type(a.id, t.id, "\x10\x15echo up''down\r");
  await until(() => s.text.includes("updown"), "Ctrl+P goes to the shell");
  run.type(a.id, t.id, "(trap '' HUP; sleep 7777) & sleep 8888\r");
  const inside = () => box.run(store.getAgentData(a.id), "ps -o args 2>/dev/null || cat /proc/[0-9]*/cmdline | tr '\\0' ' '");
  await until(async () => /sleep 7777[\s\S]*sleep 8888|sleep 8888[\s\S]*sleep 7777/.test(await inside()), "Its programs");
  run.close(a.id, t.id);
  await until(async () => !/sleep (7777|8888)/.test(await inside()), "The end of its programs");
  assert.deepEqual(store.load("box-jobs.json", null), []);
  await box.remove(a.id);
});

test("an agent with full access gets your own shell, also with boxes on", { skip }, async () => {
  const a = agents.create({ keyId: "test", name: "Bo", model: "test", folder: fs.mkdtempSync(path.join(top, "x-")), full: true });
  const t = await run.open(a.id);
  assert.equal(t.place, "own");
  run.close(a.id, t.id);
  setTimeout(() => process.exit(), 1500);
});
