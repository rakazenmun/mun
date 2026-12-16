import { spawn, spawnSync } from "node:child_process";
import electron from "electron";

const args = ["."];
if (process.platform === "linux" && (process.getuid() === 0 || spawnSync("unshare", ["-Ur", "true"]).status !== 0)) args.push("--no-sandbox");

const child = spawn(electron, [...args, ...process.argv.slice(2)], { stdio: "inherit" });
child.on("exit", (code, sig) => (sig ? process.kill(process.pid, sig) : process.exit(code)));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => child.kill(s));
