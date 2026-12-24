import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const mac = process.platform === "darwin";
const win = process.platform === "win32";

function system() {
  const chip = process.arch === "arm64" ? "ARM" : process.arch;
  if (mac) return `macOS ${execFileSync("sw_vers", ["-productVersion"], { encoding: "utf8" }).trim()}, ${chip === "ARM" ? "Apple chip" : "Intel"}`;
  if (win) return `${os.version()} (${os.release()}), ${chip}`;
  const info = fs.existsSync("/etc/os-release") ? fs.readFileSync("/etc/os-release", "utf8") : "";
  return `${/^PRETTY_NAME="?([^"\n]+)/m.exec(info)?.[1] || "Linux"}, ${chip}`;
}

export function installed(at = root, env = process.env) {
  if (!/app\.asar/.test(at)) return fs.existsSync(path.join(at, ".git")) ? "from the code" : "from a copy of the code";
  if (mac) return ["/opt/homebrew", "/usr/local"].some((d) => fs.existsSync(`${d}/Caskroom/mun`)) ? "Homebrew" : "Mac download";
  if (win) return /[\\/]scoop[\\/]/i.test(at) ? "Scoop" : "Windows installer or winget";
  return env.APPIMAGE ? "AppImage" : "deb package";
}

export function machine(version) {
  const { electron, node } = process.versions;
  return [
    `mun ${version}`,
    `System: ${system()}`,
    `Installed: ${installed()}`,
    `Open in: ${electron ? `the app (Electron ${electron})` : `a browser (Node ${node})`}`,
    `Memory: ${Math.round(os.totalmem() / 1024 ** 3)} GB`,
  ];
}

const BAD = 5;
const LAST = 60;

export function recent(all) {
  const bad = all.filter((l) => l.kind === "error").slice(-BAD).reverse();
  const rest = all.slice(-LAST).reverse();
  return `Last errors\n${bad.map((l) => `${l.at} ${l.text}`).join("\n") || "None"}\n\nLog, newest first, UTC times\n${rest.map((l) => `${l.at} ${l.kind}: ${l.text}`).join("\n") || "Empty"}`;
}

export const most = win && process.versions.electron ? 2000 : 8000;
