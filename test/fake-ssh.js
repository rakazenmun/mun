#!/usr/bin/env node
import fs from "node:fs";
import net from "node:net";
import { spawn } from "node:child_process";

const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_LOG, `${JSON.stringify(args)}\n`);
const mode = fs.existsSync(process.env.FAKE_MODE) ? fs.readFileSync(process.env.FAKE_MODE, "utf8") : "";
if (mode === "refused") {
  console.error("me@far: Permission denied (publickey).\x1b[31m");
  process.exit(255);
}
const [from, to] = /^(.+?):127\.0\.0\.1:(\d+)$/.exec(args[args.indexOf("-L") + 1]).slice(1);
const server = net.createServer((a) => {
  if (mode === "closed") return a.destroy();
  const b = net.connect(Number(to), "127.0.0.1");
  a.pipe(b).on("error", () => a.destroy());
  b.pipe(a).on("error", () => b.destroy());
});
server.listen(from.startsWith("127.0.0.1:") ? { port: Number(from.split(":")[1]), host: "127.0.0.1" } : from);
if (mode === "noise") console.log("Welcome to far\nmun-reach is not json\n");
const far = spawn(args.at(-1), { shell: "/bin/sh", cwd: process.env.FAKE_HOME, env: { PATH: "/usr/bin:/bin", HOME: process.env.FAKE_HOME, SHELL: "/bin/sh", MUN_OLLAMA_HOST: "http://127.0.0.1:9", PORT: "0" }, stdio: ["pipe", "inherit", "inherit"] });
process.stdin.pipe(far.stdin);
far.stdin.on("error", () => {});
far.on("exit", (code) => process.exit(code ?? 255));
process.on("SIGTERM", () => (far.kill(), process.exit(255)));
