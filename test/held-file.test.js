import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-held-"));
const { write } = await import("../src/store.js");

test("a save waits for another program that has the file open on Windows", { skip: process.platform !== "win32" }, async () => {
  const file = path.join(process.env.MUN_HOME, "list.json");
  const open = (ms) => `$f = [IO.File]::Open('${file}', 'Open', 'Read', 'Read'); 'open'; [Threading.Thread]::Sleep(${ms}); $f.Close()`;
  for (const [ms, ok] of [[250, true], [5000, false]]) {
    fs.writeFileSync(file, "old");
    const other = spawn("powershell.exe", ["-NoProfile", "-Command", open(ms)], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
    const over = once(other, "exit");
    await once(other.stdout, "data");
    if (ok) write(file, "new");
    else assert.throws(() => write(file, "new"), /EPERM|EBUSY|EACCES/);
    assert.equal(fs.readFileSync(file, "utf8"), ok ? "new" : "old");
    assert.ok(!fs.existsSync(`${file}.tmp`));
    await over;
  }
});
