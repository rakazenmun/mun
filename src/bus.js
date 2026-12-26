import { EventEmitter } from "node:events";
import * as store from "./store.js";
import { viewer } from "./viewer.js";

export const bus = new EventEmitter();
bus.setMaxListeners(100);

export function send(payload) {
  bus.emit("out", payload);
}

export const tellProjects = () => send({ op: "projects", projects: store.listProjects(), project: store.current(), by: viewer().tab });

export function cleaner() {
  const list = store.secrets().filter((s) => s && s.length > 6);
  return (text) => list.reduce((out, s) => (out.includes(s) ? out.split(s).join("[key hidden]") : out), String(text ?? ""));
}

export const clean = (text) => cleaner()(text);
