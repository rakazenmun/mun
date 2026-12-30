import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { home } from "./store.js";
import { info as local } from "./local.js";

const GB = 2 ** 30;
const mac = process.platform === "darwin";
const win = process.platform === "win32";

const run = (cmd, args) => new Promise((go) => execFile(cmd, args, { encoding: "utf8", timeout: 5000, windowsHide: true, maxBuffer: 16e6 }, (err, out) => go(out || "")));

// GeForce RTX 4060, 8188
export function nvidia(text) {
  const all = text.split("\n").map((l) => /^\s*(.+?)\s*,\s*(\d+)\s*$/.exec(l)).filter(Boolean).map(([, name, mb]) => ({ name, memory: mb * 2 ** 20 }));
  return all.sort((a, b) => b.memory - a.memory)[0] || null;
}

// AdapterRAM in wmi stops at 4 GB, the registry has the real number. reg says no to a few keys on the way and still prints the rest
export function registry(text) {
  const all = [];
  for (const block of text.split(/\r?\n(?=HKEY_)/)) {
    const name = /DriverDesc\s+REG_SZ\s+(.+)/.exec(block)?.[1].trim();
    const size = Number(/HardwareInformation\.qwMemorySize\s+REG_\w+\s+(0x[0-9a-f]+|\d+)/i.exec(block)?.[1]);
    if (name && size) all.push({ name, memory: size });
  }
  return all.sort((a, b) => b.memory - a.memory)[0] || null;
}

export function amd(root = "/sys/class/drm") {
  const all = [];
  try {
    for (const d of fs.readdirSync(root).filter((d) => /^card\d+$/.test(d))) {
      const read = (f) => fs.readFileSync(path.join(root, d, "device", f), "utf8").trim();
      if (read("vendor") !== "0x1002") continue;
      all.push({ name: "AMD graphics", memory: Number(read("mem_info_vram_total")) });
    }
  } catch {}
  return all.sort((a, b) => b.memory - a.memory)[0] || null;
}

const CARDS = "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}";

async function card() {
  if (mac) return null;
  const got = nvidia(await run("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]));
  if (got) return got;
  const other = win ? registry(await run("reg", ["query", CARDS, "/s"])) : amd();
  // graphics built into the processor report a small slice of the computer's own memory
  return other && other.memory >= 3 * GB ? other : null;
}

// ollama of their own keeps its models in another place than mun's
const shelf = () => (local().status === "outside" ? process.env.OLLAMA_MODELS || path.join(os.homedir(), ".ollama") : home);

function free() {
  for (let d = shelf(); ; d = path.dirname(d)) {
    try {
      const s = fs.statfsSync(d);
      return s.bavail * s.bsize;
    } catch {
      if (d === path.dirname(d)) return 0;
    }
  }
}

let found = null;

async function look() {
  // tests pretend to be other computers
  if (process.env.MUN_COMPUTER) return JSON.parse(process.env.MUN_COMPUTER);
  const chip = mac ? (await run("sysctl", ["-n", "machdep.cpu.brand_string"])).trim() : "";
  return { memory: os.totalmem(), chip, shared: mac && process.arch === "arm64", card: await card() };
}

export async function computer() {
  found ||= look();
  const c = await found;
  return { disk: free(), ...c, spare: spare(c) };
}

// what a model can take with a browser and an editor still open
export function spare({ memory, card }) {
  const gb = memory / GB;
  return Math.max(Math.min(5, gb * 0.65), gb * 0.75 - 2, (card?.memory || 0) / GB - 1) * GB;
}
