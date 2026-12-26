import { spawn } from "node:child_process";
import { bus } from "./bus.js";

const REST = Number(process.env.MUN_REST_MS) || 600000;

export function awake(start, stop) {
  const busy = new Set();
  let on = false;
  let timer = null;
  bus.on("out", (p) => {
    if (!["agent", "removed"].includes(p.op)) return;
    if (p.op === "agent" && ["working", "limit"].includes(p.agent.status)) {
      busy.add(p.agent.id);
      clearTimeout(timer);
      timer = null;
      if (!on) start();
      on = true;
      return;
    }
    busy.delete(p.agentId || p.agent.id);
    if (on && !busy.size) timer ??= setTimeout(() => {
      stop();
      on = false;
      timer = null;
    }, REST);
  });
}

const win = `Add-Type -Name P -Namespace W -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'; [W.P]::SetThreadExecutionState([uint32]"0x80000001") | Out-Null; Wait-Process -Id ${process.pid}`;
const how = {
  darwin: ["/usr/bin/caffeinate", ["-i", "-w", String(process.pid)]],
  linux: ["systemd-inhibit", ["--what=idle:sleep", "--who=mun", "--why=Agents are working", "--mode=block", "tail", `--pid=${process.pid}`, "-f", "/dev/null"]],
  win32: ["powershell.exe", ["-NoProfile", "-Command", win]],
};

// the app has its own way to do this
export function stayAwake() {
  let child = null;
  const [cmd, args] = how[process.platform] || [];
  if (cmd) awake(() => (child = spawn(cmd, args, { stdio: "ignore", windowsHide: true }).on("error", () => {})), () => child.kill());
}
