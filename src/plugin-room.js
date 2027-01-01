import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import * as wall from "./wall/wall.js";
import { own as copy } from "./wall/linux.js";
import { homes, real } from "./wall/places.js";
import { home, within } from "./store.js";
import { lines } from "./lines.js";
import { isKey } from "./shown.js";

const host = fs.readFileSync(new URL("./plugin-host.mjs", import.meta.url));
const app = process.versions.electron ? path.dirname(process.platform === "darwin" ? path.dirname(process.execPath) : process.execPath) : process.execPath;
export const LONG = Number(process.env.MUN_PLUGIN_MS) || 60000;
const shell = /^\[[\d/:.]+:ERROR:electron\/shell\/.*\n?/gm;
const MOST = 64e6;
const denied = { FileSystemRead: "files", FileSystemWrite: "files", ChildProcess: "commands", WorkerThreads: "", Net: "network" };

let found;
const libs = () => (found ||= process.platform !== "linux" ? [] : [/^(.+)\/Cellar\//.exec(process.execPath)?.[1], ...process.report.getReport().sharedObjects.filter((f) => f.startsWith("/")).map((f) => path.dirname(real(f)))].filter((d) => d && homes().some((h) => within(h, d) && h !== d)));

const flag = process.allowedNodeEnvironmentFlags.has("--permission") ? "--permission" : "--experimental-permission";
const kept = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !isKey(k) && !/^(MUN_|NODE_OPTIONS$|ELECTRON_)/.test(k)));

export const loose = (bare) => (wall.rooms() && !bare ? [] : ["network"]);

export function launch({ dir, main, own, has, api, tried, note, gone, bare }) {
  [dir, own] = [dir, own].map(real);
  const walls = wall.rooms() && !bare;
  const file = copy("plugin-host.mjs", host);
  const files = has("files");
  const online = has("network");
  const spots = files ? ["*"] : [dir, own, file];
  const args = [flag, "--no-warnings", ...(walls ? ["--allow-addons"] : []), "--allow-worker", ...spots.flatMap((x) => [`--allow-fs-read=${x}`]), ...(files ? ["--allow-fs-write=*"] : [`--allow-fs-write=${own}`])];
  const env = { ...kept(), ...(process.versions.electron && { ELECTRON_RUN_AS_NODE: "1" }) };
  const temp = files ? [] : walls && process.platform === "linux" ? ["/tmp"] : [];
  for (const t of temp) args.push(`--allow-fs-read=${t}`, `--allow-fs-write=${t}`);
  const w = walls ? wall.guest(own, { argv: [process.execPath, ...args, file], read: [dir, file, app, ...libs()], files, net: online }) : { file: process.execPath, args: [...args, file] };
  const fds = (w.open || []).map((f) => fs.openSync(f, "r"));
  const child = spawn(w.file, w.args, { cwd: own, env: { ...env, PATH: env.PATH || "/usr/bin:/bin", ...w.env }, windowsHide: true, stdio: ["ignore", "pipe", "pipe", w.keeps ? "pipe" : "ignore", fds[0] ?? "ignore", "pipe", "pipe", "pipe"] });
  for (const fd of fds) fs.closeSync(fd);
  for (const s of child.stdio) s?.on("error", () => {});
  for (const s of [child.stdout, child.stderr]) s.setEncoding("utf8").on("data", (d) => (d = d.replace(shell, "").trim()) && note(d));

  const waits = new Map();
  const hold = (on) => [child, ...child.stdio].forEach((x) => x?.[on ? "ref" : "unref"]?.());
  const mine = new Map();
  let n = 0;
  let over = false;
  const send = (m) => !over && child.stdio[6].write(`${JSON.stringify(m)}\n`);

  function pack(x) {
    if (typeof x === "function") return mine.set(++n, x), { $far: n };
    if (x instanceof AbortSignal) {
      const id = ++n;
      if (x.aborted) setImmediate(() => send({ abort: id }));
      else x.addEventListener("abort", () => send({ abort: id }), { once: true });
      return { $signal: id };
    }
    if (Array.isArray(x)) return x.map(pack);
    if (!x || typeof x !== "object") return x;
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, pack(v)]));
  }

  const ask = (fn, args, signal) => new Promise((done, fail) => {
    if (over) return fail(new Error("The plugin stopped."));
    const id = ++n;
    const had = n;
    const packed = args.map(pack);
    const end = (go) => (x) => {
      waits.delete(id);
      if (!waits.size) hold(false);
      for (let i = had + 1; i <= last; i++) mine.delete(i);
      go(x);
    };
    const last = n;
    hold(true);
    waits.set(id, { done: end(done), fail: end(fail) });
    signal?.addEventListener("abort", () => waits.get(id)?.fail(new Error("Stopped.")), { once: true });
    send({ go: id, fn, args: packed });
  });

  const open = (x) => {
    if (Array.isArray(x)) return x.map(open);
    if (!x || typeof x !== "object") return x;
    if (Number.isInteger(x.$fn)) return (...args) => ask(x.$fn, args, args.map((a) => (a instanceof AbortSignal ? a : a?.signal)).find((s) => s instanceof AbortSignal));
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, open(v)]));
  };

  const blame = (m) => {
    const what = denied[m.kind] || (m.code === "ERR_DLOPEN_DISABLED" && "commands") || (["EACCES", "EPERM", "EROFS"].includes(m.code) && !files && "files");
    if (what && !has(what)) tried(what);
  };

  const names = Object.entries(api).flatMap(([k, v]) => (typeof v === "function" ? [k] : v && typeof v === "object" ? Object.keys(v).map((b) => `${k}.${b}`) : []));
  function answer({ call, args }) {
    try {
      if (call === "$sync") {
        const fn = mine.get(args[0]);
        mine.delete(args[0]);
        fn?.();
        return { value: null };
      }
      if (!names.includes(call)) throw new Error(`There's no ${call}.`);
      const [a, b] = call.split(".");
      const out = b ? api[a][b](...open(args)) : api[a](...open(args));
      if (typeof out === "function") return mine.set(++n, out), { value: { $sync: n } };
      return { value: out ?? null };
    } catch (err) {
      return { error: err.message };
    }
  }

  let up;
  let fall;
  const ready = new Promise((done, fail) => ([up, fall] = [done, fail]));
  let stopped;
  let began = false;
  const on = {
    hello: () => (began = true),
    call: (m) => {
      child.stdio[7].write(`${JSON.stringify(answer(m))}\n`);
      if (child.stdio[7].writableLength > MOST) child.kill("SIGKILL");
    },
    re: (m) => {
      const w = waits.get(m.re);
      if (m.error === undefined) return w?.done(open(m.value));
      blame(m);
      w?.fail(Object.assign(new Error(m.cause ? `${m.error}: ${m.cause}` : m.error), { code: m.code, status: m.status, why: m.why }));
    },
    ask: async (m) => {
      const fn = mine.get(m.fn);
      const out = await Promise.resolve().then(() => fn?.(...m.args)).then((value) => ({ value: value ?? null }), (err) => ({ error: err.message }));
      send({ got: m.ask, ...out });
    },
    up: (m) => {
      if (m.up) return up();
      blame(m);
      fall(new Error(m.error));
    },
    tried: () => tried("network"),
    note: (m) => {
      blame(m);
      note(String(m.note));
    },
    stopped: () => stopped?.(),
    bye: () => setTimeout(end, 200),
  };

  child.stdio[5].setEncoding("utf8").on("data", lines((l) => {
    try {
      const m = JSON.parse(l);
      const k = Object.keys(on).find((x) => m && Object.hasOwn(m, x));
      if (k) on[k](m);
    } catch {
      child.kill("SIGKILL");
    }
  }, MOST, () => child.kill("SIGKILL")));

  const end = () => {
    if (over) return;
    over = true;
    child.kill("SIGKILL");
    fall(new Error("It stopped before it was ready."));
    for (const w of [...waits.values()]) w.fail(new Error("The plugin stopped."));
    stopped?.();
    if (began || !walls) gone();
  };
  // on a slow computer it's gone before its goodbye is read
  const dead = new Promise((done) => child.once("exit", done).once("error", done));
  child.on("error", end);
  child.on("exit", end);
  child.stdio[3]?.on("data", end);

  const facts = Object.fromEntries(Object.entries(api).filter(([, v]) => typeof v === "string"));
  send({ start: { main: path.join(dir, main), names, facts, online } });
  const late = setTimeout(() => fall(new Error("It took too long to start.")), LONG).unref();
  return {
    failed: () => walls && !began,
    ready: ready.finally(() => (clearTimeout(late), waits.size || hold(false))),
    async stop() {
      if (over) return;
      hold(true);
      const bye = new Promise((done) => (stopped = done));
      send({ stop: true });
      await Promise.race([bye, new Promise((r) => setTimeout(r, 3000).unref())]);
      gone = () => {};
      end();
      await dead;
    },
  };
}

export async function holds(has) {
  const own = path.join(home, "wall", "try");
  await fs.promises.rm(own, { recursive: true, force: true });
  fs.mkdirSync(own, { recursive: true });
  const it = launch({ dir: own, main: "none.mjs", own, has, api: {}, tried() {}, note() {}, gone() {} });
  await it.ready.catch(() => {});
  await it.stop();
  return !it.failed();
}

export function maker({ shape = {}, use }) {
  return (secret, url) => {
    const out = {};
    for (const [k, v] of Object.entries(shape)) if (!v?.fn) out[k] = v;
    const go = (name) => async (...args) => (await use(secret, url, name, args)).value;
    for (const k of new Set(["models", ...Object.keys(shape).filter((k) => shape[k]?.fn)])) out[k] = go(k);
    out.addUser = (history, ...args) => history.push({ $add: "addUser", args });
    out.addResults = (history, ...args) => history.push({ $add: "addResults", args });
    out.step = async (args) => {
      const { value, history } = await use(secret, url, "step", [args]);
      args.history.splice(0, args.history.length, ...history);
      return value;
    };
    return out;
  };
}
