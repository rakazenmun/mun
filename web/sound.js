import { app, agentById } from "./state.js";
import { toast } from "./draw.js";

const notes = [523.25, 587.33, 659.25, 783.99, 880, 1046.5];
const tunes = notes.flatMap((a) => notes.flatMap((b) => notes.map((c) => [a, b, c]))).filter(([a, b, c]) => a !== b && b !== c);
const AGAIN = 4000;

// each agent keeps its tune, and two agents never share one
function tuneOf(id) {
  const used = new Set();
  for (const a of [...app.agents.map((a) => a.id), id]) {
    let n = [...a].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % tunes.length;
    while (used.has(n)) n = (n + 1) % tunes.length;
    if (a === id) return tunes[n];
    used.add(n);
  }
}

function play(id) {
  const ctx = new AudioContext();
  const last = tuneOf(id).map((hz, i) => {
    const osc = new OscillatorNode(ctx, { type: "triangle", frequency: hz });
    const vol = new GainNode(ctx, { gain: 0 });
    const at = ctx.currentTime + 0.05 + i * 0.14;
    vol.gain.setValueAtTime(0, at);
    vol.gain.linearRampToValueAtTime(0.25, at + 0.012);
    vol.gain.exponentialRampToValueAtTime(0.001, at + 0.3);
    osc.connect(vol).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.32);
    return osc;
  }).at(-1);
  return new Promise((done) => {
    last.onended = done;
    if (ctx.state === "suspended") ctx.resume().catch(() => {}), setTimeout(done, 1000);
  }).finally(() => ctx.close());
}

let found;
const voices = () => (found ||= new Promise((done) => {
  const now = speechSynthesis.getVoices();
  if (now.length) return done(now);
  speechSynthesis.addEventListener("voiceschanged", () => done(speechSynthesis.getVoices()), { once: true });
  setTimeout(() => done([]), 1500);
}));

async function speak(text) {
  if (!(await voices()).length) return false;
  return new Promise((done) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en";
    u.onend = () => done(true);
    u.onerror = () => done(false);
    speechSynthesis.speak(u);
  });
}

const line = [];
const rang = new Map();
let on = false;
let answered = 0;
let moved = 0;
for (const ev of ["pointermove", "keydown"]) document.addEventListener(ev, () => (moved = Date.now()), { capture: true, passive: true });

const within = (at, ms) => document.hasFocus() && Date.now() - at < ms;

async function run() {
  on = true;
  await null;
  while (line.length) {
    const { id, text, still, show } = line.shift();
    if (still && !still()) continue;
    if (show) toast(show);
    const said = app.settings.sound === "name" && (await speak(text));
    if (!said && app.settings.sound !== "off") await play(id).catch(() => {});
  }
  on = false;
}

export function ring(id, name, what, still) {
  if (app.settings.sound === "off" || within(answered, AGAIN) || Date.now() - (rang.get(id) || 0) < AGAIN) return;
  rang.set(id, Date.now());
  line.push({ id, text: `${name.slice(0, 40)} ${what}`, still });
  if (!on) run();
}

export function hush() {
  line.length = 0;
  speechSynthesis.cancel();
}

export async function sample() {
  found = null;
  const mine = app.agents.slice(0, 5);
  const all = mine.length ? mine : [{ id: "ada", name: "Ada" }];
  line.splice(0, line.length, ...all.map((a) => ({ id: a.id, text: `${a.name.slice(0, 40)} needs your OK`, show: a.name })));
  if (app.settings.sound === "name" && !(await voices()).length) toast("This computer has no voice, so mun plays the tune."), line.forEach((x) => delete x.show);
  if (!on) run();
}

const words = { error: "hit an error", budget: "reached its budget" };

export function hear(p) {
  if (p.op === "answered") answered = Date.now();
  if (p.op === "request") {
    const { id, agentId, agent } = p.request;
    const lane = app.races.flatMap((r) => r.lanes).find((l) => l.id === agentId);
    ring(lane?.as || agentId, agent, "needs your OK", () => app.requests.some((r) => r.id === id));
  }
  if (p.op === "agent" && !p.agent.race && words[p.agent.status] && agentById(p.agent.id) && agentById(p.agent.id).status !== p.agent.status) ring(p.agent.id, p.agent.name, words[p.agent.status]);
  if (p.op === "chat" && p.msg.to === "user" && p.msg.from !== "user" && !p.msg.quiet && !within(moved, 60000)) {
    const a = app.agents.find((a) => a.name === p.msg.from && (a.project || "main") === (p.msg.project || "main")) || agentById(p.msg.about);
    if (a) ring(a.id, a.name, "wrote to you");
  }
}
