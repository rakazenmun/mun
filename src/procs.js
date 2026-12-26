import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

if (process.platform === "win32") process.env.NoDefaultCurrentDirectoryInExePath = "1";

// a pid can be reused so mun checks the start time before it kills one it left behind
export function startedAt(pid) {
  try {
    if (process.platform === "win32") return Date.parse(execFileSync("powershell.exe", ["-NoProfile", "-Command", `(Get-Process -Id ${Number(pid)}).StartTime.ToUniversalTime().ToString('o')`], { windowsHide: true, timeout: 10000, stdio: ["ignore", "pipe", "ignore"] }).toString().trim());
    return Date.parse(execFileSync("ps", ["-o", "lstart=", "-p", String(Number(pid))], { env: { ...process.env, LC_ALL: "C" }, timeout: 10000, stdio: ["ignore", "pipe", "ignore"] }).toString().trim());
  } catch {
    return NaN;
  }
}

export const same = (pid, at) => Math.abs(startedAt(pid) - at) <= 3000;

// with git's tools first in PATH plain tar is git's own, and it takes C: for another computer
export function tarOn(platform, root, exists) {
  const own = path.win32.join(root || "C:\\Windows", "System32", "tar.exe");
  return platform === "win32" && exists(own) ? own : "tar";
}

export const tar = () => tarOn(process.platform, process.env.SystemRoot, fs.existsSync);
