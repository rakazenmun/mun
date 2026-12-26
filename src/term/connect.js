import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { open } from "../open.js";
import { relay } from "./relay.js";
import { wait } from "./door.js";
import { flat } from "./text.js";

const win = process.platform === "win32";
const NONE = /not found|no such file|not recognized|cannot find|can't find|not found\.|unknown command/i;
const wrong = (text) => Object.assign(new Error(text), { usage: true });
const word = (s) => String(s).replace(/[^\w.-]/g, "").slice(0, 60) || "laptop";

const look = `for d in "$HOME/.local/bin" /usr/local/bin /opt/homebrew/bin; do PATH="$PATH:$d"; done; command -v mun >/dev/null 2>&1 || PATH="$("$SHELL" -lic "printf %s \\"\\$PATH\\"" 2>/dev/null </dev/null | tail -n 1)"; command -v mun >/dev/null 2>&1 || { echo mun-reach none; exit 127; }; exec mun`;
const ways = [(args) => `".mun/mun" ${args}`, (args) => `sh -c '${look} ${args}'`, (args) => `mun ${args}`];

const near = (name) => 4800 + (crypto.createHash("sha256").update(name).digest().readUInt16BE() % 1000);

async function pick(from, take) {
  for (let port = from; port < from + 40; port++) {
    const got = await take(port).catch((err) => {
      if (!["EADDRINUSE", "EACCES"].includes(err.code)) throw err;
    });
    if (got) return got;
  }
  throw new Error("Every port mun tried is taken. Close another mun connect first.");
}

const free = (port) => new Promise((done, fail) => {
  const s = net.createServer().once("error", fail).listen(port, "127.0.0.1", () => s.close(() => done(port)));
});

function spotFor() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mun-"));
  process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
  const sock = path.join(dir, "s");
  return !win && sock.length < 90 ? sock : "";
}

function dial({ host, extra, way, sock, port, name, again }) {
  const far = 20000 + crypto.randomInt(40000);
  if (sock) fs.rmSync(sock, { force: true });
  const args = ["-T", "-a", "-x", "-C", "-S", "none", "-o", "ExitOnForwardFailure=no", "-o", "ServerAliveInterval=10", "-o", "ServerAliveCountMax=3", "-o", "StreamLocalBindUnlink=yes", "-L", `${sock || `127.0.0.1:${port}`}:127.0.0.1:${far}`, ...extra, host, ways[way](`reach ${far} ${name}${again ? " again" : ""}`)];
  const child = spawn(process.env.MUN_SSH || "ssh", args, { stdio: ["pipe", "pipe", "pipe"] });
  const line = { child, err: "", first: null };
  child.stdin.on("error", () => {});
  const beat = setInterval(() => child.stdin.write("\n"), 15000);
  let left = "";
  const news = [];
  line.hear = (fn) => (line.on = fn, news.splice(0).forEach(fn));
  line.first = new Promise((done) => {
    child.stdout.setEncoding("utf8").on("data", (d) => {
      const all = (left + d).split("\n");
      left = all.pop().slice(-5000);
      for (const l of all) {
        const [, text] = /^mun-reach (none|\{.+\})\r?$/.exec(l) || [];
        if (!text) continue;
        let x = { none: true };
        if (text !== "none") try {
          x = JSON.parse(text);
        } catch {
          continue;
        }
        if (!line.said) done((line.said = x));
        else line.on ? line.on(x) : news.push(x);
      }
    });
    child.stderr.setEncoding("utf8").on("data", (d) => {
      line.err = (line.err + d).slice(-4000);
      if (/please try again/i.test(d)) console.error(flat(d.trim()));
    });
    line.end = new Promise((go) => child.on("error", (err) => (line.gone = err, go(255), done(null))).on("close", (code) => (clearInterval(beat), go(code), done(null))));
  });
  return line;
}

const last = (text) => text.split(/\r?\n/).map((l) => flat(l).trim()).filter((l) => l && !/please try again|^\*\*|post-quantum|store now|may need to be upgraded|Permanently added/.test(l)).slice(-3).join("\n");

function why(line, host) {
  if (line.gone?.code === "ENOENT") return "This computer has no ssh command. Install OpenSSH, then try again.";
  if (line.said?.error) return flat(line.said.error);
  const err = last(line.err);
  if (/no command called|unknown command/i.test(err)) return `The mun on ${host} is too old for this. Update it there, then try again.`;
  return err || `The connection to ${host} closed before mun answered.`;
}

async function begin(o) {
  for (let way = 0; way < ways.length; ) {
    const line = dial({ ...o, way });
    const said = await line.first;
    if (said && !said.none && !said.error) return { line, way };
    if (said?.error === "taken") continue;
    line.child.kill();
    const code = await line.end;
    if (said?.error || line.gone || (code === 255 && !said)) throw new Error(why(line, o.host));
    if (!said && !NONE.test(line.err)) throw new Error(why(line, o.host));
    if (said?.none || way === ways.length - 1) throw new Error(`mun isn't on ${o.host} yet. Install it there, open it once, then try again.`);
    way++;
  }
}

const answers = (port) => new Promise((done) => {
  http.get({ host: "127.0.0.1", port, path: "/icon.svg", agent: false, timeout: 15000 }, (res) => (res.resume(), done(res.statusCode === 200))).on("error", () => done(false)).on("timeout", function () {
    this.destroy();
  });
});

export async function connect([host, ...extra], version) {
  if (!host) throw wrong("Say which computer, like mun connect me@homepc.");
  if (host.startsWith("-") || /\s/.test(host)) throw wrong("Put the computer first and SSH's own options after --, like mun connect me@homepc -- -p 2222.");
  const name = word(os.hostname());
  const sock = spotFor();
  const inner = sock ? 0 : await pick(46000 + crypto.randomInt(2000), free);
  const o = { host, extra, name, sock, port: inner };
  let up = false;
  console.log(`Connecting to ${flat(host)}…`);
  const door = await pick(near([host, ...extra].join(" ")), (port) => relay({ port, to: () => up && (sock ? { path: sock } : { host: "127.0.0.1", port: inner }) }));
  const mine = door.port;
  let { line, way } = await begin(o);
  const first = line.said;
  const there = flat(first.host || host);
  up = true;
  if (!(await answers(mine))) {
    line.child.kill();
    throw new Error(/prohibited|refused|forward/i.test(line.err) ? `${there} doesn't let SSH pass mun's page on. In its sshd_config, AllowTcpForwarding has to be yes.` : `Signed in to ${there}, but mun's page didn't come through. ${last(line.err)}`.trim());
  }
  const code = /^[\da-z]{5}-[\da-z]{5}$/.exec(first.code)?.[0] || "";
  const url = `http://127.0.0.1:${mine}/#in=${code}`;
  console.log(`${first.app ? `The mun app is open on ${there}, so this is the same one.` : first.fresh ? `mun is running on ${there} now, and keeps running when you close this.` : `mun is running on ${there}.`}
${url}
The link works once, for 10 minutes. Ctrl+C ends the connection, not mun.`);
  if (first.running !== first.version) console.log(`mun was updated on ${there}, but the old one still runs. To switch: mun stop there, then connect again.`);
  if (!process.env.MUN_NO_OPEN) open(url);

  for (;;) {
    line.hear((x) => x.up !== undefined && console.log(x.up ? `mun is back on ${there}.` : `mun closed on ${there}. The page comes back when it runs again.`));
    await line.end;
    up = false;
    door.drop();
    console.log("Connection lost. Trying again.");
    for (let n = 1; ; n++) {
      await wait(Math.min(30, n * 2) * 1000);
      line = dial({ ...o, way, again: true });
      const said = await line.first;
      if (said && !said.error && !said.none) break;
      line.child.kill();
      await line.end;
      if (n === 5) console.log(`Still trying. SSH says: ${why(line, host)}`);
    }
    up = true;
    console.log("Connected again.");
  }
}
