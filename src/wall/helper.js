import fs from "node:fs";
import net from "node:net";
import { open } from "./ports.js";

const [, , proxy, outs, ins] = process.argv;
const own = new Set();
const held = new Map();
const say = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);

const join = (a, b) => {
  for (const [x, y] of [[a, b], [b, a]]) {
    x.on("error", () => {});
    x.on("close", () => y.destroy());
  }
  a.pipe(b).pipe(a);
};

const listen = (port, host, fn) => new Promise((done) => {
  const s = net.createServer({ allowHalfOpen: true }, fn);
  s.once("error", () => done(null));
  s.listen(port, host, () => done(s));
});

async function mirror(list) {
  const want = new Set(list);
  for (const [at, s] of held) if (!want.has(at)) {
    held.delete(at);
    own.delete(at);
    s.close();
  }
  for (const at of want) {
    if (held.has(at)) continue;
    const [host, port] = at.split(" ");
    own.add(at);
    const s = await listen(Number(port), host, (c) => {
      const far = net.connect({ path: outs, allowHalfOpen: true });
      far.write(`${at}\n`);
      join(c, far);
    });
    if (s) held.set(at, s);
    else own.delete(at);
  }
}

const read = (f) => {
  try {
    return fs.readFileSync(f, "utf8");
  } catch {
    return "";
  }
};

let last = "";
function look() {
  const list = open(read("/proc/net/tcp"), read("/proc/net/tcp6")).filter((x) => !own.has(x));
  const now = list.sort().join();
  if (now !== last) say({ open: list });
  last = now;
}

const front = await listen(0, "127.0.0.1", (c) => join(c, net.connect({ path: proxy, allowHalfOpen: true })));
own.add(`127.0.0.1 ${front.address().port}`);

net.createServer({ allowHalfOpen: true }, (c) => {
  c.once("data", (d) => {
    const [at] = d.toString("latin1").split("\n", 1);
    const [host, port] = at.split(" ");
    c.pause();
    const near = net.connect({ host: host === "0.0.0.0" ? "127.0.0.1" : host === "::" ? "::1" : host, port: Number(port), allowHalfOpen: true });
    const rest = d.subarray(at.length + 1);
    if (rest.length) near.write(rest);
    join(c, near);
  });
  c.on("error", () => {});
}).listen(ins);

let rest = "";
let job = Promise.resolve();
process.stdin.setEncoding("utf8").on("data", (d) => {
  const lines = (rest + d).split("\n");
  rest = lines.pop();
  for (const l of lines) {
    const m = JSON.parse(l);
    job = job.then(() => mirror(m.host)).then(() => (look(), say({ done: m.n })));
  }
});
process.stdin.on("end", () => process.exit());
setInterval(look, 200);
say({ pid: process.pid, port: front.address().port });
