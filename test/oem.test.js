import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readOld, reader } from "../src/oem.js";

const win = process.platform === "win32";

test("names from an old page are read as what they are", () => {
  const same = (page, hex, text) => assert.equal(readOld(Buffer.from(hex, "hex"), page), text, page);
  same("437", "9a62756e67656e", "Übungen");
  same("850", "9a62756e67656e20e1", "Übungen ß");
  same("858", "d5", "ı");
  same("852", "888eb5", "łÄÁ");
  same("866", "8f e0 a8 a2 a5 e2".replaceAll(" ", ""), "Привет");
  same("1258", "f4", "ô");
  same("932", "8e52", "山");
  same("936", "c9bd", "山");
  same("99999", "41", "A");
});

test("UTF-8 stays as it is, line by line, also when a letter is cut in two", () => {
  const go = (...parts) => {
    const r = reader("437");
    return parts.map((p) => r.add(p)).join("") + r.end();
  };
  const both = Buffer.concat([Buffer.from("héllo 山\n"), Buffer.from("9a62756e67656e0d0a", "hex"), Buffer.from("fin 🎉")]);
  assert.equal(go(both), "héllo 山\nÜbungen\r\nfin 🎉");
  const text = Buffer.from("é山🎉é");
  for (let i = 1; i < text.length; i++) assert.equal(go(text.subarray(0, i), text.subarray(i)), "é山🎉é", i);
  assert.equal(go(Buffer.from("82", "hex")), "é");
  assert.equal(go(Buffer.from("ab9a", "hex"), Buffer.from("0a", "hex")), "½Ü\n");
});

test("a command's words keep their accents on Windows", { skip: !win && "windows only" }, async () => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), "mun-oem-"));
  process.env.MUN_HOME = path.join(top, "home");
  const { run } = await import("../src/tools.js");
  const at = path.join(top, "work");
  fs.mkdirSync(path.join(at, "Übungen"), { recursive: true });
  for (const command of ["dir /b", "cd Übungen & cd", 'powershell -NoProfile -Command "Get-ChildItem -Name"', "node -e \"console.log('Übungen')\""]) assert.match(await run(command, at, new AbortController().signal, "user"), /Übungen/, command);
});
