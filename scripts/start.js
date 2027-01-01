import { spawn, spawnSync } from "node:child_process";
import { need, short } from "../src/parts.js";

const linux = process.platform === "linux";
const { DISPLAY, WAYLAND_DISPLAY } = process.env;
const [big, small] = process.versions.node.split(".").map(Number);

function stop(text) {
  console.error(text);
  process.exit(1);
}

if (big < 20 || big === 21 || (big === 20 && small < 19) || (big === 22 && small < 12)) stop(`mun needs Node 22.12 or newer and this is ${process.versions.node}. Get it at https://nodejs.org, then run npm install again.`);
if (short()) stop(need);
if (linux && !DISPLAY && !WAYLAND_DISPLAY) stop("There's no desktop here to open mun on. Run npm run web to use it in a browser.");

const args = ["."];
if (linux && !DISPLAY) args.push("--ozone-platform=wayland");
if (linux && (process.getuid() === 0 || spawnSync("unshare", ["-Ur", "true"]).status !== 0)) args.push("--no-sandbox");

const libs = {
  "apt-get": "apt-get install libgtk-3-0 libnss3 libgbm1 libasound2-dev",
  dnf: "dnf install gtk3 nss mesa-libgbm alsa-lib",
  pacman: "pacman -S gtk3 nss mesa alsa-lib",
  zypper: "zypper install gtk3 mozilla-nss libgbm1 libasound2 dejavu-fonts",
};

function missing() {
  const tool = Object.keys(libs).find((t) => spawnSync(t, ["--version"]).status === 0);
  return `mun's window needs some system libraries first.${tool ? ` Run sudo ${libs[tool]}, then npm start.` : ""} Or run npm run web to use mun in a browser.`;
}

const { default: electron } = await import("electron").catch((err) => stop(err.code === "ERR_MODULE_NOT_FOUND" ? need : err.message));
const child = spawn(electron, [...args, ...process.argv.slice(2)], { stdio: "inherit" });
child.on("exit", (code, sig) => {
  if (linux && code === 127) stop(missing());
  if (sig) process.kill(process.pid, sig);
  else process.exit(code);
});
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => child.kill(s));
