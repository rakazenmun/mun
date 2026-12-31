import { within } from "./tab.js";

const AHEAD = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const num = (n, low, high, or) => (Number.isFinite(Number(n)) && n !== null ? Math.min(high, Math.max(low, Number(n))) : or);
export const sized = (b) => ({ w: Math.round(num(b.w, 240, 2600, 1000)), h: Math.round(num(b.h, 160, 2400, 700)), dpr: num(b.dpr, 0.3, 2, 1), touch: b.touch === true, mobile: b.mobile === true });
export const alone = (p, work) => (p.queue = (p.queue || Promise.resolve()).then(work, work));

export function pack(meta, pic) {
  const text = Buffer.from(JSON.stringify(meta));
  const head = Buffer.alloc(8);
  head.writeUInt32BE(text.length, 0);
  head.writeUInt32BE(pic?.length || 0, 4);
  return Buffer.concat(pic ? [head, text, pic] : [head, text]);
}

export function push(p, v) {
  if (!p.last || p.held || v.sent === p.last.n || v.sent - v.ack >= AHEAD) return;
  v.sent = p.last.n;
  v.res.write(pack({ op: "frame", n: p.last.n, w: p.last.w, h: p.last.h }, p.last.pic));
}

export function frame(p, data) {
  p.fresh = Date.now();
  if (p.tab.lost || p.problem) return;
  p.last = { n: (p.last?.n || 0) + 1, w: p.w, h: p.h, pic: Buffer.from(data, "base64") };
  for (const v of p.views.values()) push(p, v);
}

export function hold(p, on) {
  clearTimeout(p.held);
  p.held = on ? setTimeout(hold, 2000, p, false) : 0;
  if (!on) for (const v of p.views.values()) push(p, v);
}

// a new size and someone opening the page can both want it on, and chrome refuses a second start
async function film(p, on) {
  if (!!p.films === on) return;
  p.films = on;
  await p.tab.send(...(on ? ["Page.startScreencast", { format: "jpeg", quality: 88, everyNthFrame: 1, maxWidth: 5200, maxHeight: 4800 }] : ["Page.stopScreencast"]));
}

// chrome's drawing can crash on a computer with no graphics card when the size changes while it films
export async function resize(p, size) {
  const { w, h, dpr, touch, mobile } = size;
  if (p.set === JSON.stringify(size)) return false;
  p.set = JSON.stringify(size);
  p.turn = null;
  Object.assign(p, size);
  Object.assign(p.tab, { width: w, height: h });
  const { on } = p;
  if (on) await film(p, false);
  p.tab.line.size?.(w, h);
  await p.tab.send("Emulation.setScrollbarsHidden", { hidden: true });
  await p.tab.send("Emulation.setTouchEmulationEnabled", { enabled: touch, ...(touch && { maxTouchPoints: 5 }) });
  await p.tab.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: dpr, mobile });
  await drawn(p);
  if (on && p.on) await film(p, true);
  if (p.on) still(p, 60);
  return true;
}

export function seat(p, res, name, state) {
  const v = { res, sent: 0, ack: 0 };
  p.views.get(name)?.res.end();
  p.views.set(name, v);
  clearTimeout(p.rest);
  res.writeHead(200, { "content-type": "application/octet-stream", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.write(pack(state));
  if (p.last) push(p, v);
  return v;
}

export function seen(p, b) {
  const v = p.views.get(String(b.v));
  if (!v || !(Number(b.ack) > v.ack)) return;
  v.ack = Number(b.ack);
  push(p, v);
}

export const drawn = async (p) => (await within(3000, p.tab.line.send("Runtime.evaluate", { expression: "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))", awaitPromise: true }).catch(() => {}))) !== within;

export async function cast(p, on) {
  if (p.on === on) return;
  p.on = on;
  if (!on) return film(p, false);
  await drawn(p);
  if (!p.on) return;
  await film(p, true);
  still(p);
}

function fits(p) {
  const { pic } = p.last || {};
  for (let i = 2; i < pic?.length; i += 2 + pic.readUInt16BE(i + 2)) {
    if (pic[i + 1] < 0xc0 || pic[i + 1] > 0xc2) continue;
    return Math.abs(pic.readUInt16BE(i + 7) - p.w * p.dpr) < 1 && Math.abs(pic.readUInt16BE(i + 5) - p.h * p.dpr) < 1;
  }
}

export async function still(p, ms = 250) {
  const since = Date.now();
  const turn = (p.turn = {});
  await sleep(ms);
  if (p.turn !== turn || p.shut || !p.on || p.dead || (p.fresh >= since && fits(p))) return;
  const { fresh } = p;
  const { data } = await alone(p, async () => (p.turn === turn && (await drawn(p)) ? p.tab.send("Page.captureScreenshot", { format: "jpeg", quality: 88 }) : {})).catch(() => ({}));
  if (data && (p.fresh === fresh || !fits(p)) && !p.shut) frame(p, data);
}

const buttons = ["left", "middle", "right"];

export async function act(p, e) {
  const { tab } = p;
  // a wide page on a phone is drawn smaller than it is
  if (p.mobile && (e.k === "down" || (e.k === "touch" && e.t === "start"))) p.zoom = await tab.run("() => visualViewport.scale");
  const zoom = (p.mobile && p.zoom) || 1;
  const at = { x: num(e.x, 0, p.w, 0) / zoom, y: num(e.y, 0, p.h, 0) / zoom };
  const modifiers = num(e.mods, 0, 15, 0);
  if (e.k === "move") return tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at, modifiers, buttons: num(e.held, 0, 7, 0), ...(e.held & 1 && { button: "left" }) });
  if (e.k === "down" || e.k === "up") return tab.send("Input.dispatchMouseEvent", { type: e.k === "down" ? "mousePressed" : "mouseReleased", ...at, modifiers, button: buttons[e.button] || "left", clickCount: num(e.n, 1, 3, 1) });
  if (e.k === "wheel") return tab.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...at, modifiers, deltaX: num(e.dx, -4000, 4000, 0), deltaY: num(e.dy, -4000, 4000, 0) });
  if (e.k === "touch") return tab.send("Input.dispatchTouchEvent", { type: { start: "touchStart", move: "touchMove", end: "touchEnd" }[e.t] || "touchCancel", touchPoints: ["start", "move"].includes(e.t) ? [at] : [] });
  if (e.k === "text") return tab.send("Input.insertText", { text: String(e.text || "").slice(0, 100000) });
  if (e.k === "key") return press(tab, e, modifiers);
  if (e.k === "back" || e.k === "forward") return tab.turn(e.k === "back" ? -1 : 1);
}

const edit = { a: "selectAll", z: "undo", y: "redo" };

function press(tab, e, modifiers) {
  const key = String(e.key || "").slice(0, 20);
  const text = e.down && !(modifiers & 6) ? (key === "Enter" ? "\r" : key === "Tab" ? "" : [...key].length === 1 ? key : "") : "";
  const command = e.down && modifiers & 6 && edit[key.toLowerCase()];
  const commands = command ? [command === "undo" && modifiers & 8 ? "redo" : command] : undefined;
  return tab.send("Input.dispatchKeyEvent", { type: e.down ? (text ? "keyDown" : "rawKeyDown") : "keyUp", key, code: String(e.code || "").slice(0, 30), windowsVirtualKeyCode: num(e.num, 0, 255, 0), modifiers, autoRepeat: e.again === true, ...(text && { text }), ...(commands && { commands }) });
}
