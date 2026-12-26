import fs from "node:fs";
import net from "node:net";
import { pathToFileURL } from "node:url";

const [OUT, IN, SYNC] = [5, 6, 7];
const say = (m) => {
  let buf = Buffer.from(`${JSON.stringify(m)}\n`);
  while (buf.length) {
    try {
      buf = buf.subarray(fs.writeSync(OUT, buf));
    } catch (err) {
      if (err.code !== "EAGAIN") throw err;
    }
  }
};

say({ hello: true });

// functions
const mine = new Map();
let n = 0;
const give = (fn) => (mine.set(++n, fn), { $fn: n });
const pack = (x) => JSON.parse(JSON.stringify(x ?? null, (k, v) => (typeof v === "function" ? give(v) : v)));
const waits = new Map();
const aborts = new Map();

const far = (id) => (...args) => new Promise((done, fail) => {
  waits.set(++n, { done, fail });
  say({ ask: n, fn: id, args: pack(args) });
});

function open(x) {
  if (Array.isArray(x)) return x.map(open);
  if (!x || typeof x !== "object") return x;
  if (x.$far) return far(x.$far);
  if (x.$sync) return () => call("$sync", x.$sync);
  if (x.$signal) {
    const c = new AbortController();
    aborts.set(x.$signal, c);
    return c.signal;
  }
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, open(v)]));
}

const some = Buffer.alloc(65536);
const nap = new Int32Array(new SharedArrayBuffer(4));
let rest = Buffer.alloc(0);

function call(name, ...args) {
  say({ call: name, args: pack(args) });
  for (;;) {
    const end = rest.indexOf(10);
    if (end >= 0) {
      const got = JSON.parse(rest.toString("utf8", 0, end));
      rest = rest.subarray(end + 1);
      if (got.error !== undefined) throw new Error(got.error);
      return open(got.value) ?? undefined;
    }
    try {
      const size = fs.readSync(SYNC, some);
      if (!size) process.exit();
      rest = Buffer.concat([rest, some.subarray(0, size)]);
    } catch (err) {
      if (err.code !== "EAGAIN") throw err;
      Atomics.wait(nap, 0, 0, 2);
    }
  }
}

function build(names, facts) {
  const api = { ...facts };
  for (const name of names) {
    const [a, b] = name.split(".");
    const fn = (...args) => call(name, ...args);
    if (b) (api[a] ||= {})[b] = fn;
    else api[a] = fn;
  }
  const add = api.providers.add;
  api.providers.add = (def) => {
    if (typeof def?.make !== "function") return add(def);
    let shape = {};
    try {
      shape = def.make("", "");
    } catch {}
    const made = new Map();
    const at = (secret, url) => {
      const key = `${secret}\n${url}`;
      if (!made.has(key)) made.set(key, def.make(secret, url));
      return made.get(key);
    };
    const { make, ...more } = def;
    return add({
      ...more,
      shape: Object.fromEntries(Object.entries(shape || {}).map(([k, v]) => [k, typeof v === "function" ? { fn: true } : v])),
      use: async (secret, url, name, args) => {
        const x = at(secret, url);
        const past = args[0]?.history;
        if (past) args[0].history = past.reduce((all, h) => (h?.$add ? (x[h.$add](all, ...h.args), all) : (all.push(h), all)), []);
        return { value: await x[name](...args), ...(past && { history: args[0].history }) };
      },
    });
  };
  return api;
}

const kept = { FileSystemRead: "open files outside its own folder", FileSystemWrite: "change files outside its own folder", ChildProcess: "run programs", Net: "use the internet" };
const why = (err) => (kept[err?.permission] ? `It isn't allowed to ${kept[err.permission]}${err.resource ? `: ${err.resource}` : "."}` : String(err?.message ?? err));
const plain = (err) => ({ error: why(err), code: err?.code || err?.cause?.code || "", status: err?.status, why: err?.why, kind: err?.permission || err?.cause?.permission || "", cause: String(err?.cause?.message || "") });

async function run({ go, fn, args }) {
  try {
    say({ re: go, value: pack(await mine.get(fn)(...open(args))) });
  } catch (err) {
    say({ re: go, ...plain(err) });
  }
}

let stops = [];
async function start({ main, names, facts, online }) {
  if (!online) {
    const dial = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (...a) {
      const [o] = Array.isArray(a[0]) ? a[0] : a;
      if (!o?.path) say({ tried: "network" });
      return dial.apply(this, a);
    };
  }
  try {
    const mod = await import(pathToFileURL(main).href);
    const begin = mod.activate || mod.default;
    if (typeof begin === "function") {
      const out = await begin(build(names, facts));
      if (typeof out === "function") stops.push(out);
    }
    if (typeof mod.deactivate === "function") stops.push(mod.deactivate);
    say({ up: true });
  } catch (err) {
    say({ up: false, ...plain(err) });
  }
}

const on = {
  start,
  go: run,
  got: ({ got, value, error }) => {
    const w = waits.get(got);
    waits.delete(got);
    if (error !== undefined) w?.fail(new Error(error));
    else w?.done(open(value) ?? undefined);
  },
  abort: ({ abort }) => {
    aborts.get(abort)?.abort();
    aborts.delete(abort);
  },
  async stop() {
    for (const fn of stops.reverse()) await Promise.resolve().then(fn).catch((err) => say({ note: `Failed to stop: ${why(err)}` }));
    stops = [];
    say({ stopped: true });
    process.exit();
  },
};

process.on("exit", () => say({ bye: true }));
for (const e of ["uncaughtException", "unhandledRejection"]) process.on(e, (err) => say({ note: `Error: ${why(err)}`, ...plain(err) }));

let text = "";
const line = process.platform === "win32" ? fs.createReadStream(null, { fd: IN }) : new net.Socket({ fd: IN });
line.setEncoding("utf8").on("data", (d) => {
  const lines = (text + d).split("\n");
  text = lines.pop();
  for (const l of lines) {
    const m = JSON.parse(l);
    for (const k of Object.keys(on)) if (k in m) {
      on[k](k === "start" ? m.start : m);
      break;
    }
  }
}).on("end", () => process.exit());
