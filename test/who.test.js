import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { userOf } from "../src/who.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const table = `  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 0100007F:128B 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 1084 1 0 100 0 0 10 0
   1: 0100007F:DD68 0100007F:128B 01 00000000:00000000 00:00000000 00000000  1001        0 1157 1 0 20 4 30 11 -1
   2: 0100007F:128B 0100007F:DD68 01 00000000:00000000 00:00000000 00000000  1000        0 1158 1 0 20 4 30 11 -1
   3: 0100007F:DD6A 0100007F:128B 06 00000000:00000000 03:00001561 00000000     0        0 0 3 0
  4: 0000000000000000FFFF00000100007F:DD6C 0000000000000000FFFF00000100007F:128B 01 00000000:00000000 00:00000000 00000000  1002        0 1160 1 0`;

test("mun finds the user on the other end of a connection", () => {
  const from = (port, ip = "127.0.0.1") => userOf(table, ip, port, 0x128b);
  assert.equal(from(0xdd68), 1001);
  assert.equal(from(0xdd6c), 1002);
  assert.equal(from(0xdd6a), -1);
  assert.equal(from(0xdd68, "127.0.0.2"), undefined);
  assert.equal(from(1), undefined);
});

const isRoot = process.getuid?.() === 0;
const sudo = process.platform === "linux" && !isRoot && (() => {
  try {
    return execFileSync("sudo", ["-n", "-u", "nobody", "id", "-u"]).length > 0;
  } catch {
    return false;
  }
})();

test("another user of the computer gets nothing, even with the link", { skip: process.platform !== "linux" || (!isRoot && !sudo) }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-who-"));
  if (isRoot) fs.chownSync(home, 4321, 4321);
  const as = isRoot ? { uid: 4321, gid: 4321 } : {};
  const child = spawn(process.execPath, [path.join(root, "bin", "mun.js")], { ...as, env: { ...process.env, PATH: "/usr/bin:/bin", HOME: home, MUN_HOME: path.join(home, ".mun"), PORT: "0", MUN_NO_OPEN: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9" } });
  try {
    const link = await new Promise((done, fail) => {
      let out = "";
      const add = (d) => {
        out += d;
        const m = /http:\/\/localhost:\d+\/\?k=\w+/.exec(out);
        if (m) done(m[0]);
      };
      child.stdout.on("data", add);
      child.stderr.on("data", add);
      child.on("exit", () => fail(new Error(out)));
    });
    const key = link.split("k=")[1];
    const get = (url, who, ...more) => new Promise((done) => {
      const args = ["-s", "--noproxy", "*", "-o", "/dev/null", "-w", "%{http_code}", ...more, url];
      const [cmd, list, opts] = isRoot ? ["curl", args, who === "me" ? as : who === "root" ? {} : { uid: 4322, gid: 4322 }] : who === "other" ? ["sudo", ["-n", "-u", "nobody", "curl", ...args], {}] : who === "root" ? ["sudo", ["-n", "curl", ...args], {}] : ["curl", args, {}];
      execFile(cmd, list, opts, (err, out) => done(out));
    });
    const api = `${new URL(link).origin}/api/state`;
    const head = ["-H", `x-mun-token: ${key}`];
    assert.equal(await get(link, "me"), "200");
    assert.equal(await get(link, "root"), "200");
    assert.equal(await get(link, "other"), "403");
    assert.equal(await get(api, "me", ...head), "200");
    assert.equal(await get(api, "other", ...head), "403");
    for (let n = 0; n < 1500; n++) {
      const s = net.connect(new URL(link).port, "127.0.0.1", () => s.resetAndDestroy()).on("error", () => {});
      if (n % 50 === 0) await new Promise((done) => setTimeout(done, 5));
    }
    await new Promise((done) => setTimeout(done, 300));
    assert.equal(await get(link, "me"), "200");
    assert.equal(await get(`${new URL(link).origin}/hook/none`, "other", "-X", "POST"), "404");
  } finally {
    const gone = child.exitCode ?? new Promise((done) => child.on("exit", done));
    child.kill();
    await gone;
    await fs.promises.rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  }
});
