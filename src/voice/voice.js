import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { home as root } from "../store.js";
import { send } from "../bus.js";
import { log } from "../log.js";
import { disk } from "../errors.js";
import { get, has, placeOf } from "./get.js";
import { hints } from "./hints.js";
import { partsFor } from "./parts.js";

const home = path.join(root, "voice");
const parts = process.env.MUN_VOICE_PARTS ? JSON.parse(fs.readFileSync(process.env.MUN_VOICE_PARTS, "utf8")) : partsFor();
const REST = Number(process.env.MUN_VOICE_REST) || 120000;
const LOST = Number(process.env.MUN_VOICE_LOST) || 30000;
const MOST = 15 * 60;
const script = fileURLToPath(new URL("ear.mjs", import.meta.url));

const state = { status: "off", done: 0, total: 0, lost: false, error: "" };
const talks = new Map();
let going = null;
let ear = null;
let rest = null;

export const info = () => ({ ...state, can: !!parts, ready: has(home, parts), size: (parts || []).reduce((n, p) => n + p.size, 0), full: (parts || []).reduce((n, p) => n + p.full, 0) });

let told = 0;
function set(patch) {
  const same = patch.status === state.status && patch.lost === state.lost;
  if (!same && patch.status !== state.status) log(patch.status === "error" ? "error" : "local", `Voice: ${patch.error || patch.status}`);
  Object.assign(state, patch);
  if (same && Date.now() - told < 250) return;
  told = Date.now();
  send({ op: "voice", voice: info() });
}

export function start() {
  if (!parts) throw new Error("Voice typing doesn't run on this system yet.");
  if (going || has(home, parts)) return info();
  const stop = new AbortController();
  const mine = (going = { stop });
  set({ status: "downloading", done: 0, total: info().size, error: "", lost: false });
  mine.over = get(home, parts, (p) => going === mine && set({ error: "", ...p }), stop.signal)
    .then(() => going === mine && set({ status: "off", lost: false }))
    .catch((err) => going === mine && set({ status: "error", lost: false, error: disk(err) || err.message }))
    .finally(() => going === mine && (going = null));
  return info();
}

export async function cancel() {
  const was = going;
  going = null;
  was?.stop.abort();
  await was?.over;
  wipe();
  set({ status: "off", lost: false, error: "" });
  return info();
}

export async function remove() {
  const was = ear;
  hush();
  if (was) await new Promise((done) => (was.exitCode === null && was.signalCode === null ? was.once("exit", done) : done()));
  return cancel();
}

function wipe() {
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

function hush() {
  clearTimeout(rest);
  ear?.kill();
  ear = null;
}

function listen() {
  clearTimeout(rest);
  if (ear) return ear;
  const { PATH, HOME, SystemRoot, TEMP } = process.env;
  const env = Object.fromEntries(Object.entries({ PATH, HOME, SystemRoot, TEMP, ELECTRON_RUN_AS_NODE: process.versions.electron && "1" }).filter(([, v]) => v));
  const kid = fork(script, parts.map((p) => placeOf(home, p)), { env, execArgv: [], serialization: "advanced", stdio: ["ignore", "ignore", "pipe", "ipc"], windowsHide: true });
  let said = "";
  let bad = "";
  kid.stderr.on("data", (d) => (said = (said + d).slice(-2000)));
  kid.on("message", (m) => {
    if (m.bad) bad = m.bad;
    const t = talks.get(m.id);
    if (!t) return;
    t.text = m.text;
    if (m.over) finish(t);
  });
  const gone = (why) => {
    if (ear !== kid) return;
    ear = null;
    log("error", `Voice: it stopped, ${bad || /^\w*Error: .+/m.exec(said)?.[0] || why}`);
    for (const t of talks.values()) t.done({ text: t.text, error: (t.bad = "Voice typing stopped by surprise. Try again.") });
  };
  kid.on("error", (err) => gone(err.message));
  kid.on("exit", (code, signal) => gone(signal || `code ${code}`));
  return (ear = kid);
}

function finish(t, error) {
  talks.delete(t.id);
  clearTimeout(t.lost);
  t.done({ text: t.text, error });
  if (talks.size || !ear) return;
  clearTimeout(rest);
  rest = setTimeout(hush, REST);
  rest.unref();
}

const mine = (id, by) => {
  const t = talks.get(id);
  if (!t || t.by !== by) throw new Error("That recording is over.");
  if (t.bad) {
    finish(t);
    throw new Error(t.bad);
  }
  return t;
};

const alive = (t) => {
  clearTimeout(t.lost);
  t.lost = setTimeout(() => leave(t), LOST);
  t.lost.unref();
};

export function open({ rate, names }, by) {
  if (!has(home, parts)) throw new Error("Voice typing isn't set up yet.");
  if (!(rate >= 8000 && rate <= 192000)) throw new Error("mun can't use this microphone's sound.");
  const t = { id: crypto.randomBytes(8).toString("hex"), by, rate: Math.round(rate), size: 0, text: "" };
  t.over = new Promise((done) => (t.done = done));
  talks.set(t.id, t);
  listen().send({ open: t.id, rate: t.rate, hints: hints(names) });
  alive(t);
  return { id: t.id };
}

export function hear(id, pcm, by) {
  const t = mine(id, by);
  alive(t);
  t.size += pcm.length;
  if (t.size > MOST * t.rate * 2) return { text: t.text, full: true };
  ear.send({ id, pcm });
  return { text: t.text };
}

export async function end(id, by) {
  const t = mine(id, by);
  // a slow computer can need longer than that for what's left
  clearTimeout(t.lost);
  ear.send({ id, end: true });
  const said = await t.over;
  finish(t);
  return said;
}

function leave(t) {
  if (!t.bad) ear?.send({ id: t.id, drop: true });
  finish(t);
}

export const drop = (id, by) => (leave(mine(id, by)), {});
