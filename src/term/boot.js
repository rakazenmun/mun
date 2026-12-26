import { user } from "../who.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { holder } from "../log.js";
import { keep, own } from "./install.js";
import { wait } from "./door.js";
import { read } from "./stay.js";

const home = os.homedir();
const unit = path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "systemd", "user", "mun.service");
const agent = path.join(home, "Library", "LaunchAgents", "dev.mun.serve.plist");
const run = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const me = user();
const xml = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
const unitWord = (s) => `"${s.replace(/[\\"]/g, "\\$&").replaceAll("%", "%%").replaceAll("$", "$$$$")}"`;

function must(cmd, args, why) {
  const out = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true });
  if (out.error || out.status) throw new Error(`${why} ${String(out.error?.message || out.stderr).trim()}`);
}

const words = (at) => ["serve", ...(at ? ["--at", at.origin] : [])];

const systems = {
  linux: {
    start: () => fs.existsSync(unit) && !spawnSync("systemctl", ["--user", "start", "mun"]).status,
    on(at) {
      fs.mkdirSync(path.dirname(unit), { recursive: true });
      const env = process.env.MUN_HOME ? `Environment=${unitWord(`MUN_HOME=${process.env.MUN_HOME}`)}\n` : "";
      fs.writeFileSync(unit, `[Unit]\nDescription=mun\n\n[Service]\n${env}ExecStart=${[own(), ...words(at)].map(unitWord).join(" ")}\nRestart=on-failure\nRestartSec=5\n\n[Install]\nWantedBy=default.target\n`);
      const why = "systemd couldn't start mun.";
      must("systemctl", ["--user", "daemon-reload"], why);
      must("systemctl", ["--user", "enable", "mun"], why);
      must("systemctl", ["--user", "restart", "mun"], why);
      const linger = spawnSync("loginctl", ["enable-linger", me]);
      return linger.status === 0 ? "mun starts with this computer now, also when nobody signs in." : `mun starts when you sign in to this computer. To start it without that too, run: sudo loginctl enable-linger ${me}`;
    },
    off() {
      spawnSync("systemctl", ["--user", "disable", "--now", "mun"]);
      fs.rmSync(unit, { force: true });
      spawnSync("systemctl", ["--user", "daemon-reload"]);
    },
  },
  darwin: {
    start: () => fs.existsSync(agent) && !spawnSync("launchctl", ["start", "dev.mun.serve"]).status,
    on(at) {
      fs.mkdirSync(path.dirname(agent), { recursive: true });
      const env = process.env.MUN_HOME ? `<key>EnvironmentVariables</key><dict><key>MUN_HOME</key><string>${xml(process.env.MUN_HOME)}</string></dict>\n` : "";
      fs.writeFileSync(agent, `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n<key>Label</key><string>dev.mun.serve</string>\n${env}<key>ProgramArguments</key><array>${[own(), ...words(at)].map((w) => `<string>${xml(w)}</string>`).join("")}</array>\n<key>RunAtLoad</key><true/>\n<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>\n</dict></plist>\n`);
      this.unload();
      must("launchctl", ["load", "-w", agent], "macOS couldn't start mun.");
      return "mun starts when you sign in to this Mac now.";
    },
    unload: () => spawnSync("launchctl", ["unload", agent]),
    off() {
      this.unload();
      fs.rmSync(agent, { force: true });
    },
  },
  win32: {
    start: () => (background(["serve"]), true),
    on(at) {
      const line = `conhost.exe --headless "${own()}" ${words(at).join(" ")}`;
      must("reg.exe", ["add", run, "/v", "mun", "/t", "REG_SZ", "/d", line, "/f"], "Windows didn't save it.");
      background(words(at));
      return "mun starts when you sign in to Windows now.";
    },
    off: () => spawnSync("reg.exe", ["delete", run, "/v", "mun", "/f"]),
  },
};

if (process.platform === "linux" && !process.env.XDG_RUNTIME_DIR && fs.existsSync(`/run/user/${process.getuid()}`)) process.env.XDG_RUNTIME_DIR = `/run/user/${process.getuid()}`;

export const started = () => systems[process.platform].start();

export function background(args) {
  const line = `conhost.exe --headless "${own()}" ${args.join(" ")}`;
  execFileSync("powershell.exe", ["-NoProfile", "-Command", `Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${line.replaceAll("'", "''")}'; CurrentDirectory = '${home.replaceAll("'", "''")}' } | Out-Null`], { windowsHide: true });
}

export async function boot(want, o) {
  if (!["on", "off"].includes(want)) throw Object.assign(new Error("--boot takes on or off."), { usage: true });
  const at = o.at ? read(o.at) : null;
  const how = systems[process.platform];
  if (want === "off") {
    how.off();
    return console.log("mun doesn't start with this computer any more.");
  }
  const x = holder();
  if (x) throw new Error(x.app ? "mun is open in its window here. Quit it there first." : "mun is running here. Stop it first with mun stop, then try again.");
  keep();
  const said = how.on(at);
  for (let n = 0; n < 150 && !holder()?.port; n++) await wait(200);
  if (!holder()?.port) throw new Error("mun was set to start with this computer, but it didn't start now. Run mun serve to see why.");
  console.log(`${said}\nTo undo it: mun serve --boot off`);
}
