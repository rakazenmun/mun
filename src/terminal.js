import fs from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
import * as agents from "./agent.js";
import { roots } from "./roots.js";

const known = ["x-terminal-emulator", "gnome-terminal", "ptyxis", "kgx", "konsole", "xfce4-terminal", "ghostty", "kitty", "alacritty", "foot", "xterm"];
const spots = ["/usr/bin", "/usr/local/bin", "/bin", "/snap/bin"];
const mute = /^(ELECTRON_|VSCODE_|CHROME_DESKTOP$)/;

export function command(folder, { platform = process.platform, has = (p) => fs.existsSync(p) } = {}) {
  if (platform === "darwin") return ["/usr/bin/open", ["-a", "Terminal", folder]];
  if (platform === "win32") return ["powershell.exe", ["-NoProfile", "-Command", "Start-Process powershell.exe -WorkingDirectory $env:MUN_AT"]];
  const bin = known.flatMap((n) => spots.map((d) => `${d}/${n}`)).find(has);
  if (!bin) throw new Error("mun didn't find a terminal on this computer.");
  return [bin, []];
}

export async function open(id) {
  const a = agents.get(id)?.data;
  if (!a) throw new Error("That agent is gone.");
  const { folder } = roots(a)[0];
  if (!fs.existsSync(folder)) throw new Error("That folder is gone.");
  const [bin, args] = command(folder);
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !mute.test(k))), ...(process.platform === "win32" && { MUN_AT: folder }) };
  await new Promise((done, fail) => {
    const no = () => fail(new Error("The terminal didn't open."));
    const child = spawn(bin, args, { detached: true, stdio: "ignore", env, windowsHide: true, cwd: process.platform === "win32" ? os.homedir() : folder });
    child.on("error", no);
    child.on("exit", (code) => (code ? no() : done()));
    setTimeout(done, 1500).unref();
    child.unref();
  });
  return {};
}
