import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

process.env.MUN_HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-details-")));
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const { runTool } = await import("../src/tools.js");
const undo = await import("../src/undo.js");
const docs = await import("../src/docs.js");
const { explain } = await import("../src/errors.js");
const { start } = await import("../src/server.js");
const win = process.platform === "win32";

let n = 0;
function setup(files = {}) {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-details-f-")));
  const agent = { id: `d${++n}`, name: "Dot", folder };
  const asked = [];
  const ctx = { signal: new AbortController().signal, ask: async (req) => (asked.push(req), "allow") };
  const at = (p) => path.join(folder, p);
  for (const [p, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(at(p)), { recursive: true });
    fs.writeFileSync(at(p), data);
  }
  return { agent, asked, at, read: (p) => fs.readFileSync(at(p), "utf8"), run: async (name, input) => (await runTool(agent, name, input, ctx)).output };
}

test("edit_file keeps Windows line breaks", async () => {
  const s = setup({ "a.txt": "one\r\ntwo\r\nthree\r\n", "b.txt": "one\r\ntwo\nthree\r\n" });
  await s.run("edit_file", { path: "a.txt", old: "one\ntwo", new: "1\n1.5\n2" });
  assert.equal(s.read("a.txt"), "1\r\n1.5\r\n2\r\nthree\r\n");
  await s.run("edit_file", { path: "a.txt", old: "2\r\nthree", new: "2\r\n3" });
  assert.equal(s.read("a.txt"), "1\r\n1.5\r\n2\r\n3\r\n");
  await s.run("edit_file", { path: "b.txt", old: "two\nthree", new: "2\n3" });
  assert.equal(s.read("b.txt"), "one\r\n2\n3\r\n");
});

test("delete_file takes away a link and leaves what it points to", { skip: win }, async () => {
  const s = setup({ "real/a.txt": "a" });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "mun-details-o-"));
  fs.writeFileSync(path.join(out, "b.txt"), "b");
  fs.symlinkSync("real/a.txt", s.at("one"));
  fs.symlinkSync(out, s.at("two"));
  fs.symlinkSync("nowhere", s.at("three"));
  for (const p of ["one", "two", "three"]) assert.equal(await s.run("delete_file", { path: p }), `Deleted ${p}.`);
  assert.deepEqual(fs.readdirSync(s.agent.folder), ["real"]);
  assert.equal(s.read("real/a.txt"), "a");
  assert.equal(fs.readFileSync(path.join(out, "b.txt"), "utf8"), "b");
  assert.deepEqual(s.asked, []);
  undo.undo(s.agent.id, undo.list(s.agent.id)[0].id, false);
  assert.equal(fs.readlinkSync(s.at("one")), "real/a.txt");
});

test("undo takes back a command that made a link", { skip: win }, async () => {
  const s = setup({ "a.txt": "a" });
  await s.run("run_command", { command: "ln -s a.txt b.txt && ln -s /etc c && echo hi > d.txt", reason: "x" });
  undo.undo(s.agent.id, undo.list(s.agent.id).at(-1).id, false);
  assert.deepEqual(fs.readdirSync(s.agent.folder), ["a.txt"]);
  await s.run("run_command", { command: "ln -s a.txt b.txt", reason: "x" });
  await s.run("run_command", { command: "ln -sf /etc b.txt", reason: "x" });
  const [, first, second] = undo.list(s.agent.id);
  assert.match(undo.lines(s.agent.id, second.id, 0).note, /link/);
  undo.undo(s.agent.id, second.id, false);
  assert.equal(fs.readlinkSync(s.at("b.txt")), "a.txt");
  undo.undo(s.agent.id, first.id, false);
  assert.deepEqual(fs.readdirSync(s.agent.folder), ["a.txt"]);
});

test("undo gives a deleted script back its right to run", { skip: win }, async () => {
  const s = setup({ "a.sh": "echo a", "b.sh": "echo b" });
  for (const p of ["a.sh", "b.sh"]) fs.chmodSync(s.at(p), 0o755);
  await s.run("delete_file", { path: "a.sh" });
  await s.run("run_command", { command: "rm b.sh", reason: "x" });
  for (const c of undo.list(s.agent.id)) undo.undo(s.agent.id, c.id, false);
  for (const p of ["a.sh", "b.sh"]) assert.equal(fs.statSync(s.at(p)).mode & 0o777, 0o755, p);
});

test("list_files keeps a big folder short and says what it left out", async () => {
  const many = (dirs, files) => Object.fromEntries(Array.from({ length: dirs }, (_, d) => Array.from({ length: files }, (_, f) => [`d${d}/f${f}.txt`, ""])).flat());
  const s = setup({ ...many(9, 200), "a.txt": "", "d1/sub/b.txt": "" });
  const out = await s.run("list_files", {});
  assert.match(out, /^a\.txt\nd0\/: 200 files, list d0 to see them\n/);
  assert.match(out, /\nd1\/sub\/: b\.txt\n/);
  assert.ok(out.length < 8000, out.length);
  assert.match(await s.run("list_files", { path: "d8" }), /^f0\.txt, f1\.txt, /);
  assert.match(await setup(many(1500, 1)).run("list_files", {}), /^d0\/: f0\.txt\n[\s\S]*\n\(d\d+\/ and more aren't listed here\. Give a path to list one folder\.\)$/);
  assert.equal(await setup(many(3, 5)).run("list_files", {}), Object.keys(many(3, 5)).map((f, i) => (i % 5 ? f : `${path.dirname(f)}/\n${f}`)).join("\n"));
});

test("search_files says which big files it left out", async () => {
  const s = setup({ "big.log": `${"x".repeat(99)}\n`.repeat(21000) + "needle\n", "big.bin": Buffer.alloc(3e6), "a.txt": "hay", "wide.txt": Buffer.from(`\ufeff${"x".repeat(1100000)}`, "utf16le") });
  assert.match(await s.run("search_files", { query: "needle" }), /^\[Files over 2 MB aren't searched: big\.log, wide\.txt\.\]\nNo line/);
});

test("letters that arrive in two pieces stay whole", async () => {
  const s = setup({ "slow.mjs": `process.stdout.write(Buffer.from([0x56, 0xe1, 0xbb])); setTimeout(() => process.stdout.write(Buffer.from([0x87, 0x74])), 300);` });
  assert.match(await s.run("run_command", { command: "node slow.mjs", reason: "x" }), /Vệt/);

  const server = await start({ port: 0 });
  const { status, error } = await new Promise((done) => {
    const req = http.request({ port: server.address().port, method: "POST", path: "/api/rules", headers: { "x-mun-token": server.token, "content-type": "application/json" } }, (res) => {
      let out = "";
      res.on("data", (d) => (out += d)).on("end", () => done({ status: res.statusCode, ...JSON.parse(out) }));
    });
    const data = Buffer.from(JSON.stringify({ how: "never", text: "Đụng vào thư mục Việt" }));
    const at = data.indexOf("ệ") + 1;
    req.write(data.subarray(0, at));
    setTimeout(() => req.end(data.subarray(at)), 200);
  });
  assert.equal(status, 200, error);
  const saved = JSON.parse(fs.readFileSync(path.join(process.env.MUN_HOME, "plain.json"), "utf8"));
  assert.equal(saved.rules[0].text, "Đụng vào thư mục Việt");
  server.close();
});

test("fetch_url reads odd pages", async (t) => {
  const pages = {
    "/odd": ["text/html", "<p>a &#99999999; b &#x1F600; &#55296;</p>"],
    "/old": ["text/html; charset=windows-1252", Buffer.from("<p>caf\xe9</p>", "latin1")],
    "/meta": ["text/html", Buffer.from('<meta charset="shift_jis"><p>\x93\xfa\x96\x7b</p>', "latin1")],
    "/pic": ["image/png", Buffer.from([0x89, 0x50, 0, 0, 1])],
    "/pdf": ["application/pdf", "%PDF-1.4 x"],
  };
  const server = http.createServer((req, res) => {
    if (req.url === "/go") return res.writeHead(302, { location: "../there?x=1" }).end();
    const [type, data] = pages[req.url];
    res.writeHead(200, { "content-type": type }).end(data);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const s = setup();
  const get = (p) => s.run("fetch_url", { url: base + p, reason: "x" });
  assert.match(await get("/odd"), /a &#99999999; b 😀/);
  assert.match(await get("/old"), /café/);
  assert.match(await get("/meta"), /日本/);
  assert.equal(await get("/pic"), "HTTP 200\nThis is image/png, 5 bytes, not text.");
  assert.equal(await get("/pdf"), "HTTP 200\nThis is application/pdf, 10 bytes, not text.");
  assert.match(await get("/go"), new RegExp(`Redirected \\(302\\) to ${base}/there\\?x=1\\.`));
});

test("an Excel sheet keeps empty cells and empty texts in place", async () => {
  const files = {
    "xl/sharedStrings.xml": "<sst><si><t>Name</t></si><si/><si><t xml:space=\"preserve\">Phone &#x2706;</t></si></sst>",
    "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"/><row r="3"><c r="A3"><v>1</v></c><c r="AB3"><v>28</v></c></row></sheetData></worksheet>',
  };
  const zip = [];
  const dir = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = zlib.deflateRawSync(text);
    const head = Buffer.alloc(30);
    head.writeUInt16LE(name.length, 26);
    const row = Buffer.alloc(46);
    row.writeUInt16LE(8, 10);
    row.writeUInt32LE(data.length, 20);
    row.writeUInt16LE(name.length, 28);
    row.writeUInt32LE(at, 42);
    zip.push(head, Buffer.from(name), data);
    dir.push(row, Buffer.from(name));
    at += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", "latin1");
  end.writeUInt16LE(2, 10);
  end.writeUInt32LE(at, 16);
  const lines = (await docs.text("a.xlsx", Buffer.concat([...zip, ...dir, end]))).split("\n");
  assert.deepEqual(lines, ["# Sheet 1", "Name,,Phone ✆", "", `1${",".repeat(27)}28`]);
});

test("limits are waited out for as long as the company says", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const wait = (message) => Math.round((explain(Object.assign(new Error(message), { status: 429 }), { provider: "openai" }, "m").until - Date.now()) / 1000);
  assert.equal(wait("Rate limit reached. Please try again in 1h6m2s."), 3962);
  assert.equal(wait("Please try again in 6m0s."), 360);
  assert.equal(wait("Please try again in 21.5s."), 22);
  assert.equal(wait("Please try again in 340ms."), 0);
  assert.equal(wait("Please try again in 20 seconds."), 20);
  assert.equal(wait("Please try again in 2 minutes."), 120);
  assert.equal(wait("Slow down."), 60);
});

test("Gemini's free limit is a limit and not a missing payment", () => {
  const error = { code: 429, status: "RESOURCE_EXHAUSTED", message: "You exceeded your current quota, please check your plan and billing details.", details: [{ violations: [{ quotaMetric: "generate_content_free_tier_requests", quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier", quotaValue: "20" }] }, { retryDelay: "40s" }] };
  const out = explain(Object.assign(new Error(JSON.stringify({ error })), { status: 429 }), { provider: "gemini" }, "gemini-x");
  assert.match(out.line, /free tier limit reached: 20 requests a day/);
  assert.ok(out.until > Date.now());
  const paid = explain(Object.assign(new Error("You exceeded your current quota, please check your plan and billing details."), { status: 429, error: { code: "insufficient_quota", message: "You exceeded your current quota, please check your plan and billing details." } }), { provider: "openai" }, "m");
  assert.match(paid.line, /out of credit/);
});

test("Stop ends an agent that waits for you to hand back its screen", async () => {
  const box = await import("../src/box.js");
  const stop = new AbortController();
  box.hold("d-held", true);
  setTimeout(() => stop.abort(), 50);
  const out = await Promise.race([box.act({ id: "d-held" }, { action: "screenshot" }, stop.signal).catch((err) => err.message), new Promise((r) => setTimeout(r, 2000, "still waiting"))]);
  box.hold("d-held", false);
  assert.equal(out, "Stopped.");
});
