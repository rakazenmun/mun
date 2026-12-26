import os from "node:os";
import { holder } from "../log.js";
import * as far from "../far.js";
import { user } from "../who.js";
import { qrText } from "../../web/qr.js";
import { call, wait } from "./door.js";
import { web } from "./web.js";

export function read(at) {
  try {
    return far.read(at);
  } catch (err) {
    throw Object.assign(err, { usage: true });
  }
}

export function running() {
  const x = holder();
  if (!x || x.term) throw new Error("mun isn't running here. Start it with mun serve.");
  if (!x.version || !x.port) throw new Error("The mun that's running is too old for this. Close it, update it and open it again.");
  return x;
}

export async function link(x = running(), opts = {}) {
  const { code, minutes } = await call(x, "POST", "/api/devices/code", opts);
  return { code, minutes, url: `${x.out || `http://localhost:${x.port}`}/#in=${code}` };
}

export async function serve(version, o) {
  const at = o.at ? read(o.at) : null;
  (await import("../../desktop/path.js")).fixPath();
  const server = await web(version, { stay: true, at });
  const { stayAwake } = await import("../awake.js");
  stayAwake();
  process.on("SIGHUP", () => {});
  for (const s of [process.stdout, process.stderr]) s.on("error", () => {});
  if (!process.stdout.isTTY) return console.log("mun is running");
  const { port } = server.address();
  const { url } = await link();
  const from = new URL(url);
  const me = `${user()}@${os.hostname()}`;
  console.log(`mun is running on ${os.hostname()}. It keeps running when you close this terminal. To end it: mun stop

From another computer that has mun:
  mun connect ${me}

From one that doesn't:
  ssh -L ${port}:localhost:${port} ${me}
  then open http://localhost:${port}/${from.hash}
${from.protocol === "https:" ? `\nFrom a phone or any browser that can reach ${from.host}:\n  ${url}\n${qrText(url)}\nWhoever signs in there can run commands on this computer as ${user()}.\n` : ""}
A link works once, for 10 minutes. For a new one: mun link`);
}

export async function show() {
  const { url, minutes } = await link();
  console.log(url);
  if (!process.stdout.isTTY) return;
  if (url.startsWith("https:")) console.log(`\n${qrText(url)}`);
  console.log(`\nIt works once, for ${minutes} minutes. Whoever opens it can run commands on this computer.`);
}

export async function stop(o) {
  const x = running();
  if (x.app) throw new Error("mun is open in its window here. Quit it there.");
  const { busy } = await call(x, "POST", "/api/quit", { now: !!o.now });
  if (busy) throw new Error(`${busy.join(", ")} ${busy.length === 1 ? "is" : "are"} still working. To stop anyway: mun stop --now`);
  while (holder()?.pid === x.pid) await wait(100);
  console.log("mun stopped.");
  process.exit(0);
}
