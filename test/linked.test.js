import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".mun-linked-")));
fs.mkdirSync(path.join(top, "disk", "kit"), { recursive: true });
const link = path.join(top, "link");
fs.symlinkSync(path.join(top, "disk"), link, "junction");
process.env.MUN_HOME = path.join(link, "mun");
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";

const plugins = await import("../src/plugins.js");
const mcp = await import("../src/mcp.js");
const wall = await import("../src/wall/wall.js");
const { run } = await import("../src/tools.js");
await wall.ready();
const on = { skip: !wall.rooms() && (wall.info().why || "no walls for programs here") };

test.after(async () => {
  await plugins.shutdown();
  for (const s of mcp.list()) mcp.remove(s.id);
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(top, { recursive: true, force: true });
});

test("plugins start behind the wall when mun's folder is a link", on, async () => {
  for (const access of [[], ["files"], ["network"]]) {
    const id = `at${access.join("") || "none"}`;
    const dir = path.join(top, id);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "mun-plugin.json"), JSON.stringify({ id, name: id, main: "main.mjs", access }));
    fs.writeFileSync(path.join(dir, "main.mjs"), 'export const activate = (mun) => mun.log("up");');
    await plugins.install((await plugins.inspect(dir)).stage);
    const p = plugins.list().find((x) => x.id === id);
    assert.deepEqual([p.error, p.log.map((l) => l.text), p.access.some((a) => a.free)], ["", ["up"], false], id);
  }
});

test("a server in a linked folder starts behind the wall", on, async () => {
  const script = path.join(link, "kit", "reach.cjs");
  fs.copyFileSync("test/files/reach-mcp.cjs", script);
  await mcp.add({ name: "Far", where: `"${process.execPath}" "${script}"`, env: "" });
  const [s] = mcp.list();
  assert.deepEqual([s.status, s.access.how], ["on", "wall"], s.error);
});

test("a server sees a linked folder under the name you gave it", on, async () => {
  fs.mkdirSync(path.join(top, "disk", "docs"));
  fs.writeFileSync(path.join(top, "disk", "docs", "a.txt"), "a letter");
  fs.symlinkSync(path.join(link, "docs"), path.join(top, "papers"));
  const script = path.join(top, "disk", "kit", "reach.cjs");
  await mcp.add({ name: "Docs", where: `"${process.execPath}" "${script}" "${path.join(top, "papers")}"`, env: "" });
  const s = mcp.list().find((x) => x.name === "Docs");
  assert.deepEqual([s.status, s.access.how], ["on", "wall"], s.error);
  const read = (p) => mcp.call(s.id, "read", { path: p }).catch((err) => `ERR ${err.message}`);
  assert.deepEqual([await read(path.join(top, "papers", "a.txt")), await read(path.join(link, "docs", "a.txt"))], ["a letter", "a letter"]);
  assert.match(await read(path.join(link, "mun", "mcp.json")), /^ERR/);
});

test("a command runs Node when mun's folder is a link", on, async () => {
  const folder = path.join(top, "work");
  fs.mkdirSync(folder);
  const agent = { id: "linked1", name: "Ada", folder, rules: [] };
  await wall.online();
  const command = `"${process.execPath}" -e "console.log(40+2)"`;
  assert.match(await run(command, folder, new AbortController().signal, false, agent.id, 20000, agent.id, wall.build(agent, folder, command)), /^exit code 0\n42/);
});

test("tools can write in their cache when mun's folder is a link", on, async () => {
  const folder = path.join(top, "cached");
  fs.mkdirSync(folder);
  const agent = { id: "linked2", name: "Ada", folder, rules: [] };
  await wall.online();
  const code = "for (const k of ['npm_config_cache', 'PIP_CACHE_DIR', 'XDG_DATA_HOME', 'CARGO_HOME']) { fs.mkdirSync(process.env[k], { recursive: true }); fs.writeFileSync(path.join(process.env[k], 'x'), ''); } console.log('all in')";
  const command = `"${process.execPath}" -e "${code}"`;
  assert.match(await run(command, folder, new AbortController().signal, false, agent.id, 20000, agent.id, wall.build(agent, folder, command)), /^exit code 0\nall in/);
});
