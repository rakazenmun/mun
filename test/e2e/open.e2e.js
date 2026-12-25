import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { open } from "../../src/open.js";

const mac = process.platform === "darwin";
const top = fs.mkdtempSync(path.join(os.tmpdir(), "mun-open-"));

async function until(check, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("timed out");
}

test.after(() => fs.rmSync(top, { recursive: true, force: true }));

test("npm run web keeps its link out of the command line on a mac", { skip: process.platform === "win32" }, async () => {
  const log = path.join(top, "log");
  for (const name of ["osascript", "open", "xdg-open"]) fs.writeFileSync(path.join(top, name), `#!/bin/sh\n${name === "osascript" ? "read -r line\n" : ""}echo "${name} args:$* in:$line" >> ${log}\n`, { mode: 0o755 });
  const was = process.env.PATH;
  process.env.PATH = `${top}:${was}`;
  try {
    open("http://localhost:4747/?k=abc");
    await until(() => fs.existsSync(log) && fs.readFileSync(log, "utf8").endsWith("\n"), 10000);
  } finally {
    process.env.PATH = was;
  }
  assert.equal(fs.readFileSync(log, "utf8"), mac ? 'osascript args:- in:open location "http://localhost:4747/?k=abc"\n' : "xdg-open args:http://localhost:4747/?k=abc in:\n");
});

test("the link really opens in the browser on a mac", { skip: !mac }, async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.url);
    res.end("ok");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  open(`http://localhost:${server.address().port}/?k=abc`);
  await until(() => seen.includes("/?k=abc"), 120000);
  server.closeAllConnections();
  server.close();
});
