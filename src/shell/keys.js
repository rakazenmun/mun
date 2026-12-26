import crypto from "node:crypto";
import * as store from "../store.js";
import * as devices from "../devices.js";
import * as plugins from "../plugins.js";
import { bus } from "../bus.js";
import { viewer } from "../viewer.js";

const MOST = 40;
const app = crypto.randomBytes(24).toString("hex");
const keys = new Map();
const lines = new Set();
let odd = "";

const look = (list) => (odd ||= list.find((p) => p.on && p.web && p.from !== "built in")?.name || "");
export const boot = () => look(plugins.list());
export const forApp = () => app;

export function why(device) {
  if (process.versions.electron && !device) return "Open the terminal in the mun app.";
  if (device && store.settings().farShell !== true) return "Terminals are off for phones and other computers. You can turn them on in Settings, on the computer mun runs on.";
  if (odd) return `${odd} runs its own code in mun's page and could type in a terminal, so in a browser mun doesn't open one. Use the mun app, or turn that plugin off and start mun again.`;
  return "";
}

export function make() {
  const { device } = viewer();
  const no = why(device);
  if (no) throw new Error(no);
  const key = crypto.randomBytes(24).toString("hex");
  keys.set(key, device || "");
  while (keys.size > MOST) keys.delete(keys.keys().next().value);
  return { key };
}

export function fits(key) {
  if (key === app) return true;
  const device = keys.get(key);
  return device !== undefined && !why(device) && (!device || devices.view().some((d) => d.id === device));
}

export function watch(key, end) {
  const line = { key, end };
  lines.add(line);
  return () => lines.delete(line);
}

export function check() {
  for (const l of [...lines]) if (!fits(l.key)) l.end();
}

bus.on("out", (p) => {
  if (p.op === "plugins") look(p.plugins);
  if (["plugins", "devices"].includes(p.op)) check();
});
