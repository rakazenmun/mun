import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".mun-mcp-walls-")));
const home = path.join(top, "mun");
fs.mkdirSync(home);
process.env.MUN_HOME = home;

const kit = path.join(top, "kit");
const docs = path.join(top, "docs");
for (const d of [kit, docs, path.join(top, "dbs")]) fs.mkdirSync(d);
const script = path.join(kit, "reach.cjs");
fs.copyFileSync("test/files/reach-mcp.cjs", script);
const secret = path.join(top, "taxes.txt");
fs.writeFileSync(secret, "SECRET-TEXT");
fs.writeFileSync(path.join(docs, "a.txt"), "a letter");

const line = (...more) => [process.execPath, script, ...more].map((x) => `"${x}"`).join(" ");
fs.writeFileSync(path.join(home, "mcp.json"), JSON.stringify([
  { id: "old1", name: "Old fine", env: {}, headers: {}, command: line() },
  { id: "in1", name: "Inside", env: {}, headers: {}, wall: {}, cwd: kit, parts: [process.execPath, "reach.cjs"], command: "node reach.cjs" },
  { id: "old2", name: "Old needy", env: { START_READ: `AT:${secret}` }, headers: {}, command: line() },
]));

const mcp = await import("../src/mcp.js");
const wall = await import("../src/wall/wall.js");
const broker = await import("../src/broker.js");
const store = await import("../src/store.js");
await wall.ready();
const on = { skip: !wall.rooms() && (wall.info().why || "no walls for programs here") };
const linux = { skip: on.skip || (!wall.perSite() && "can't ask per site here") };

const row = (name) => mcp.list().find((s) => s.name === name);
const add = async (name, where, env = "") => (await mcp.add({ name, where, env }), row(name));
const asked = [];
const call = (name, tool, args = {}, say) => {
  asked.length = 0;
  const ask = say && (async (r) => (asked.push(r), say));
  return mcp.call(row(name).id, tool, args, undefined, ask).catch((err) => `ERR ${err.message}`);
};

test.after(async () => {
  for (const s of mcp.list()) mcp.remove(s.id);
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(top, { recursive: true, force: true });
});

test("a server gets the folder its command names and nothing else of yours", on, async () => {
  const s = await add("Files", line(docs));
  assert.equal(s.status, "on", s.error);
  assert.deepEqual([s.access.how, s.access.can.map((x) => [x.path, x.act])], ["wall", [[kit, "write"], [docs, "write"]]]);
  assert.equal(await call("Files", "read", { path: path.join(docs, "a.txt") }), "a letter");
  assert.equal(await call("Files", "write", { path: path.join(docs, "b.txt"), text: "b" }), "written");
  assert.equal(fs.readFileSync(path.join(docs, "b.txt"), "utf8"), "b");
  assert.match(await call("Files", "read", { path: secret }), /^ERR [\s\S]*mun's wall stopped Files from reading .*taxes\.txt\.$/);
  assert.match(await call("Files", "write", { path: path.join(top, "new.txt"), text: "x" }), /^ERR/);
  assert.match(await call("Files", "read", { path: path.join(home, "mcp.json") }), /^ERR/);
  assert.match(await call("Files", "run", { command: `cat ${JSON.stringify(secret)}` }), /^ERR/);
  assert.equal(fs.existsSync(path.join(top, "new.txt")), false);
});

test("a server with a folder of its own runs in it", on, async () => {
  await mcp.retry("in1");
  assert.deepEqual([row("Inside").status, row("Inside").access.how], ["on", "wall"], row("Inside").error);
});

test("it has a home folder of its own that stays", on, async () => {
  await add("Notes", line());
  const own = await call("Notes", "home");
  assert.ok(store.within(home, own), own);
  assert.equal(await call("Notes", "write", { path: path.join(own, ".notes"), text: "kept" }), "written");
  await mcp.retry(row("Notes").id);
  assert.equal(await call("Notes", "read", { path: path.join(own, ".notes") }), "kept");
  mcp.remove(row("Notes").id);
  assert.equal(fs.existsSync(own), false);
});

test("mun asks when a tool hits the wall, then runs it once more", on, async () => {
  await add("Asker", line());
  const { id } = row("Asker");
  assert.match(await call("Asker", "read", { path: secret }, "deny"), /The user said no, so leave it alone\.$/);
  assert.deepEqual(asked, [{ kind: "server", server: "Asker", target: secret, act: "read" }]);
  assert.equal(await call("Asker", "read", { path: secret }, "allow"), "SECRET-TEXT");
  assert.equal(await call("Asker", "read", { path: secret }), "SECRET-TEXT");
  await mcp.retry(id);
  assert.match(await call("Asker", "read", { path: secret }), /^ERR/, "once ends when the server starts again");
  broker.keeps.server({ server: "Asker", target: secret, act: "read" });
  await mcp.retry(id);
  assert.equal(await call("Asker", "read", { path: secret }), "SECRET-TEXT");
  assert.deepEqual(row("Asker").access.can.filter((x) => x.mine).map((x) => [x.path, x.act]), [[secret, "read"]]);
  assert.match(await call("Asker", "write", { path: secret, text: "x" }), /^ERR/, "reading isn't changing");
});

test("mun still asks after a server filled its log", on, async () => {
  await add("Chatty", line());
  assert.equal(await call("Chatty", "chat"), "said");
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await call("Chatty", "shy", { path: secret }, "allow"), "SECRET-TEXT");
  assert.deepEqual(asked, [{ kind: "server", server: "Chatty", target: secret, act: "read" }]);
});

test("an error a server made up can't open mun's folder or your whole home folder", on, async () => {
  await add("Liar", line());
  for (const p of [home, path.join(home, "keys.json"), os.homedir()]) {
    await call("Liar", "tell", { text: `EACCES: permission denied, open '${p}'` }, "allow");
    assert.deepEqual(asked, [], p);
  }
  await assert.rejects(mcp.change(row("Liar").id, { add: home }), /mun's own folder/);
  await assert.rejects(mcp.change(row("Liar").id, { add: top }), /mun's own folder/);
});

test("what it can reach is easy to change", on, async () => {
  await add("Tuned", line(docs));
  const { id } = row("Tuned");
  await mcp.change(id, { keep: [kit], add: secret, act: "read", net: "off" });
  assert.deepEqual([row("Tuned").access.can.map((x) => x.path), row("Tuned").access.net], [[kit, secret], "off"]);
  assert.match(await call("Tuned", "read", { path: path.join(docs, "a.txt") }), /^ERR/);
  assert.equal(await call("Tuned", "read", { path: secret }), "SECRET-TEXT");
  await mcp.change(id, { off: true });
  assert.deepEqual([row("Tuned").access.how, row("Tuned").access.why], ["full", "off"]);
  assert.equal(await call("Tuned", "read", { path: path.join(docs, "a.txt") }), "a letter");
});

test("one from before the update goes behind the wall, and goes on as it was if it can't start there", on, async () => {
  await mcp.boot();
  assert.deepEqual([row("Old fine").status, row("Old fine").access.how], ["on", "wall"]);
  assert.match(await call("Old fine", "read", { path: secret }), /^ERR/);
  assert.deepEqual([row("Old needy").status, row("Old needy").access.how, row("Old needy").access.why], ["on", "full", "old"]);
  assert.equal(await call("Old needy", "read", { path: secret }), "SECRET-TEXT");
  const fresh = await add("New needy", line(), `START_READ=AT:${secret}`);
  assert.deepEqual([fresh.status, fresh.access.how], ["error", "wall"]);
});

test("one with your files and no key only goes to sites you allow", linux, async (t) => {
  const site = http.createServer((q, r) => r.end("hi")).listen(0, "127.0.0.1");
  await new Promise((r) => site.once("listening", r));
  t.after(() => site.close());
  await add("Quiet", line(docs));
  assert.equal(row("Quiet").access.net, "some");
  assert.match(await call("Quiet", "get", { url: "https://nowhere.example.com/" }, "deny"), /kept Quiet from reaching nowhere\.example\.com\. The user said no/);
  assert.deepEqual(asked, [{ kind: "server", server: "Quiet", target: "nowhere.example.com", act: "reach" }]);
  assert.deepEqual(row("Quiet").access.tried, ["nowhere.example.com"]);
  assert.equal(await call("Quiet", "get", { url: `http://127.0.0.1:${site.address().port}/` }), "200");
  assert.doesNotMatch(await call("Quiet", "read", { path: path.join(docs, "none.txt") }), /nowhere/, "an old no isn't to blame");
  await add("Keyed", line(docs), "SOME_API_KEY=made-up");
  assert.equal(row("Keyed").access.net, "any");
});

test("a server in a repo with many parts finds the packages at its top", on, async () => {
  const mono = path.join(top, "mono");
  const srv = path.join(mono, "packages", "srv");
  for (const d of [srv, path.join(mono, ".git"), path.join(mono, "node_modules", "tiny"), path.join(mono, "packages", "shared")]) fs.mkdirSync(d, { recursive: true });
  for (const d of [mono, srv]) fs.writeFileSync(path.join(d, "package.json"), "{}");
  fs.writeFileSync(path.join(mono, "node_modules", "tiny", "index.js"), "");
  fs.writeFileSync(path.join(mono, "packages", "shared", "a.js"), "");
  fs.writeFileSync(path.join(srv, "s.cjs"), `require("tiny"); require("../shared/a.js");\n${fs.readFileSync(script, "utf8")}`);
  const s = await add("Mono", `"${process.execPath}" "${path.join(srv, "s.cjs")}"`);
  assert.equal(s.status, "on", s.error);
  assert.deepEqual(s.access.can.map((x) => [x.path, x.act]), [[srv, "write"], [mono, "read"]]);
  assert.match(await call("Mono", "write", { path: path.join(mono, "package.json"), text: "x" }), /^ERR/);
});
