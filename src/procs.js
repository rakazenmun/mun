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
