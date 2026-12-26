import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { atExit } from "../store.js";
import { open } from "./ports.js";
import { doors, listen } from "./sites.js";

const file = fileURLToPath(new URL("./helper.js", import.meta.url));
const IDLE = 5 * 60000;
let room = null;
let going = null;
let dir = "";

const read = (f) => fs.readFileSync(f, "utf8");
const busy = () => open(read("/proc/net/tcp"), fs.existsSync("/proc/net/tcp6") ? read("/proc/net/tcp6") : "");

const join = (a, b) => {
  for (const [x, y] of [[a, b], [b, a]]) {
    x.unref();
    x.on("error", () => {});
    x.on("close", () => y.destroy());
  }
  a.pipe(b).pipe(a);
};

const reachable = (h) => (h === "0.0.0.0" ? "127.0.0.1" : h === "::" ? "::1" : h);

const place = () => {
  const at = process.env.XDG_RUNTIME_DIR;
  try {
    fs.accessSync(at, fs.constants.W_OK);
    return at;
  } catch {
    return os.tmpdir();
  }
};

function clear() {
  for (const name of fs.readdirSync(place()).filter((x) => x.startsWith("mun-net-"))) {
    const at = path.join(place(), name);
    const s = fs.lstatSync(at, { throwIfNoEntry: false });
    if (at === dir || !s?.isDirectory() || s.uid !== process.getuid() || Date.now() - s.mtimeMs < 60000) continue;
    const c = net.connect(path.join(at, "p"), () => c.destroy()).unref();
    c.on("error", (err) => /^(ECONNREFUSED|ENOENT)$/.test(err.code) && fs.rmSync(at, { recursive: true, force: true }));
  }
}

async function begin(bin, enter) {
  if (!dir) clear();
  dir ||= fs.mkdtempSync(path.join(place(), "mun-net-"));
  const [proxy, outs, ins] = ["p", "o", "i"].map((n) => path.join(dir, n));
  await listen(proxy);
  const r = { opened: new Map(), host: "", n: 0, wants: new Map(), at: Date.now() };
  r.outs = net.createServer({ allowHalfOpen: true }, (c) => {
    c.on("error", () => {});
    c.once("data", (d) => {
      const [at] = d.toString("latin1").split("\n", 1);
      const [host, port] = at.split(" ");
      c.pause();
      if (!r.host.split(",").includes(at)) return c.destroy();
      const far = net.connect({ host: reachable(host), port: Number(port), allowHalfOpen: true });
      const rest = d.subarray(at.length + 1);
      if (rest.length) far.write(rest);
      join(c, far);
    });
  });
  fs.rmSync(outs, { force: true });
  fs.rmSync(ins, { force: true });
  await new Promise((done) => r.outs.listen(outs, done));
  r.outs.unref();
  r.child = spawn(bin, ["--unshare-user", "--unshare-net", "--die-with-parent", "--dev-bind", "/", "/", "--", process.execPath, file, proxy, outs, ins], { stdio: ["pipe", "pipe", "pipe"], env: { PATH: process.env.PATH, HOME: process.env.HOME, ...(process.versions.electron && { ELECTRON_RUN_AS_NODE: "1" }) } });
  for (const s of r.child.stdio) s.on("error", () => {});
  let said = "";
  r.child.stderr.setEncoding("utf8").on("data", (d) => (said = (said + d).slice(-2000)));

  const mirror = (list) => {
    const want = new Set(list);
    for (const [at, s] of r.opened) if (!want.has(at)) {
      r.opened.delete(at);
      s.close();
      for (const c of s.all) c.destroy();
    }
    for (const at of want) {
      if (r.opened.has(at)) continue;
      const [host, port] = at.split(" ");
      const s = net.createServer({ allowHalfOpen: true }, (c) => {
        s.all.add(c);
        c.on("close", () => s.all.delete(c));
        const near = net.connect({ path: ins, allowHalfOpen: true });
        near.write(`${at}\n`);
        join(c, near);
      });
      s.all = new Set();
      s.on("error", () => {});
      s.listen({ port: Number(port), host, ipv6Only: host === "::" && want.has(`0.0.0.0 ${port}`) });
      s.unref();
      r.opened.set(at, s);
    }
  };

  let rest = "";
  await new Promise((done, fail) => {
    r.child.on("error", fail);
    r.child.on("exit", () => {
      if (room === r) room = null;
      r.outs.close();
      mirror([]);
      for (const f of r.wants.values()) f();
      fail(new Error(said.trim().split("\n").at(-1) || "The helper stopped."));
    });
    r.child.stdout.setEncoding("utf8").on("data", (d) => {
      const lines = (rest + d).split("\n");
      rest = lines.pop();
      for (const l of lines) {
        const m = JSON.parse(l);
        if (m.pid) done(Object.assign(r, { pid: m.pid, port: m.port }));
        if (m.open) mirror(m.open);
        if (m.done) r.wants.get(m.done)?.(), r.wants.delete(m.done), r.wants.size || r.hold(false);
      }
    });
  });
  r.hold = (on) => [r.child, ...r.child.stdio].forEach((x) => x[on ? "ref" : "unref"]?.());
  r.hold(false);
  r.enter = [enter, "--preserve-credentials", "-U", "-n", "-t", String(r.pid)];
  r.timer = setInterval(() => tick(r), 1000).unref();
  return r;
}

function sync(r) {
  const own = new Set([...r.opened].filter(([, s]) => s.listening).map(([at]) => at));
  const shut = doors();
  const list = busy().filter((x) => !own.has(x) && !shut.includes(Number(x.split(" ")[1]))).sort();
  if (list.join() === r.host) return null;
  r.host = list.join();
  const n = ++r.n;
  return new Promise((done) => {
    r.wants.set(n, done);
    r.hold(true);
    r.child.stdin.write(`${JSON.stringify({ n, host: list })}\n`);
  });
}

const inside = (r) => {
  const ns = (pid) => {
    try {
      return fs.readlinkSync(`/proc/${pid}/ns/net`);
    } catch {
      return "";
    }
  };
  const mine = ns(r.pid);
  return fs.readdirSync("/proc").filter((p) => /^\d+$/.test(p) && Number(p) !== r.pid && Number(p) !== r.child.pid && ns(p) === mine).length;
};

function tick(r) {
  if (room !== r) return clearInterval(r.timer);
  sync(r);
  if (Date.now() - r.at < IDLE) return;
  if (inside(r)) r.at = Date.now();
  else r.child.kill("SIGKILL");
}

export async function ready(bin, enter) {
  if (!room) {
    going ||= begin(bin, enter).then((r) => (room = r)).finally(() => (going = null));
    await going;
  }
  room.at = Date.now();
  await sync(room);
  return room;
}

export const now = () => room;
export function stop() {
  room?.child.kill("SIGKILL");
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  dir = "";
}
atExit(stop);
