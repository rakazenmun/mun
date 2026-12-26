import { EventEmitter } from "node:events";
import * as store from "./store.js";
import { viewer } from "./viewer.js";

export const bus = new EventEmitter();
bus.setMaxListeners(100);

export function send(payload) {
  bus.emit("out", payload);
}

export const tellProjects = () => send({ op: "projects", projects: store.listProjects(), project: store.current(), by: viewer().tab });

export function clean(text) {
  let out = String(text ?? "");
  for (const s of store.secrets()) if (s && s.length > 6) out = out.split(s).join("[key hidden]");
  return out;
}
