import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import * as store from "./store.js";
import * as agents from "./agent.js";
import * as undo from "./undo.js";
import { rootOf, roots } from "./roots.js";

const { platform } = process;
const home = os.homedir();

// VS Code reads every number between colons as a line, so a file called a:5 would open a
const goto = (file, line) => (line && !file.slice(2).includes(":") ? ["-g", `${file}:${line}`] : [file]);
const colon = (file, line) => [line ? `${file}:${line}` : file];
const plus = (file, line) => [...(line ? [`+${line}`] : []), file];
// without a line these open pom.xml or build.gradle as a project
const jet = (file, line) => ["--line", String(line || 1), file];

const code = (id, name, app, bin, win) => ({ id, name, args: goto, mac: `${app}.app/Contents/Resources/app/bin/${bin}`, win: [win], bins: [bin] });
const ide = (id, name, ...bins) => ({ id, name, args: jet, jet: true, win: [`${id}64.exe`], bins: [id, ...bins] });

export const known = [
  { ...code("vscode", "VS Code", "Visual Studio Code", "code", "Microsoft VS Code/Code.exe"), bins: ["code", "com.visualstudio.code"] },
  code("cursor", "Cursor", "Cursor", "cursor", "cursor/Cursor.exe"),
  code("windsurf", "Windsurf", "Windsurf", "windsurf", "Windsurf/Windsurf.exe"),
  code("antigravity", "Antigravity", "Antigravity", "antigravity", "Antigravity/Antigravity.exe"),
  { ...code("codium", "VSCodium", "VSCodium", "codium", "VSCodium/VSCodium.exe"), bins: ["codium", "com.vscodium.codium"] },
  { ...code("insiders", "VS Code Insiders", "Visual Studio Code - Insiders", "code", "Microsoft VS Code Insiders/Code - Insiders.exe"), bins: ["code-insiders"] },
  { id: "zed", name: "Zed", args: colon, mac: "Zed.app/Contents/MacOS/cli", win: ["Zed/bin/zed.exe"], bins: ["zed", "zeditor", "dev.zed.Zed"] },
  { id: "sublime", name: "Sublime Text", args: colon, mac: "Sublime Text.app/Contents/SharedSupport/bin/subl", win: ["Sublime Text/subl.exe", "Sublime Text 3/subl.exe"], bins: ["subl"] },
  ide("idea", "IntelliJ IDEA", "intellij-idea-ultimate", "intellij-idea-community"),
  ide("webstorm", "WebStorm"),
  ide("pycharm", "PyCharm", "pycharm-professional", "pycharm-community"),
  ide("phpstorm", "PhpStorm"),
  ide("goland", "GoLand"),
  ide("rustrover", "RustRover"),
  ide("clion", "CLion"),
  ide("rider", "Rider"),
  ide("rubymine", "RubyMine"),
  { id: "notepadpp", name: "Notepad++", args: (file, line) => [...(line ? [`-n${line}`] : []), file], win: ["Notepad++/notepad++.exe"] },
  { id: "kate", name: "Kate", args: (file, line) => [...(line ? ["-l", String(line)] : []), file], bins: ["kate"] },
  { id: "gedit", name: "gedit", args: plus, bins: ["gedit"] },
  { id: "xed", name: "Text Editor", args: plus, bins: ["xed"], only: "linux" },
  { id: "gnome", name: "Text Editor", args: (file) => [file], bins: ["gnome-text-editor"] },
  { id: "mousepad", name: "Mousepad", args: (file, line) => [...(line ? [`--line=${line}`] : []), file], bins: ["mousepad"] },
  { id: "textedit", name: "TextEdit", args: (file) => ["-e", file], at: "/usr/bin/open", only: "darwin" },
  { id: "notepad", name: "Notepad", args: (file) => [file], at: path.join(process.env.SystemRoot || "C:\\Windows", "System32", "notepad.exe"), only: "win32" },
];

// find
const isFile = (p) => !!fs.statSync(p, { throwIfNoEntry: false })?.isFile();
const names = (dir) => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};

// a project's own bin folder can be on the PATH, and an agent could leave a fake editor there
const planted = (p) => store.listAgents().some((a) => roots(a).some((r) => store.within(r.folder, p) && !store.within(r.folder, home)));

function dirs(env) {
  const on = String(env.PATH || env.Path || "").split(path.delimiter).filter((d) => path.isAbsolute(d));
  if (platform === "win32") {
    const roots = [env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Programs"), env.ProgramFiles, env["ProgramFiles(x86)"]].filter(Boolean);
    return { roots, jets: roots.flatMap((r) => [r, path.join(r, "JetBrains")]).flatMap((r) => names(r).map((n) => path.join(r, n, "bin"))), up: on.filter((d) => path.basename(d) === "bin").map((d) => path.dirname(d)) };
  }
  return { apps: ["/Applications", path.join(home, "Applications")], on: [...on, path.join(home, ".local/share/JetBrains/Toolbox/scripts"), "/var/lib/flatpak/exports/bin", "/snap/bin"] };
}

function spots(e, d) {
  if (e.only && e.only !== platform) return [];
  if (e.at) return [e.at];
  if (platform === "win32") return (e.win || []).flatMap((w) => (e.jet ? d.jets.map((j) => path.join(j, w)) : [...d.roots.map((r) => path.join(r, w)), ...d.up.map((u) => path.join(u, path.basename(w)))]));
  const mac = platform === "darwin" ? d.apps.flatMap((a) => (e.jet ? names(a).filter((n) => n.startsWith(e.name) && n.endsWith(".app")).map((n) => path.join(a, n, "Contents/MacOS", e.id)) : e.mac ? [path.join(a, e.mac)] : [])) : [];
  return [...mac, ...(e.bins || []).flatMap((b) => d.on.map((p) => path.join(p, b)))];
}

export function found(env = process.env) {
  const d = dirs(env);
  return known.flatMap((e) => {
    const bin = spots(e, d).find((p) => isFile(p) && !planted(p));
    return bin ? [{ ...e, bin }] : [];
  });
}

export const list = () => found().map(({ id, name }) => ({ id, name }));

// file
const whole = /\.(code-workspace|sublime-project|sublime-workspace)(?!\w)/i;

function text(file) {
  const fd = fs.openSync(file, "r");
  const head = Buffer.alloc(8000);
  const n = fs.readSync(fd, head, 0, head.length, 0);
  fs.closeSync(fd);
  return !head.subarray(0, n).includes(0) || ["fffe", "feff"].includes(head.toString("hex", 0, 2));
}

export function target(id, file) {
  const a = agents.get(id)?.data;
  if (!a) throw new Error("That agent is gone.");
  const named = roots(a).find((r) => r.name && String(file).startsWith(`${r.name}:`));
  const full = path.resolve(named?.folder || a.folder, named ? file.slice(named.name.length + 1) : String(file || ""));
  const mine = rootOf(a, full);
  if (!mine && !undo.list(id).some((c) => c.files.some((f) => f.path === full))) throw new Error("That file isn't one of this agent's files.");
  if (!fs.lstatSync(full, { throwIfNoEntry: false })) throw new Error("That file is gone.");
  let real;
  try {
    real = fs.realpathSync(full);
  } catch {
    throw new Error("That file is gone.");
  }
  if (mine ? !store.under(mine.folder, real) : !undo.straight(full)) throw new Error("That file is a link to somewhere outside the agent's folder, so mun left it closed.");
  if (!fs.statSync(real).isFile()) throw new Error("That isn't a file.");
  if (whole.test(real)) throw new Error("That file opens a whole project in your editor, and a project can run commands. mun left it closed.");
  if (!text(real)) throw new Error("This isn't a text file.");
  return real;
}

// open
const mute = /^(ELECTRON_|VSCODE_|CHROME_DESKTOP$)/;

export function command({ bin, args, jet }, file, line) {
  const n = Number.isInteger(line) && line > 0 && line < 1e7 ? line : 0;
  if (jet && platform === "darwin") return ["/usr/bin/open", ["-na", bin.slice(0, bin.indexOf(".app/") + 4), "--args", ...args(file, n)]];
  return [bin, args(file, n)];
}

export async function open(id, { path: file, line }) {
  const at = target(id, file);
  const have = found();
  const e = have.find((x) => x.id === store.settings().editor) || have[0];
  if (!e) throw new Error("mun didn't find an editor on this computer.");
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !mute.test(k)));
  await new Promise((done, fail) => {
    const no = () => fail(new Error(`${e.name} didn't open.`));
    const child = spawn(...command(e, at, line), { detached: true, stdio: "ignore", env, cwd: home });
    child.on("error", no);
    child.on("exit", (code) => (code ? no() : done()));
    setTimeout(done, 1500).unref();
    child.unref();
  });
  return { name: e.name };
}
