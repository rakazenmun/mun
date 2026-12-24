import os from "node:os";
import { spawn, execFile } from "node:child_process";

const limit = Number(process.argv[2]) * 60000;
const at = Date.now();
const gb = (n) => (n / 1024 ** 3).toFixed(1);
const run = (cmd, args) => new Promise((done) => execFile(cmd, args, { timeout: 40000, windowsHide: true }, (err, out) => done(String(out || err).replaceAll("\0", "").trim())));
const ps = (line) => run("powershell.exe", ["-NoProfile", "-Command", line]);
const top = async () => (await ps("Get-Process | Sort-Object WS -Descending | Select-Object -First 7 | ForEach-Object { $_.Name + ' ' + [int]($_.WS / 1MB) + 'MB ' + [int]$_.CPU + 's' } | Out-String")).split(/\r?\n/).join(", ");

const child = spawn(process.execPath, process.argv.slice(3), { stdio: "inherit" });

let busy = false;
const tick = setInterval(async () => {
  if (busy) return;
  busy = true;
  const free = gb(os.freemem());
  console.log(`[watch ${Math.round((Date.now() - at) / 1000)}s] ${free} of ${gb(os.totalmem())} GB free. ${await top()}`);
  busy = false;
}, 15000);

const stop = setTimeout(async () => {
  console.log(`[watch] stopped after ${process.argv[2]} minutes`);
  console.log(await ps("Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'wsl|electron|node|git|podman' } | ForEach-Object { '' + $_.ProcessId + ' < ' + $_.ParentProcessId + ' ' + $_.CommandLine } | Out-String -Width 300"));
  console.log(await run("wsl.exe", ["-d", "Ubuntu", "-u", "root", "--exec", "sh", "-c", "free -m; ps axo pid,etime,rss,args | tail -40; df -h / | tail -1"]));
  await run("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
  await run("wsl.exe", ["--shutdown"]);
  process.exit(1);
}, limit);

child.on("exit", (code) => {
  clearInterval(tick);
  clearTimeout(stop);
  process.exit(code ?? 1);
});
