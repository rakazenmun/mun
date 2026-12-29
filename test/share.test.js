import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-share-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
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
  server.close();
  mock.server.close();
});

const secret = "sk-ant-test-share-998877665544";
let agent;
let folder;

test("nothing to share before a run", async () => {
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret });
  agent = await api("POST", "/api/agents", { keyId: key.id, name: "Writer", model: "claude-test" });
  folder = (await api("GET", `/api/agents/${agent.id}`)).agent.folder || agent.folder;
  assert.ok(folder);
  const out = await api("POST", `/api/agents/${agent.id}/share`, { run: 0 });
  assert.match(out.error, /Nothing to share/);
});

test("a shared run is one escaped page with keys and outside paths taken out", async () => {
  const bad = `<script>alert(1)</script><img src=x onerror=alert(2)>`;
  const outside = path.join(os.homedir(), "secret-stuff", "notes.txt");
  mock.queue.by.Writer = [
    [{ thinking: `Thinking ${bad} with ${secret}` }, { tool: "list_files", input: { path: "." } }],
    [{ thinking: "Done looking." }, { text: `Saved to ${path.join(folder, "a.txt")}, not ${outside}. Key ${secret}. ${bad} [x](javascript:alert(3)) \`${bad}\`\n\n\`\`\`js\n${bad}\n\`\`\`` }],
  ];
  await api("POST", "/api/chat", { to: "Writer", text: `look ${bad}` });
  await until(async () => !mock.queue.by.Writer.length && (await api("GET", `/api/agents/${agent.id}`)).agent.status === "idle");

  const out = await api("POST", `/api/agents/${agent.id}/share`, { run: 0 });
  const { html } = out;
  assert.equal(out.name, "Writer");
  assert.ok(html.startsWith("<!doctype html>"));
  assert.ok(!/<script/i.test(html));
  assert.ok(!/<img src=x/i.test(html));
  assert.ok(!/href="javascript/i.test(html));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.ok(!html.includes(secret));
  assert.ok(html.includes("[key hidden]"));
  assert.ok(!html.includes(folder));
  assert.ok(html.includes(path.join(path.basename(folder), "a.txt")));
  assert.ok(!html.includes(os.homedir() + path.sep));
  assert.ok(!html.includes(home));
  assert.ok(html.includes("[path hidden]"));
  assert.ok(out.hidden.keys >= 2);
  assert.ok(out.hidden.paths >= 1);
  assert.ok(html.includes('href="https://github.com/rakazenmun/mun"'));
  assert.ok(html.includes(`class="ev-think`));
  assert.ok(html.includes(`class="ev-tool`));
  assert.ok(!/<link|@import|url\(http/i.test(html));
});

test("thinking and tool output can be left out", async () => {
  const out = await api("POST", `/api/agents/${agent.id}/share`, { run: 0, thinking: false, output: false });
  assert.ok(!out.html.includes(`class="ev-think`));
  assert.ok(out.html.includes(`class="ev-tool`));
  assert.ok(!/class="ev-tool[^"]*"><summary>.*?<\/summary><pre>/s.test(out.html));
  const all = await api("POST", `/api/agents/${agent.id}/share`, { run: "all" });
  assert.ok(all.html.includes("Done looking."));
});

test("a gif run is plain steps with keys and outside paths taken out", async () => {
  const out = await api("POST", `/api/agents/${agent.id}/reel`, { run: 0 });
  const kinds = out.items.map((i) => i.k);
  assert.equal(out.name, "Writer");
  assert.equal(kinds[0], "me");
  assert.ok(kinds.includes("think"));
  assert.ok(kinds.includes("tool"));
  const all = JSON.stringify(out);
  assert.ok(!all.includes(secret));
  assert.ok(!all.includes(folder));
  assert.ok(!all.includes(os.homedir() + path.sep));
  assert.ok(all.includes("[key hidden]"));
  assert.ok(out.hidden.keys >= 2);
  const text = out.items.findLast((i) => i.k === "msg").text;
  assert.ok(!text.includes("```"));
  assert.ok(text.includes(path.join(path.basename(folder), "a.txt")));
  const bare = await api("POST", `/api/agents/${agent.id}/reel`, { run: 0, thinking: false, output: false });
  assert.ok(!bare.items.some((i) => i.k === "think"));
  assert.ok(bare.items.filter((i) => i.k === "tool").every((i) => !i.out));
  const none = await api("POST", `/api/agents/${agent.id}/reel`, { run: 9 });
  assert.match(none.error, /Nothing to share/);
});

test("keys mun doesn't hold are hidden by their shape, asks included", async () => {
  const share = await import("../src/share.js");
  const body = "abcDEF0123456789abcDEF0123456789";
  const keys = ["hf_", "nvapi-", "pplx-", "glpat-", ["sk", "live", ""].join("_")].map((x) => x + body);
  const jwt = [`eyJ${body}`, `eyJ${body}`, body].join(".");
  const event = (e) => ({ at: Date.now(), n: 1, type: "ask", kind: "command", answer: "allowed once", reason: "", detail: "", ...e });
  const events = [
    ...keys.map((k) => event({ target: `use ${k} now` })),
    event({ target: `curl -H "Authorization: Bearer ${body}" https://api.example.com` }),
    event({ target: `SOME_API_KEY=${body} node a.js`, reason: `It needs ${jwt}` }),
    event({ type: "tool", name: "read_file", label: "id", status: "done", output: `-----BEGIN ${"RSA"} PRIVATE KEY-----\n${body}\n-----END RSA PRIVATE KEY-----\nconst key = makeKey();` }),
  ];
  for (const out of [share.page({ name: "Writer", model: "m", folder }, events).html, JSON.stringify(share.reel({ name: "Writer", model: "m", folder }, events))]) {
    assert.ok(!out.includes(body), out.slice(Math.max(0, out.indexOf(body) - 60), out.indexOf(body) + 40));
    assert.ok(out.includes("SOME_API_KEY=[key hidden]") && out.includes("const key = makeKey();"));
  }
});

test("no part of a shared run, gif or debate lets a saved key or a folder of yours through", async () => {
  const share = await import("../src/share.js");
  const away = path.join(os.homedir(), "private place", "plan.txt");
  const leak = `the <b>key</b> ${secret} in "${away}"`;
  const at = Date.now();
  const events = [
    { type: "thinking", at, end: at + 2000, text: leak },
    { type: "text", at, text: leak },
    ...["path", "command", "web", "plan", "guide", "mcp", "helper", "rule", "open"].map((kind) => ({ type: "ask", at, kind, answer: "denied", target: leak, detail: leak, reason: leak, why: leak })),
    { type: "tool", at, name: "run_command", label: leak, status: "done", note: leak, output: leak },
    { type: "tool", at, name: "read_file", label: away, status: "failed", output: leak },
    { type: "msg", at, dir: "in", from: "user", to: "Writer", text: leak, files: [{ name: leak }] },
    { type: "msg", at, dir: "in", from: "user", to: "Writer", text: "x", marks: [{ show: leak, line: "line 1", text: leak }] },
    { type: "msg", at, dir: "out", to: "user", text: leak, files: [{ name: leak }] },
    { type: "msg", at, dir: "in", from: "Bo", to: "everyone", text: leak },
    { type: "error", at, text: leak },
    { type: "note", at, text: leak },
  ];
  const who = { name: "Writer", model: leak, folder };
  const side = (id) => ({ id, name: id, side: leak, folder });
  const talk = { at, question: leak, why: leak, sides: [side("a"), side("b")], entries: [{ kind: "user", text: leak }, { agentId: "a", by: "a", round: 1, text: leak, steps: events }] };
  for (const out of [share.page(who, events).html, JSON.stringify(share.reel(who, events)), share.debate(talk).html]) {
    assert.ok(!out.includes(secret));
    assert.ok(!out.includes("private place"), out.slice(out.indexOf("private place") - 200, out.indexOf("private place") + 20));
    assert.ok(!out.includes(os.homedir() + path.sep));
  }
  for (const html of [share.page(who, events).html, share.debate(talk).html]) assert.ok(!html.includes("<b>key</b>"));
  const { items } = share.reel(who, events);
  assert.deepEqual(items.filter((i) => ["me", "msg"].includes(i.k)).map((i) => [i.by, i.to, i.files.length]), [[undefined, undefined, 1], [undefined, undefined, 0], ["Writer", "You", 1], ["Bo", "everyone", 0]]);
});
