import fs from "node:fs";
import path from "node:path";
import * as store from "../store.js";
import { send } from "../bus.js";
import { disk } from "../errors.js";

function end(file, n) {
  const whole = fs.statSync(file, { throwIfNoEntry: false })?.size || 0;
  let size = 1e6;
  while (true) {
    const from = Math.max(0, whole - size);
    const list = chunk(file, from, whole - from).split("\n").slice(from ? 1 : 0).filter(Boolean);
    if (!from || list.length >= n) return list.slice(-n);
    size *= 4;
  }
}

function chunk(file, from, size) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const data = Buffer.alloc(size);
    return data.toString("utf8", 0, fs.readSync(fd, data, 0, size, from));
  } catch {
    return "";
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// the last line is half there if mun was killed while adding it
export function lines(file, n) {
  return store.rows(end(file, n).join("\n"));
}

export function events(file, n) {
  return [...new Map(lines(file, n).map((e) => [e.n, e])).values()].sort((a, b) => a.n - b.n);
}

export const LINES = 3000;
export const past = (r) => events(path.join(r.dir, "events.jsonl"), LINES);

export function append(r, name, data) {
  const file = path.join(r.dir, name);
  safe(() => fs.appendFileSync(file, JSON.stringify(data) + "\n"));
  const wrote = (r.wrote[name] = (r.wrote[name] || 0) + 1);
  if (wrote % 500 === 0) safe(() => store.thin(file, LINES));
}

export const keep = (r, name, data) => store.write(path.join(r.dir, name), JSON.stringify(data));
let warned = 0;
export function safe(fn) {
  try {
    fn();
  } catch (err) {
    if (!disk(err)) throw err;
    if (Date.now() - warned < 60000) return;
    warned = Date.now();
    send({ op: "toast", text: disk(err) });
  }
}

// every message kept the whole text of the last skill, which made this file megabytes long
const same = ["skills", "used"];
export const slim = (marks) => marks.map((m, i) => ({ ...m, ...Object.fromEntries(same.filter((k) => i && m[k] === marks[i - 1][k]).map((k) => [k, undefined])) }));

export function full(marks) {
  marks.forEach((m, i) => i && same.forEach((k) => k in m || (m[k] = marks[i - 1][k])));
  return marks;
}
