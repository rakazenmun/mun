import { exec, spawn } from "node:child_process";

export function open(url) {
  if (process.platform !== "darwin") return exec(`${process.platform === "win32" ? "start \"\"" : "xdg-open"} ${url}`, () => {});
  const child = spawn("osascript", ["-"], { stdio: ["pipe", "ignore", "ignore"] }).on("error", () => {});
  child.stdin.on("error", () => {});
  child.stdin.end(`open location "${url}"\n`);
  return child;
}
