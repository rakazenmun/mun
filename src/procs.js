import fs from "node:fs";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";

const win = process.platform === "win32";
if (win) process.env.NoDefaultCurrentDirectoryInExePath = "1";

// a pid can be reused so mun checks the start time before it kills one it left behind
export function startedAt(pid) {
  try {
    if (win) return Date.parse(execFileSync("powershell.exe", ["-NoProfile", "-Command", `[Diagnostics.Process]::GetProcessById(${Number(pid)}).StartTime.ToUniversalTime().ToString('o')`], { windowsHide: true, timeout: 10000, stdio: ["ignore", "pipe", "ignore"] }).toString().trim());
    return Date.parse(execFileSync("ps", ["-o", "lstart=", "-p", String(Number(pid))], { env: { ...process.env, LC_ALL: "C" }, timeout: 10000, stdio: ["ignore", "pipe", "ignore"] }).toString().trim());
  } catch {
    return NaN;
  }
}

const asks = (pid) => ["powershell.exe", ["-NoProfile", "-Command", `([wmisearcher]'SELECT ProcessId, CreationDate FROM Win32_Process WHERE ParentProcessId = ${Number(pid)}').Get() | ForEach-Object { "$($_.ProcessId) $([Management.ManagementDateTimeConverter]::ToDateTime($_.CreationDate).ToUniversalTime().ToString('o'))" }`]];
const within = (out, from, to) => out.trim().split(/\r?\n/).map((l) => l.split(" ")).filter(([, at]) => Date.parse(at) >= from && Date.parse(at) <= to).map(([id]) => Number(id));

// powershell can take seconds to start and mun has to keep answering meanwhile
export const kids = (pid, from, to) => new Promise((done) => execFile(...asks(pid), { windowsHide: true, timeout: 60000 }, (err, out) => done(err ? [] : within(out, from, to))));

export function kidsNow(pid, from, to) {
  if (!win) return [];
  try {
    return within(execFileSync(...asks(pid), { windowsHide: true, timeout: 10000, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }), from, to);
  } catch {
    return [];
  }
}

export function groupsUnder(pid) {
  if (win) return [];
  try {
    const all = execFileSync("ps", ["-Ao", "pid=,ppid=,pgid="], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
    const under = new Set([pid]);
    for (let n = 0; n !== under.size; ) {
      n = under.size;
      for (const [id, up] of all) if (under.has(up)) under.add(id);
    }
    return [...new Set(all.filter(([id, , group]) => under.has(id) && id !== pid && group !== pid).map(([, , group]) => group))];
  } catch {
    return [];
  }
}

// in a container nothing clears away the dead ones, and they still count as a group
export function living(group) {
  try {
    return execFileSync("ps", ["-Ao", "pgid=,stat="], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).split("\n").map((l) => l.trim().split(/\s+/)).some(([g, how]) => Number(g) === group && !/^Z/.test(how));
  } catch {
    return false;
  }
}

const file = (p) => {
  try {
    return fs.readFileSync(p, "utf8").trim();
  } catch {
    return "";
  }
};

export const thisBoot = file("/proc/sys/kernel/random/boot_id");

// ps on linux counts back from the clock so every start time moves when the clock does
export function print(pid) {
  const stat = thisBoot && file(`/proc/${Number(pid)}/stat`);
  return stat ? `${thisBoot} ${stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]}` : "";
}

// mun notes the time after the start and a busy computer can take seconds in between, while a reused pid always started later
export function check(pid, at, was) {
  if (was) return print(pid) === was;
  const off = startedAt(pid) - at;
  return Number.isNaN(off) ? null : off > -30000 && off <= 3000;
}

export const same = (...x) => check(...x) === true;

// cmd can't start in \\server\share or \\wsl$\Ubuntu. it goes to C:\Windows, runs the command there and calls that fine.
// pushd gives the folder a letter until cmd ends, and a second cmd reads the command there, so %CD% is right too
const onShare = (dir) => /^(\\\\|\/\/)([^\\/?.]|\?\\UNC\\)/i.test(dir);

export function fromShare(command, dir, system = process.platform) {
  if (system !== "win32" || !onShare(dir)) return null;
  const shell = path.win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "cmd.exe");
  return `pushd "${dir.replace(/^\\\\\?\\UNC\\/i, "\\\\")}" || exit 1 & "${shell}" /d /s /c ^"${command.replace(/[()%!^"<>&|]/g, "^$&")}^"`;
}

// with git's tools first in PATH plain tar is git's own, and it takes C: for another computer
export function tarOn(platform, root, exists) {
  const own = path.win32.join(root || "C:\\Windows", "System32", "tar.exe");
  return platform === "win32" && exists(own) ? own : "tar";
}

export const tar = () => tarOn(process.platform, process.env.SystemRoot, fs.existsSync);
