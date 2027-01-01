import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]$/, "");

function launcher({ root, system, env }) {
  const p = system === "win32" ? path.win32 : path.posix;
  if (p.basename(root) !== "app.asar") return "";
  const dir = p.dirname(root);
  if (system === "linux") return env.APPIMAGE || p.join(p.dirname(dir), "mun");
  return p.join(dir, "bin", system === "win32" ? "mun.cmd" : "mun");
}

const dirs = {
  darwin: () => ["/opt/homebrew/bin", "/usr/local/bin"],
  linux: () => [path.join(os.homedir(), ".local", "bin"), "/usr/local/bin"],
  win32: (env) => [path.join(env.LOCALAPPDATA || "", "Microsoft", "WindowsApps")],
};

const same = (a, b) => a.replace(/[\\/]$/, "").toLowerCase() === b.replace(/[\\/]$/, "").toLowerCase();
// cmd reads this file in its own old letters, so a path through C:\Users\Zoë led nowhere
function short(file, { USERPROFILE: user }) {
  const near = user && file.toLowerCase().startsWith(`${user.toLowerCase()}\\`);
  return (near ? "%USERPROFILE%" : "") + file.slice(near ? user.length : 0).replaceAll("%", "%%");
}
const long = (file, { USERPROFILE: user }) => file.replace(/^%USERPROFILE%/i, () => user || "").replaceAll("%%", "%");

const text = (to, { system, env }) => (system === "win32" ? `@"${short(to, env)}" %*\r\n` : `#!/bin/sh\nexec '${to.replaceAll("'", "'\\''")}' "$@"\n`);

function owns(file, to) {
  try {
    const real = fs.realpathSync(file);
    return real === fs.realpathSync(to) || (fs.statSync(real).size < 5000 && [to.replaceAll("'", "'\\''"), short(to, process.env)].some((t) => fs.readFileSync(real, "utf8").includes(t)));
  } catch {
    return false;
  }
}

const setup = (o = {}) => ({ root: here, system: process.platform, env: process.env, ...o });

const listed = (at) => String(at.env.PATH || at.env.Path || "").split(path.delimiter).filter(Boolean);

function source(at) {
  const files = listed(at).map((d) => path.join(d, at.system === "win32" ? "mun.cmd" : "mun"));
  return { on: files.some((f) => owns(f, path.join(at.root, "bin", "mun.js"))), own: false, code: true };
}

export function view(o) {
  const at = setup(o);
  const to = launcher(at);
  if (!dirs[at.system]) return null;
  if (!to) return source(at);
  const name = at.system === "win32" ? "mun.cmd" : "mun";
  const all = [...listed(at), ...dirs[at.system](at.env)];
  const file = all.map((d) => path.join(d, name)).find((f) => owns(f, to));
  const dir = file && path.dirname(file);
  return { on: !!file, own: !!file && dirs[at.system](at.env).some((d) => same(d, dir)) && !fs.lstatSync(file).isSymbolicLink(), ...(file && at.system === "linux" && !listed(at).some((l) => same(l, dir)) && { hidden: dir }) };
}

function open(dir) {
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

const ours = (file) => /app\.asar|mun\.app|resources\\bin\\mun\.cmd|\.AppImage/i.test(fs.readFileSync(file, "latin1").slice(0, 5000));

function clear(file, to) {
  if (fs.existsSync(file) && !owns(file, to) && !ours(file)) throw new Error(`There's already another program called mun at ${file}.`);
}

function put(file, words) {
  fs.rmSync(file, { force: true });
  fs.writeFileSync(file, words, { mode: 0o755 });
}

// only root can write in a new mac's /usr/local/bin, so macOS asks for the password itself
const quote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
const script = (s) => `"${s.replace(/[\\"]/g, "\\$&")}"`;

function asRoot(command, why) {
  return new Promise((done, fail) => {
    let said = "";
    const child = spawn("/usr/bin/osascript", ["-"], { stdio: ["pipe", "ignore", "pipe"] }).on("error", fail);
    child.stderr.setEncoding("utf8").on("data", (d) => (said += d));
    child.stdin.on("error", () => {});
    child.stdin.end(`do shell script ${script(command)} with prompt ${script(why)} with administrator privileges\n`);
    child.on("close", (code) => (code ? fail(new Error(/-128/.test(said) ? "You cancelled, so nothing changed." : `macOS didn't let mun do that. ${said.trim().split("\n").at(-1)}`)) : done()));
  });
}

const HIGH = "/usr/local/bin/mun";
const byHand = (to) => `mun can't write to /usr/local/bin. Paste this in a terminal instead: sudo mkdir -p /usr/local/bin && sudo ln -sf '${to}' /usr/local/bin/mun`;

export async function add(o) {
  const at = setup(o);
  const to = launcher(at);
  if (!to) throw new Error("This copy of mun has no terminal command to add. Run npm link in its folder.");
  if (/\/AppTranslocation\/|^\/Volumes\//.test(to)) throw new Error("Move mun to your Applications folder first, then open it from there.");
  const name = at.system === "win32" ? "mun.cmd" : "mun";
  const good = dirs[at.system](at.env).filter((d) => listed(at).some((l) => same(l, d)));
  let dir = good.find(open);
  if (!dir && at.system === "darwin" && (at.window ?? !!process.versions.electron)) {
    clear(HIGH, to);
    await (at.admin || asRoot)(`mkdir -p /usr/local/bin && rm -f ${HIGH} && printf %s ${quote(text(to, at))} > ${HIGH} && chmod 755 ${HIGH}`, "mun wants to add its terminal command.");
    return view(o);
  }
  if (!dir && at.system === "linux") {
    const [mine] = dirs.linux();
    try {
      fs.mkdirSync(mine, { recursive: true });
    } catch {}
    if (open(mine)) dir = mine;
  }
  if (!dir) throw new Error(at.system === "win32" ? `mun can't write to your apps folder. Add ${path.dirname(to)} to your PATH instead.` : byHand(to));
  const file = path.join(dir, name);
  clear(file, to);
  put(file, text(to, at));
  return view(o);
}

// an updated AppImage has another name, and the command still pointed at the old one
export function fresh(o) {
  const at = setup(o);
  const to = launcher(at);
  if (!to || !dirs[at.system]) return;
  for (const d of dirs[at.system](at.env)) {
    const file = path.join(d, at.system === "win32" ? "mun.cmd" : "mun");
    try {
      if (!fs.lstatSync(file).isFile() || !ours(file)) continue;
      const now = fs.readFileSync(file, "utf8");
      const old = (at.system === "win32" ? /^@"(.+)" %\*/ : /^exec '(.+)' "\$@"$/m).exec(now)?.[1];
      const real = old && (at.system === "win32" ? long(old, at.env) : old.replaceAll("'\\''", "'"));
      if (real && now !== text(to, at) && (real === to || !fs.existsSync(real))) put(file, text(to, at));
    } catch {}
  }
}

export async function remove(o) {
  const at = setup(o);
  const to = launcher(at);
  for (const d of dirs[at.system](at.env)) {
    const file = path.join(d, at.system === "win32" ? "mun.cmd" : "mun");
    if (!owns(file, to) || fs.lstatSync(file).isSymbolicLink()) continue;
    if (at.system === "darwin" && !open(d)) await (at.admin || asRoot)(`rm -f ${quote(file)}`, "mun wants to remove its terminal command.");
    else fs.rmSync(file);
  }
  return view(o);
}

// own launcher
export const own = (o) => path.join(process.env.MUN_HOME || path.join(os.homedir(), ".mun"), setup(o).system === "win32" ? "mun.cmd" : "mun");

export function keep(o) {
  const at = setup(o);
  const to = launcher(at);
  const app = process.versions.electron ? "ELECTRON_RUN_AS_NODE=1" : "";
  const bin = path.join(at.root, "bin", "mun.js");
  const code = at.system === "win32" ? `@echo off\r\n${app && `set ${app}\r\n`}"${short(process.execPath, at.env)}" "${short(bin, at.env)}" %*\r\n` : `#!/bin/sh\n${app && `${app} `}exec ${quote(process.execPath)} ${quote(bin)} "$@"\n`;
  const file = own(at);
  const want = to ? text(to, at) : code;
  try {
    if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === want && (at.system === "win32" || fs.statSync(file).mode & 0o100)) return;
    const part = `${file}.${process.pid}`;
    fs.writeFileSync(part, want, { mode: 0o755 });
    fs.chmodSync(part, 0o755);
    fs.renameSync(part, file);
  } catch {}
}
