import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const red = new URL("red.mjs", import.meta.url).href;
const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith("-"));
const said = process.env.CI ? [`--test-reporter=tap`, "--test-reporter-destination=stdout", `--test-reporter=${red}`, "--test-reporter-destination=stdout"] : [];
const kid = spawn(process.execPath, ["--test", ...said, ...flags, ...args.filter((a) => !flags.includes(a))], { stdio: "inherit", cwd: fileURLToPath(new URL("..", import.meta.url)) });
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => kid.kill(s));
kid.on("exit", (code) => process.exit(code ?? 1));
