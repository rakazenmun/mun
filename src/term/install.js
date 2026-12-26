import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
const text = (to, system) => (system === "win32" ? `@"${to}" %*\r\n` : `#!/bin/sh\nexec '${to.replaceAll("'", "'\\''")}' "$@"\n`);

function owns(file, to) {
  try {
    const real = fs.realpathSync(file);
    return real === fs.realpathSync(to) || (fs.statSync(real).size < 5000 && fs.readFileSync(real, "utf8").includes(to.replaceAll("'", "'\\''")));
  } catch {
    return false;
  }
}

const setup = (o = {}) => ({ root: here, system: process.platform, env: process.env, ...o });

export function view(o) {
  const at = setup(o);
  const to = launcher(at);
  if (!to || !dirs[at.system]) return null;
  const name = at.system === "win32" ? "mun.cmd" : "mun";
  const all = [...String(at.env.PATH || at.env.Path || "").split(path.delimiter), ...dirs[at.system](at.env)].filter(Boolean);
  const file = all.map((d) => path.join(d, name)).find((f) => owns(f, to));
  return { on: !!file, own: !!file && dirs[at.system](at.env).some((d) => same(d, path.dirname(file))) && !fs.lstatSync(file).isSymbolicLink() };
}

function open(dir) {
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function add(o) {
  const at = setup(o);
  const to = launcher(at);
  if (!to) throw new Error("This copy of mun has no terminal command to add. Run npm link in its folder.");
  if (/\/AppTranslocation\/|^\/Volumes\//.test(to)) throw new Error("Move mun to your Applications folder first, then open it from there.");
  const name = at.system === "win32" ? "mun.cmd" : "mun";
  const listed = String(at.env.PATH || at.env.Path || "").split(path.delimiter);
  const good = dirs[at.system](at.env).filter((d) => listed.some((l) => same(l, d)));
  const dir = good.find(open);
  if (!dir) throw new Error(at.system === "win32" ? `mun can't write to your apps folder. Add ${path.dirname(to)} to your PATH instead.` : `mun can't write to /usr/local/bin. Paste this in a terminal instead: sudo mkdir -p /usr/local/bin && sudo ln -sf '${to}' /usr/local/bin/mun`);
  const file = path.join(dir, name);
  if (fs.existsSync(file) && !owns(file, to) && !/app\.asar|mun\.app|resources\\bin\\mun\.cmd|\.AppImage/i.test(fs.readFileSync(file, "latin1").slice(0, 5000))) throw new Error(`There's already another program called mun at ${file}.`);
  fs.rmSync(file, { force: true });
  fs.writeFileSync(file, text(to, at.system), { mode: 0o755 });
  return view(o);
}

export function remove(o) {
  const at = setup(o);
  const to = launcher(at);
  for (const d of dirs[at.system](at.env)) {
    const file = path.join(d, at.system === "win32" ? "mun.cmd" : "mun");
    if (owns(file, to) && !fs.lstatSync(file).isSymbolicLink()) fs.rmSync(file);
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
  const quote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
  const code = at.system === "win32" ? `@echo off\r\n${app && `set ${app}\r\n`}"${process.execPath}" "${bin}" %*\r\n` : `#!/bin/sh\n${app && `${app} `}exec ${quote(process.execPath)} ${quote(bin)} "$@"\n`;
  const file = own(at);
  const want = to ? text(to, at.system) : code;
  try {
    if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === want && (at.system === "win32" || fs.statSync(file).mode & 0o100)) return;
    const part = `${file}.${process.pid}`;
    fs.writeFileSync(part, want, { mode: 0o755 });
    fs.chmodSync(part, 0o755);
    fs.renameSync(part, file);
  } catch {}
}
