import fs from "node:fs";
import { fileURLToPath } from "node:url";
import * as store from "./store.js";
import * as team from "./team.js";
import * as local from "./local.js";
import { provider } from "./providers/index.js";
import { picks } from "./providers/ollama.js";
import { pull } from "./pull.js";
import { where } from "./clis.js";
import { send } from "./bus.js";

const file = fileURLToPath(new URL("../teams/demo.json", import.meta.url));

export const info = () => store.settings().demo || null;

// macs have python3 and no python, windows the other way around, and both ship a fake one that opens an installer
const fake = (at) => /WindowsApps/i.test(at) || (at === "/usr/bin/python3" && process.platform === "darwin" && !["/Library/Developer/CommandLineTools", "/Applications/Xcode.app"].some((p) => fs.existsSync(p)));

export const python = () => ["python3", "python"].find((bin) => where(bin) && !fake(where(bin))) || "";

function set(demo) {
  store.setSettings({ demo });
  send({ op: "demo", demo });
}

const small = () => (store.settings().models || picks).find((m) => m.name === "Granite")?.tag || "granite4:3b";

async function get() {
  const { model } = info();
  try {
    const have = local.info().url ? await provider(store.getKey("local")).models().catch(() => []) : [];
    if (!have.includes(model)) await pull("local", model);
    send({ op: "demo", demo: { ...info(), status: "ready" } });
    store.setSettings({ demo: null });
  } catch (err) {
    set({ ...info(), status: "failed", error: err.message });
  }
}

export async function start() {
  if (info()?.status === "downloading") throw new Error("The demo team is already downloading.");
  const model = small();
  const t = JSON.parse(fs.readFileSync(file, "utf8"));
  const made = await team.unpack({ ...t, agents: t.agents.map((a) => ({ ...a, model })) }, { keyId: "local", model });
  set({ project: made.project, model, status: "downloading" });
  get();
  return { ...made, demo: info() };
}

export function retry() {
  const d = info();
  if (d?.status !== "failed") return d;
  set({ project: d.project, model: d.model, status: "downloading" });
  get();
  return info();
}

export function boot() {
  const d = info();
  if (!d) return;
  if (!store.getProject(d.project)) return store.setSettings({ demo: null });
  if (d.status === "downloading") get();
}
