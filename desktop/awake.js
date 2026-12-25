import { powerSaveBlocker } from "electron";
import { bus } from "../src/bus.js";

const REST = Number(process.env.MUN_REST_MS) || 600000;
const busy = new Set();
let id = null;
let timer = null;

function hold() {
  clearTimeout(timer);
  timer = null;
  id ??= powerSaveBlocker.start("prevent-app-suspension");
}

function drop() {
  powerSaveBlocker.stop(id);
  id = null;
}

export function awake() {
  bus.on("out", (p) => {
    if (!["agent", "removed"].includes(p.op)) return;
    if (p.op === "agent" && ["working", "limit"].includes(p.agent.status)) {
      busy.add(p.agent.id);
      return hold();
    }
    busy.delete(p.agentId || p.agent.id);
    if (id !== null && !busy.size) timer ??= setTimeout(drop, REST);
  });
}
