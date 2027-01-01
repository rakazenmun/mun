import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { holder, leave as go, opened } from "../log.js";
import { need, short } from "../parts.js";

const home = path.resolve(process.env.MUN_HOME || path.join(os.homedir(), ".mun"));
const turn = path.join(home, "opening");
const agent = new http.Agent({ keepAlive: false });
export const wait = (ms) => new Promise((done) => setTimeout(done, ms));

async function alone(fn) {
  for (const end = Date.now() + 30000; ; ) {
    try {
      fs.mkdirSync(turn);
      break;
    } catch (err) {
      // no room for the lock is no reason not to open
      if (!["EEXIST", "EPERM", "EBUSY"].includes(err.code)) return fn();
      if (Date.now() > end) throw err;
      if (Date.now() - (fs.statSync(turn, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 15000) fs.rmSync(turn, { recursive: true, force: true });
      await wait(50);
    }
  }
  try {
    return fn();
  } finally {
    try {
      fs.rmSync(turn, { recursive: true, force: true });
    } catch {}
  }
}

// two muns that started in the same second both opened, and each wrote over what the other saved
export const claim = (app = false) => alone(() => !holder() && (opened("", app), true));

const names = { ANTHROPIC_API_KEY: ["anthropic", "Anthropic"], OPENAI_API_KEY: ["openai", "OpenAI"], GEMINI_API_KEY: ["gemini", "Gemini"], OPENROUTER_API_KEY: ["openrouter", "OpenRouter"] };

let mine = null;

async function own(version) {
  if (short()) throw new Error(need);
  const store = await import("../store.js");
  const { start } = await import("../server.js");
  const jobs = await import("./serve.js");
  const crew = await import("./crew.js");
  const work = () => jobs.busy() || crew.busy();
  const busy = () => work() || crew.held();
  for (const [name, [provider, label]] of Object.entries(names)) {
    const secret = process.env[name]?.trim();
    if (secret) store.lend({ id: `env${provider}`, provider, label: `${label} from ${name}`, secret });
  }
  for (const s of ["SIGINT", "SIGTERM"]) process.removeAllListeners(s);
  const server = await start({ port: 0, quiet: true });
  return (mine = { port: server.address().port, token: server.token, busy, work, held: crew.held, version });
}

export async function reach(version) {
  const first = await alone(() => !holder() && (opened(`mun ${version} in a terminal, on ${process.platform} ${process.arch}`, false, true), true));
  if (first) return own(version);
  for (const from = Date.now(); ; ) {
    const x = holder();
    if (!x) return reach(version);
    if (x.away) throw new Error(`mun is open on ${x.away} with this same folder. Close it there first.`);
    if (x.port && (await hold(x))) return { port: x.port, token: x.token };
    if (x.port && Date.now() - from > 10000) throw new Error("mun is open but doesn't answer. Close it and try again.");
    if (!x.port && Date.now() - x.at > 30000) throw new Error("The mun that's open is too old to take jobs from a terminal. Update it, or close it and try again.");
    await wait(200);
  }
}

function send(door, method, url, body, ms = 0) {
  return new Promise((done, fail) => {
    const req = http.request({ host: "127.0.0.1", port: door.port, method, path: url, agent, headers: { host: `localhost:${door.port}`, "x-mun-token": door.token, "content-type": "application/json" } }, done);
    req.on("error", fail);
    if (ms) {
      const late = setTimeout(() => req.destroy(new Error("No answer.")), ms);
      req.on("response", () => clearTimeout(late)).on("close", () => clearTimeout(late));
    }
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

// a mun in another terminal ends with its own job, and one that ended under this call lost what it asked for
const hold = (door) => send(door, "POST", "/api/term/hold", undefined, 5000).then((res) => {
  res.on("error", () => {}).resume();
  return true;
}, () => false);

async function* lines(res) {
  res.setEncoding("utf8");
  let buf = "";
  for await (const d of res) {
    const parts = (buf + d).split("\n");
    buf = parts.pop();
    yield* parts.filter(Boolean).map((l) => JSON.parse(l));
  }
}

export async function call(door, method, url, body) {
  const res = await send(door, method, url, body);
  let text = "";
  res.setEncoding("utf8");
  for await (const d of res) text += d;
  const out = JSON.parse(text);
  if (res.statusCode === 404 && out.error === "Not found.") throw new Error("The mun that's open is too old for this. Update it, or close it and try again.");
  if (res.statusCode !== 200) throw new Error(out.error);
  return out;
}

export async function follow(door, body, on, url = "/api/term") {
  const res = await send(door, "POST", url, body);
  if (res.statusCode !== 200) throw new Error("The mun that's open is too old for this. Update it, or close it and try again.");
  let end = null;
  try {
    for await (const x of lines(res)) {
      if (x.type === "end") end = x;
      on(x);
    }
  } catch (err) {
    if (!err.code || (!end && err.code !== "ECONNRESET")) throw err;
  }
  return end;
}

async function empty(busy, now, say = (t) => console.error(t)) {
  const from = Date.now();
  for (let told = false; busy(); await wait(50)) {
    if (told || (!now?.() && Date.now() - from < 1000)) continue;
    told = true;
    say("Another terminal's job runs inside this one, so it stays open until that's done. Ctrl+C stops both.");
  }
}

export const others = () => mine && empty(mine.held);

export async function leave(door, code, say) {
  if (door?.busy) await empty(door.busy, door.work, say);
  quit(door, code);
}

export function quit(door, code) {
  door?.busy ? go(code) : process.exit(code);
}
