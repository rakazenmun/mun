import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-docs-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const docs = await import("../src/docs.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = server.token;
const files = path.join(import.meta.dirname, "files");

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

test("documents come back as text", async () => {
  assert.equal(await docs.text(path.join(files, "a.pdf")), "Page 1\nHello from a PDF page one\n\nPage 2\nSecond page text");
  assert.equal(await docs.text(path.join(files, "a.docx")), "Title\nHello docx & friends.\nSecond para.");
  assert.equal(await docs.text(path.join(files, "a.xlsx")), "Sheet 1\na\tb\n1\thello\n2\tworld");
  assert.match(await docs.text(path.join(files, "a.pptx")), /^Slide 1\nTitle\nHello docx/);
});

test("a small file that unpacks to something huge isn't read", async () => {
  const name = Buffer.from("word/document.xml");
  const data = zlib.deflateRawSync(Buffer.alloc(3e8, "a"));
  const local = Buffer.alloc(30);
  local.writeUInt16LE(name.length, 26);
  const dir = Buffer.alloc(46);
  dir.writeUInt16LE(8, 10);
  dir.writeUInt32LE(data.length, 20);
  dir.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", "latin1");
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(local.length + name.length + data.length, 16);
  await assert.rejects(docs.text("bomb.docx", Buffer.concat([local, name, data, dir, name, end])), /over 100 MB when it's unpacked/);
});

test("an attached PDF reaches the model and read_file reads a Word file", async () => {
  const up = (name, type) => api("POST", "/api/uploads", { name, type, data: fs.readFileSync(path.join(files, name)).toString("base64") });
  const pdf = await up("a.pdf", "application/pdf");
  const doc = await up("a.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "Work", secret: "sk-ant-docs-0123456789" });
  const a = await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-sonnet-5-5" });
  mock.queue.by.Ada = [[{ tool: "read_file", input: { path: "attachments/a.docx" } }], [{ tool: "send_message", input: { to: "user", text: "Read both." } }]];
  await api("POST", "/api/chat", { to: "Ada", text: "read these", files: [pdf.id, doc.id] });
  await until(async () => (await api("GET", `/api/agents/${a.id}`)).agent.status === "idle" && mock.queue.by.Ada.length === 0);
  const sent = mock.seen.filter((s) => s.url.startsWith("/v1/messages") && s.body.stream).map((s) => s.body.messages);
  const first = sent[0][0].content;
  assert.ok(first.some((b) => b.type === "document" && b.source.media_type === "application/pdf" && b.source.data.length > 100));
  assert.match(first.at(-1).text, /a\.pdf .*also shown to you/);
  assert.match(first.at(-1).text, /a\.docx .*read_file gives its text/);
  assert.match(JSON.stringify(sent[1]), /Hello docx & friends/);
});
