import os from "node:os";
import { spawn } from "node:child_process";
import { holder } from "../log.js";
import { relay } from "./relay.js";
import { call, wait } from "./door.js";
import { started } from "./boot.js";
import { keep, own } from "./install.js";

const LOST = 60000;
const say = (x) => process.stdout.write(`mun-reach ${JSON.stringify(x)}\n`);

function start() {
  keep();
  if (started()) return;
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(SSH_|TERM$)/.test(k)));
  spawn(own(), ["serve"], { cwd: os.homedir(), env, detached: true, stdio: "ignore" }).unref();
}

async function ready() {
  for (let n = 0; n < 300; n++) {
    const x = holder();
    if (x?.term) throw new Error("A mun job is running in a terminal there. Try again when it's done.");
    if (x?.port) {
      if (!x.version) throw new Error("The mun that's running there is too old for this. Close it, update it and open it again.");
      return x;
    }
    await wait(200);
  }
  throw new Error("mun didn't start there. Run mun serve on that computer to see why.");
}

export async function reach([port, name, again], version) {
  try {
    const fresh = !holder();
    if (fresh && !again) start();
    const x = fresh && again ? null : await ready();
    let here = !!x;
    await relay({ port: Number(port), to: () => {
      const now = holder();
      return now?.port && !now.term ? { host: "127.0.0.1", port: now.port } : null;
    } });
    const { code } = again ? {} : await call(x, "POST", "/api/devices/code", { name, how: "ssh" });
    say({ host: os.hostname(), code, fresh, app: !!x?.app, running: x?.version, version, up: here });
    setInterval(() => {
      const now = !!holder()?.port;
      if (now !== here) say({ up: (here = now) });
    }, 3000);
  } catch (err) {
    say({ error: err.code === "EADDRINUSE" ? "taken" : err.message });
    process.exit(1);
  }
  let last = Date.now();
  process.stdin.on("data", () => (last = Date.now())).on("end", () => process.exit()).on("error", () => process.exit());
  process.stdout.on("error", () => process.exit());
  setInterval(() => Date.now() - last > LOST && process.exit(), 5000);
}
