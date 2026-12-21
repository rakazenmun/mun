import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "probe-"));
const e = process.env;
const pick = (...k) => Object.fromEntries(k.filter((x) => e[x] !== undefined).map((x) => [x, e[x]]));
const now = { PATH: e.PATH, HOME: cwd, LANG: e.LANG || "en_US.UTF-8", TERM: "dumb", SystemRoot: e.SystemRoot, COMSPEC: e.COMSPEC };
const sys = { ...now, ...pick("windir", "SystemDrive", "PATHEXT", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "ProgramData", "CommonProgramFiles", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "OS") };
const sets = {
  now,
  sys,
  "sys+temp": { ...sys, ...pick("TEMP", "TMP") },
  "sys+home": { ...sys, USERPROFILE: cwd, APPDATA: path.join(cwd, "AppData", "Roaming"), LOCALAPPDATA: path.join(cwd, "AppData", "Local"), TEMP: path.join(cwd, "AppData", "Local", "Temp"), TMP: path.join(cwd, "AppData", "Local", "Temp") },
  "sys+realhome": { ...sys, ...pick("USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP") },
  full: { ...e },
};
fs.mkdirSync(path.join(cwd, "AppData", "Local", "Temp"), { recursive: true });
fs.mkdirSync(path.join(cwd, "AppData", "Roaming"), { recursive: true });
const cmds = ['powershell -NoProfile -Command "Write-Output ok"', 'pwsh -NoProfile -Command "Write-Output ok"', "npm -v", "git --version", 'python -c "import tempfile;print(tempfile.gettempdir())"', 'node -e "console.log(require(\'os\').tmpdir())"'];

function run(cmd, env) {
  return new Promise((done) => {
    const t = Date.now();
    const c = spawn(cmd, { cwd, env, shell: true, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    c.stdout.on("data", (d) => (out += d));
    c.stderr.on("data", (d) => (out += d));
    const timer = setTimeout(() => spawn("taskkill", ["/pid", String(c.pid), "/T", "/F"]), 45000);
    c.on("close", (code) => {
      clearTimeout(timer);
      done(`${String(Date.now() - t).padStart(6)}ms exit ${code} ${out.trim().replace(/\s+/g, " ").slice(0, 160)}`);
    });
  });
}

for (const cmd of cmds) {
  console.log(`\n${cmd}`);
  for (const [name, env] of Object.entries(sets)) console.log(`  ${name.padEnd(13)} ${await run(cmd, env)}`);
}
