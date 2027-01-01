import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDir, isFile } from "../look.js";
import { fileURLToPath } from "node:url";

const MOST = 300;
const { O_RDONLY, O_NONBLOCK = 0 } = fs.constants;

// a pipe in place of a file would never end
export function textOf(file, most = 1e6) {
  let fd;
  try {
    fd = fs.openSync(file, O_RDONLY | O_NONBLOCK);
    const s = fs.fstatSync(fd);
    if (!s.isFile() || s.size > most) return "";
    const data = fs.readFileSync(fd);
    // notepad on windows could save it this way
    return data[0] === 0xff && data[1] === 0xfe ? data.toString("utf16le") : data.toString();
  } catch {
    return "";
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

export function json(file, most) {
  try {
    const got = JSON.parse(textOf(file, most));
    return got && typeof got === "object" ? got : {};
  } catch {
    return {};
  }
}

export const inside = (dir) => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};

export { isDir, isFile };

export function roam({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const p = platform === "win32" ? path.win32 : path.posix;
  if (platform === "win32") return env.APPDATA || p.join(home, "AppData", "Roaming");
  return platform === "darwin" ? p.join(home, "Library", "Application Support") : env.XDG_CONFIG_HOME || p.join(home, ".config");
}

export const userDir = (name, where) => path.join(roam(where), name, "User");
export const cursorHome = ({ env = process.env, home = os.homedir() } = {}) => env.CURSOR_CONFIG_DIR || path.join(home, ".cursor");
export const windsurfHome = ({ home = os.homedir() } = {}) => path.join(home, ".codeium", "windsurf");
export const claudeHomes = ({ env = process.env, home = os.homedir() } = {}) => (env.CLAUDE_CONFIG_DIR ? [env.CLAUDE_CONFIG_DIR] : [path.join(home, ".claude"), path.join(home, ".config", "claude")]);
export const devinHomes = ({ platform = process.platform, env = process.env, home = os.homedir() } = {}) => [path.join(home, ".devin"), path.join(platform === "win32" ? roam({ platform, env, home }) : env.XDG_CONFIG_HOME || path.join(home, ".config"), "devin")];
export const codexHome = ({ env = process.env, home = os.homedir() } = {}) => env.CODEX_HOME || path.join(home, ".codex");

// projects
export function pathOf(uri) {
  if (typeof uri !== "string") return "";
  if (!/^file:/i.test(uri)) return path.isAbsolute(uri) ? uri : "";
  try {
    return fileURLToPath(uri);
  } catch {
    return "";
  }
}

export function workspaces(user) {
  const dir = path.join(user, "workspaceStorage");
  return inside(dir).slice(0, 5000).map((it) => {
    const at = path.join(dir, it.name);
    return { id: it.name, at, folder: pathOf(json(path.join(at, "workspace.json")).folder) };
  });
}

function claudeProjects(where) {
  const { env = process.env, home = os.homedir() } = where || {};
  return Object.keys(json(path.join(env.CLAUDE_CONFIG_DIR || home, ".claude.json"), 2e7).projects || {});
}

export function projects(app, where) {
  const user = { cursor: "Cursor", vscode: "Code", windsurf: "Windsurf" }[app];
  const list = user ? workspaces(userDir(user, where)).map((w) => w.folder) : app === "claudecode" ? claudeProjects(where) : [];
  return [...new Set(list.filter((f) => f && path.isAbsolute(f) && path.dirname(f) !== f && isDir(f)))].slice(0, MOST);
}
