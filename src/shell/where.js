import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as box from "../box.js";
import { genuine, swept } from "../git.js";
import { inRepo } from "../roots.js";

const win = process.platform === "win32";
const mute = /^(ELECTRON_|VSCODE_|CHROME_DESKTOP$|NoDefaultCurrentDirectoryInExePath$)/;
const isFile = (p) => !!p && path.isAbsolute(p) && !!fs.statSync(p, { throwIfNoEntry: false })?.isFile();

export const placeOf = (agent) => (box.on() && !agent.full ? "box" : "own");

function login() {
  try {
    return os.userInfo().shell;
  } catch {}
}

export function shell({ env = process.env, platform = process.platform, has = isFile, user = login() } = {}) {
  if (platform === "win32") {
    const newer = env.ProgramFiles && path.win32.join(env.ProgramFiles, "PowerShell", "7", "pwsh.exe");
    const usual = path.win32.join(env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    return [has(newer) ? newer : usual, ["-NoLogo"]];
  }
  const file = [env.SHELL, user, "/bin/bash", "/bin/sh"].find((p) => has(p) && !/\/(nologin|false|true)$/.test(p)) || "/bin/sh";
  return [file, platform === "darwin" ? ["-l"] : []];
}

export function envFor(env = process.env, platform = process.platform) {
  const out = Object.fromEntries(Object.entries(env).filter(([k, v]) => v !== undefined && !mute.test(k)));
  if (platform === "darwin" && !out.LANG && !out.LC_ALL) out.LANG = "en_US.UTF-8";
  return { ...out, TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "mun" };
}

export async function where(agent, root, tag) {
  const { folder } = root;
  if (!fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error("That folder is gone.");
  const at = inRepo(agent, root.name);
  if (placeOf(agent) === "box") return { ...(await box.seat(at, tag)), cwd: win ? os.homedir() : "/", env: envFor() };
  if (root.git) await genuine(at);
  else swept(folder);
  const [file, args] = shell();
  return { file, args, cwd: folder, env: envFor() };
}
