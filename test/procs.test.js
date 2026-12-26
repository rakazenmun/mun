import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { tar, tarOn } from "../src/procs.js";

test("windows unpacks with its own tar, not the first one in PATH", () => {
  const all = () => true;
  assert.equal(tarOn("win32", "D:\\Win", all), "D:\\Win\\System32\\tar.exe");
  assert.equal(tarOn("win32", "", all), "C:\\Windows\\System32\\tar.exe");
  assert.equal(tarOn("win32", "C:\\Windows", () => false), "tar");
  assert.equal(tarOn("darwin", "", all), "tar");
});

test("tar unpacks a file by its full path even with a git tar first in PATH", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mun-tar-"));
  fs.mkdirSync(path.join(dir, "in"));
  fs.mkdirSync(path.join(dir, "out"));
  fs.writeFileSync(path.join(dir, "in", "a.txt"), "hi");
  const file = path.join(dir, "a.tgz");
  const old = process.env.PATH;
  if (process.platform === "win32") process.env.PATH = `C:\\Program Files\\Git\\usr\\bin;${old}`;
  try {
    execFileSync(tar(), ["-czf", file, "-C", path.join(dir, "in"), "a.txt"]);
    execFileSync(tar(), ["-xf", file, "-C", path.join(dir, "out")]);
  } finally {
    process.env.PATH = old;
  }
  assert.equal(fs.readFileSync(path.join(dir, "out", "a.txt"), "utf8"), "hi");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("nothing in mun starts plain tar", () => {
  const src = path.join(import.meta.dirname, "..", "src");
  for (const f of fs.readdirSync(src, { recursive: true }).filter((x) => String(x).endsWith(".js"))) assert.doesNotMatch(fs.readFileSync(path.join(src, String(f)), "utf8"), /(spawn|exec\w*)\("tar"/, String(f));
});
