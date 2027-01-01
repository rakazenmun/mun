import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { mockServer } from "./mock.js";
import { serve } from "./files/http-mcp.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-mcp-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const mcp = await import("../src/mcp.js");
const store = await import("../src/store.js");
const { clean } = await import("../src/bus.js");
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = server.token;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

test.after(() => {
  for (const s of mcp.list()) mcp.remove(s.id);
  server.close();
  mock.server.close();
});

function noWall(t) {
  process.env.MUN_WALLS = "off";
  t.after(() => delete process.env.MUN_WALLS);
}

test("command lines split like a shell", () => {
  assert.deepEqual(mcp.words(`npx -y "my server" 'a b' c`), ["npx", "-y", "my server", "a b", "c"]);
});

test("an agent uses tools from an MCP server", async () => {
  const script = path.resolve("test/files/echo-mcp.js");
  assert.match((await api("POST", "/api/mcp", { name: "x", where: "node a.js", env: "BAD" })).error, /NAME=value/);
  const { servers } = await api("POST", "/api/mcp", { name: "Echo", where: `${process.execPath} "${script}"`, env: "END=!" });
  assert.deepEqual([servers[0].status, servers[0].tools, servers[0].env], ["on", ["shout", "fail"], ["END"]]);
  assert.equal(JSON.stringify(servers).includes("END=!"), false);
  const bad = (await api("POST", "/api/mcp", { name: "Broken", where: "no-such-command-here" })).servers.find((s) => s.name === "Broken");
  assert.equal(bad.status, "error");
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-123456" });
  const agent = await api("POST", "/api/agents", { keyId: key.id, name: "Caller", model: "claude-test", mcp: [servers[0].id] });
  mock.queue.by.Caller = [
    [{ tool: "mcp_echo_shout", input: { text: "hi" } }],
    [{ tool: "mcp_echo_fail", input: {} }],
    [{ text: "done" }],
  ];
  await api("POST", "/api/chat", { to: "Caller", text: "shout hi" });
  const req = await until(async () => (await api("GET", "/api/state")).requests[0]);
  assert.deepEqual([req.kind, req.target, req.detail], ["mcp", "Echo · shout", '{"text":"hi"}']);
  await api("POST", `/api/requests/${req.id}`, { choice: "once" });
  const req2 = await until(async () => (await api("GET", "/api/state")).requests[0]);
  await api("POST", `/api/requests/${req2.id}`, { choice: "always" });
  await until(async () => !mock.queue.by.Caller.length && (await api("GET", `/api/agents/${agent.id}`)).agent.status === "idle");
  const sent = mock.seen.filter((s) => s.body?.tools).at(-1).body;
  assert.ok(sent.tools.some((t) => t.name === "mcp_echo_shout" && t.input_schema.properties.text));
  const results = sent.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === "tool_result");
  assert.match(JSON.stringify(results[0]), /HI!/);
  assert.equal(results[1].is_error, true);
  assert.match(JSON.stringify(results[1]), /nope/);
  const other = await api("POST", "/api/agents", { keyId: key.id, name: "Plain", model: "claude-test" });
  assert.deepEqual(other.mcp, []);
});

test("a server that stops comes back by itself, and one that keeps stopping says so", async (t) => {
  noWall(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mun-mcp-stop-"));
  const script = path.join(dir, "stop.mjs");
  fs.writeFileSync(script, `import fs from "node:fs";\nfs.appendFileSync(${JSON.stringify(path.join(dir, "pids"))}, process.pid + "\\n");\nawait import(${JSON.stringify(pathToFileURL(path.resolve("test/files/echo-mcp.js")).href)});\n`);
  const pids = () => fs.readFileSync(path.join(dir, "pids"), "utf8").trim().split("\n").map(Number);
  const { servers } = await api("POST", "/api/mcp", { name: "Stops", where: `"${process.execPath}" "${script}"` });
  const { id } = servers.find((s) => s.name === "Stops");
  const now = () => mcp.list().find((s) => s.id === id);
  assert.equal(await mcp.call(id, "shout", { text: "a" }), "A");
  process.kill(pids()[0], "SIGKILL");
  await until(() => now().status === "starting");
  await until(() => now().status === "on");
  assert.equal(await mcp.call(id, "shout", { text: "b" }), "B");
  for (const n of [2, 3, 4]) {
    await until(() => now().status === "on" && pids().length === n, 15000);
    process.kill(pids().at(-1), "SIGKILL");
    await until(() => now().status !== "on");
  }
  assert.deepEqual([now().status, now().error], ["error", "Stops keeps stopping. Press Reconnect to try again."]);
  await api("POST", `/api/mcp/${id}/retry`);
  assert.equal(now().status, "on");
  await api("DELETE", `/api/mcp/${id}`);
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(now(), undefined);
});

test("a URL server that restarted gets a fresh session and the call goes through", async () => {
  const web = await serve({ session: true });
  const { servers } = await api("POST", "/api/mcp", { name: "Session", where: web.url });
  const { id } = servers.find((s) => s.name === "Session");
  assert.equal(await mcp.call(id, "ping", {}), "pong");
  web.restart();
  assert.equal(await mcp.call(id, "ping", {}), "pong");
  await api("DELETE", `/api/mcp/${id}`);
  web.server.close();
});

test("an address that isn't a server says so in a few words", async () => {
  const page = `<!DOCTYPE html><title>Not here</title>${"<p>x</p>".repeat(900)}`;
  const site = http.createServer((req, res) => {
    const code = Number(req.url.slice(1));
    res.writeHead(code, { "content-type": "text/html" }).end(page);
  });
  await new Promise((done) => site.listen(0, "127.0.0.1", done));
  const host = `127.0.0.1:${site.address().port}`;
  const says = async (where) => {
    const { servers } = await api("POST", "/api/mcp", { name: "Wrong", where });
    const s = servers.find((s) => s.name === "Wrong");
    await api("DELETE", `/api/mcp/${s.id}`);
    return s.error;
  };
  try {
    for (const code of [404, 500]) assert.equal(await says(`http://${host}/${code}`), `${host} answered ${code}. Check the address.`);
    assert.equal(await says(`http://${host}/200`), `${host} sent back something mun couldn't read. Check the address.`);
  } finally {
    site.close();
    site.closeAllConnections();
  }
  assert.equal(await says(`http://${host}/404`), `Couldn't reach ${host}. Check the address and your internet, then try again.`);
});

test("a URL server gets the headers you give it", async () => {
  const web = await serve({ key: "abc123" });
  try {
    const bad = (await api("POST", "/api/mcp", { name: "Keyed", where: web.url, headers: "x-api-key abc" })).error;
    assert.match(bad, /Name: value/);
    const { servers } = await api("POST", "/api/mcp", { name: "Keyed", where: web.url, headers: "x-api-key: abc123" });
    const s = servers.find((s) => s.name === "Keyed");
    assert.deepEqual([s.status, s.tools, s.headers], ["on", ["ping"], ["x-api-key"]]);
    assert.equal(JSON.stringify(servers).includes("abc123"), false);
  } finally {
    web.server.close();
  }
});

test("a URL server that needs sign-in opens the browser, then keeps and refreshes its token", async () => {
  const web = await serve({ oauth: true });
  try {
    let { servers } = await api("POST", "/api/mcp", { name: "Linear", where: web.url });
    let s = servers.find((s) => s.name === "Linear");
    assert.equal(s.status, "signin");
    const link = new URL(s.signin);
    assert.equal(link.pathname, "/authorize");
    assert.equal(link.searchParams.get("client_id"), "client-1");
    assert.equal(link.searchParams.get("redirect_uri"), `http://127.0.0.1:${server.address().port}/mcp/callback`);
    const state = link.searchParams.get("state");
    assert.match(await (await fetch(`${base}/mcp/callback?state=wrong&code=good`)).text(), /old/);
    const page = await (await fetch(`${base}/mcp/callback?state=${state}&code=good`)).text();
    assert.match(page, /Signed in to Linear/);
    s = (await api("GET", "/api/state")).mcp.find((s) => s.name === "Linear");
    assert.deepEqual([s.status, s.tools], ["on", ["ping"]]);
    assert.ok(web.seen.auth.includes("Bearer tok-1"));
    assert.equal(JSON.stringify(s).includes("tok-1"), false);
    const saved = JSON.parse(fs.readFileSync(path.join(home, "mcp-auth.json"), "utf8"));
    assert.equal(saved[s.id].tokens.access_token, "tok-1");
    if (process.platform !== "win32") assert.equal(fs.statSync(path.join(home, "mcp-auth.json")).mode & 0o777, 0o600);
    web.expire();
    s = (await api("POST", `/api/mcp/${s.id}/retry`)).servers.find((s) => s.name === "Linear");
    assert.equal(s.status, "on");
    assert.equal(web.seen.tokens, 2);
    assert.ok(web.seen.auth.includes("Bearer tok-2"));
    assert.ok(store.secrets().includes("tok-2"));
    await api("DELETE", `/api/mcp/${s.id}`);
    assert.equal(JSON.parse(fs.readFileSync(path.join(home, "mcp-auth.json"), "utf8"))[s.id], undefined);
  } finally {
    web.server.close();
  }
});

test("a server that starts slowly gets a plain error and connects on Reconnect", async () => {
  const script = path.resolve("test/files/slow-mcp.js");
  process.env.MUN_MCP_WAIT_MS = "300";
  try {
    let s = (await api("POST", "/api/mcp", { name: "Slow", where: `${process.execPath} "${script}"`, env: "DELAY=3000" })).servers.find((s) => s.name === "Slow");
    assert.equal(s.status, "error");
    assert.match(s.error, /Slow took too long to start\. Press Reconnect/);
    assert.doesNotMatch(s.error, /-32001|MCP error/);
    process.env.MUN_MCP_WAIT_MS = "20000";
    s = (await api("POST", `/api/mcp/${s.id}/retry`)).servers.find((s) => s.name === "Slow");
    assert.deepEqual([s.status, s.tools], ["on", ["shout", "fail"]]);
    const gone = (await api("POST", "/api/mcp", { name: "Quits", where: `${process.execPath} -e "process.exit(1)"` })).servers.find((s) => s.name === "Quits");
    assert.equal(gone.status, "error");
    assert.match(gone.error, /Quits stopped before it was ready/);
  } finally {
    delete process.env.MUN_MCP_WAIT_MS;
  }
});

test("secret env values, headers and sign-in tokens of MCP servers are hidden from chat and shares", async () => {
  const { servers } = await api("POST", "/api/mcp", { name: "Hidden", where: "http://127.0.0.1:9/mcp", headers: "Authorization: Bearer hdr-secret-value-2\nAccept: text/plain-long", env: "" });
  const env = (await api("POST", "/api/mcp", { name: "Envy", where: "no-such-command-here", env: "GITHUB_TOKEN=ghx-secret-value-1\nMODE=plain-long-value" })).servers;
  assert.equal(clean("a ghx-secret-value-1 b"), "a [key hidden] b");
  assert.equal(clean("a hdr-secret-value-2 b"), "a [key hidden] b");
  assert.equal(clean("plain-long-value text/plain-long"), "plain-long-value text/plain-long");
  for (const s of [...servers, ...env].filter((s) => ["Hidden", "Envy"].includes(s.name))) await api("DELETE", `/api/mcp/${s.id}`);
  assert.equal(clean("ghx-secret-value-1"), "ghx-secret-value-1");
});

test("a key in a command or an address of a server you added is hidden", async () => {
  await api("POST", "/api/mcp", { name: "Args", where: 'no-such-command-here --api-key arg-secret-value-3 --mode auto "a b"' });
  const { servers } = await api("POST", "/api/mcp", { name: "Addr", where: "http://127.0.0.1:9/mcp?token=url-secret-value-4" });
  const shown = servers.filter((s) => ["Args", "Addr"].includes(s.name));
  assert.deepEqual(shown.map((s) => s.command || s.url), ['no-such-command-here --api-key [key hidden] --mode auto "a b"', "http://127.0.0.1:9/mcp?token=[key hidden]"]);
  assert.equal(clean("arg-secret-value-3 url-secret-value-4 auto"), "[key hidden] [key hidden] auto");
  for (const s of shown) await api("DELETE", `/api/mcp/${s.id}`);
});

test("removing a server forgets the tools you always allowed", async () => {
  const { id } = store.addAgent({ keyId: "local", name: "Keeper", model: "m" });
  const { servers } = await api("POST", "/api/mcp", { name: "Notes", where: "no-such-command-here" });
  for (const target of ["Notes · save", "Notes too · save"]) store.addRule(id, { kind: "mcp", target });
  await api("DELETE", `/api/mcp/${servers.find((s) => s.name === "Notes").id}`);
  assert.deepEqual(store.rulesFor(id).map((r) => r.target), ["Notes too · save"]);
});

test("a server you remove while it's starting doesn't stay on", async (t) => {
  noWall(t);
  const pid = path.join(home, "pid.txt");
  const slow = path.join(home, "slow.mjs");
  fs.writeFileSync(slow, `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(pid)}, String(process.pid)); await import(${JSON.stringify(pathToFileURL(path.resolve("test/files/slow-mcp.js")).href)});`);
  const added = api("POST", "/api/mcp", { name: "Brief", where: `${process.execPath} "${slow}"`, env: "DELAY=1000" });
  const id = await until(async () => fs.existsSync(pid) && fs.readFileSync(pid, "utf8") && mcp.list().find((s) => s.name === "Brief").id);
  const child = Number(fs.readFileSync(pid, "utf8"));
  await api("DELETE", `/api/mcp/${id}`);
  await added;
  await new Promise((r) => setTimeout(r, 2000));
  await until(() => {
    try {
      return !process.kill(child, 0);
    } catch {
      return true;
    }
  }, 5000);
  assert.equal(mcp.list().some((s) => s.name === "Brief"), false);
});

const many = `"${process.execPath}" "${path.resolve("test/files/many-mcp.js")}"`;

test("every tool of a server shows up, on every page of its list", async () => {
  const { servers } = await api("POST", "/api/mcp", { name: "Pages", where: many });
  assert.equal(servers.find((s) => s.name === "Pages").tools.length, 5);
});

test("a list of tools that never ends still connects", async () => {
  const { servers } = await api("POST", "/api/mcp", { name: "Endless", where: many, env: "ENDLESS=1" });
  const mine = servers.find((s) => s.name === "Endless");
  assert.deepEqual([mine.status, mine.tools.length], ["on", 2]);
  await api("DELETE", `/api/mcp/${mine.id}`);
});

test("tools whose names get cut or cleaned to the same thing stay apart", async () => {
  const { id } = mcp.list().find((s) => s.name === "Pages");
  const tools = mcp.toolsFor({ mcp: [id] });
  assert.equal(new Set(tools.map((t) => t.name)).size, 5);
  assert.ok(tools.every((t) => /^[\w-]{1,64}$/.test(t.name)));
  assert.deepEqual(tools.map((t) => t.mcp.tool).slice(0, 2), ["get.item", "get_item"]);
});

test("a tool that works for longer than a minute isn't cut off", async () => {
  const { id } = mcp.list().find((s) => s.name === "Pages");
  const real = globalThis.setTimeout;
  const waits = [];
  globalThis.setTimeout = (fn, ms, ...more) => (waits.push(ms), real(fn, ms, ...more));
  try {
    assert.equal(await mcp.call(id, "last", {}), "last");
  } finally {
    globalThis.setTimeout = real;
  }
  assert.ok(waits.some((ms) => ms >= 10 * 60000), String(waits));
  assert.ok(!waits.includes(60000));
});

test("a command that isn't on the computer says so, behind the wall too", async () => {
  await mcp.add({ name: "Nowhere", where: "no-such-mcp-command --x", env: "" });
  const s = mcp.list().find((x) => x.name === "Nowhere");
  assert.match(s.error, /^Couldn't find no-such-mcp-command\./);
  mcp.remove(s.id);
});
