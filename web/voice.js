import { app, api, headers } from "./state.js";
import { $, esc, gbs } from "./text.js";
import { main, say, sheet, toast } from "./draw.js";
import { openSheet, closeSheet } from "./sheet.js";
import { fit, hideMention } from "./composer.js";
import { add, spot } from "./drafts.js";
import { hush } from "./sound.js";
import { hint } from "./input/keys.js";
import { touch } from "./phone.js";

const shape = `<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="2.5" width="6" height="9.5" rx="3"/><path d="M4 9.5a6 6 0 0 0 12 0M10 15.5v2.5"/></svg>`;
const name = () => `Type by voice${window.mun ? ` (${hint("voice")})` : ""}`;
export const mic = () => (app.voice?.can ? `<button type="button" class="clip mic" data-voice="mic" title="${esc(name())}" aria-label="Type by voice">${shape}</button>` : "");

const DEAF = 3000;
let now = null;
const form = () => $(".composer form", main);

// words
function join(v, text) {
  const gap = text && v.before && !/\s$/.test(v.before) ? " " : "";
  const tail = text && v.after && !/^\s/.test(v.after) ? " " : "";
  return [v.before + gap + text, tail + v.after];
}

// a message that didn't go out comes back in front of the words
function around(v, now) {
  const at = now.lastIndexOf(v.box);
  if (now === v.box || at < 0) return;
  v.before = now.slice(0, at) + v.before;
  v.after += now.slice(at + v.box.length);
}

function put(v, text) {
  const box = form()?.text;
  if (!box || spot() !== v.at) return;
  around(v, box.value);
  v.text = text;
  const [start, end] = join(v, text);
  v.box = start + end;
  if (box.value === v.box) return;
  box.value = v.box;
  const at = start.length;
  if (document.activeElement === box) box.setSelectionRange(at, at);
  box.dispatchEvent(new Event("input", { bubbles: true }));
  hideMention(box.form);
  box.scrollTop = box.scrollHeight;
}

const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

function strip(v) {
  if (v.ending) return "Writing the last words…";
  if (v.deaf) return "No sound from the microphone. Is it muted?";
  return v.id ? "Listening" : "Starting the microphone…";
}

// a redraw makes a new form, so this puts everything back on it
function paint(v) {
  const f = form();
  if (!f || spot() !== v.at) return leave(v);
  v.to = f.to?.value;
  let row = $(".voice", f);
  if (!row) {
    f.insertAdjacentHTML("afterbegin", `<div class="voice"><span class="voice-bars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span><span class="voice-line" role="status"></span><span class="voice-time"></span><button type="button" class="btn small" data-voice="cancel">Cancel</button><button type="button" class="btn blue small" data-voice="done">Done</button></div>`);
    row = $(".voice", f);
    f.classList.add("hears");
    f.text.readOnly = true;
    $(".send", f).disabled = true;
    if (v.text) put(v, v.text);
  }
  const line = $(".voice-line", row);
  if (line.textContent !== strip(v)) line.textContent = strip(v);
  $(".voice-time", row).textContent = v.since && !v.ending ? clock(Date.now() - v.since) : "";
  $('[data-voice="done"]', row).disabled = !v.id || v.ending;
  row.classList.toggle("off", !v.id || v.ending || v.deaf);
  row.style.setProperty("--loud", v.loud.toFixed(2));
  $(".mic", f)?.classList.toggle("on", !v.ending);
}

function finish(v) {
  if (now === v) now = null;
  clearInterval(v.timer);
  quiet(v);
  const f = form();
  if (!f?.classList.contains("hears")) return;
  $(".voice", f)?.remove();
  f.classList.remove("hears");
  f.text.readOnly = false;
  $(".send", f).disabled = false;
  $(".mic", f)?.classList.remove("on");
  fit(f.text);
}

// the last words still go in the box you left, not in the one you're at now
async function leave(v) {
  finish(v);
  if (!v.id) return;
  const { text } = await last(v).catch(() => v);
  if (text && text !== v.text) add(v.at, v.box, join(v, text).join(""), v.to);
}

function quiet(v) {
  v.stream?.getTracks().forEach((t) => (t.onended = null, t.stop()));
  v.stream = null;
  if (v.ctx && v.ctx.state !== "closed") v.ctx.close().catch(() => {});
}

// sound
const mac = /^Mac/.test(navigator.platform);
const win = /^Win/.test(navigator.platform);

function why(err) {
  if (!navigator.mediaDevices?.getUserMedia) return "This browser can't use a microphone here.";
  if (err.name === "NotFoundError" || err.name === "OverconstrainedError") return "mun can't find a microphone. Plug one in and try again.";
  if (err.name === "NotAllowedError") {
    if (!window.mun) return "This browser won't let mun use the microphone. Allow it in the settings for this site.";
    if (mac) return "mun isn't allowed to use the microphone. Turn it on in System Settings, Privacy & Security, Microphone, then open mun again.";
    if (win) return "mun isn't allowed to use the microphone. Turn it on in Settings, Privacy & security, Microphone.";
    return "mun isn't allowed to use the microphone.";
  }
  if (err.name === "NotReadableError" || err.name === "AbortError") return "The microphone didn't start. Another app may be using it.";
  return err.message;
}

async function hook(v, rate) {
  v.ctx = new AudioContext(rate ? { sampleRate: rate } : {});
  const from = v.ctx.createMediaStreamSource(v.stream);
  await v.ctx.audioWorklet.addModule("ear.js");
  v.node = new AudioWorkletNode(v.ctx, "ear", { numberOfOutputs: 0, channelCount: 1, channelCountMode: "explicit" });
  from.connect(v.node);
  if (v.ctx.state === "suspended") await v.ctx.resume();
}

async function open(v) {
  v.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  if (now !== v) return quiet(v);
  // firefox can't listen at another speed than the microphone's own
  await hook(v, 16000).catch((err) => {
    if (now !== v) throw err;
    v.ctx?.close().catch(() => {});
    return hook(v);
  });
  if (now !== v) return quiet(v);
  v.stream.getTracks().forEach((t) => (t.onended = () => done("The microphone stopped.")));
  v.since = v.heard = Date.now();
  v.node.port.onmessage = ({ data }) => {
    if (!data) return v.flushed();
    let top = 0;
    for (const x of data) top = Math.max(top, Math.abs(x));
    if (top > 40) v.heard = Date.now();
    v.deaf = Date.now() - v.heard > DEAF;
    v.loud = Math.min(1, Math.sqrt(top / 32768) * 1.3);
    v.parts.push(data);
    push(v);
  };
  const { id } = await api("POST", "/api/voice", { rate: v.ctx.sampleRate });
  v.id = id;
  if (now !== v) return drop(v);
  say("Listening");
  push(v);
}

const last = (v) => (v.last ??= (async () => {
  while (v.sending || v.parts.length) await (v.sending || push(v));
  return api("POST", `/api/voice/${v.id}/end`);
})());
const drop = (v) => v.id && api("DELETE", `/api/voice/${v.id}`).catch(() => {});

function push(v) {
  if (!v.id || v.sending || !v.parts.length) return v.sending;
  const size = v.parts.reduce((n, p) => n + p.length, 0);
  const all = new Int16Array(size);
  let n = 0;
  for (const p of v.parts.splice(0)) all.set(p, n), n += p.length;
  v.sending = fetch(`/api/voice/${v.id}/hear`, { method: "POST", headers: { ...headers(), "content-type": "application/octet-stream" }, body: all, signal: AbortSignal.timeout(15000) })
    .then(async (res) => {
      const out = await res.json();
      if (!res.ok) throw new Error(out.error);
      if (now === v && !v.ending) put(v, out.text);
      if (out.full && now === v) done("That's 15 minutes, so mun stopped listening.");
    })
    .catch((err) => {
      if (now !== v) return;
      toast(lostText(err) + (v.text ? kept : ""));
      finish(v);
    })
    .finally(() => {
      v.sending = null;
      push(v);
    });
  return v.sending;
}

const kept = " What mun heard so far is in the box.";
const lostText = (err) => (["TypeError", "TimeoutError"].includes(err.name) ? "mun stopped answering." : err.message === "That recording is over." ? "The recording stopped." : err.message);

async function done(note) {
  const v = now;
  if (!v || v.ending) return;
  if (!v.id) return cancel();
  v.ending = true;
  paint(v);
  await new Promise((r) => setTimeout(r, note ? 0 : 200));
  await new Promise((r) => {
    v.flushed = r;
    v.node.port.postMessage(0);
    setTimeout(r, 500);
  });
  quiet(v);
  if (now !== v) return;
  try {
    const { text, error } = await last(v);
    if (now !== v) return;
    if (spot() !== v.at) return leave(v);
    put(v, text);
    note = error || note || (text ? "" : "mun didn't hear any words.");
    if (text && note) note += kept;
  } catch (err) {
    note = err.message + (v.text ? kept : "");
  }
  if (now !== v) return;
  finish(v);
  if (note) toast(note);
  else say(v.text);
  form()?.text.focus();
}

function cancel() {
  const v = now;
  if (!v) return;
  const box = form()?.text;
  if (box && spot() === v.at) {
    around(v, box.value);
    box.value = v.before + v.picked + v.after;
  }
  finish(v);
  drop(v);
  box?.dispatchEvent(new Event("input", { bubbles: true }));
  box?.focus();
}

export async function talk() {
  if (now) return done();
  if (!app.voice.ready) return setup();
  const box = form()?.text;
  if (!box || box.disabled) return;
  const at = document.activeElement === box ? [box.selectionStart, box.selectionEnd] : [box.value.length, box.value.length];
  const v = (now = { at: spot(), box: box.value, before: box.value.slice(0, at[0]), picked: box.value.slice(...at), after: box.value.slice(at[1]), text: "", parts: [], loud: 0 });
  hush();
  paint(v);
  v.timer = setInterval(() => paint(v), 100);
  try {
    await open(v);
  } catch (err) {
    if (now !== v) return;
    finish(v);
    toast(why(err));
  }
}

export const canTalk = () => !!form()?.text && !!app.voice?.can;

// setup
const place = () => (app.device ? `on ${app.host}` : "on this computer");

function bar() {
  const v = app.voice;
  const words = { downloading: v.lost ? "Can't reach the download. Trying again…" : `${gbs(v.done)} of ${gbs(v.total)}`, unpacking: "Unpacking…" }[v.status];
  return `<div class="meter ${v.status === "unpacking" ? "busy" : ""}"><span style="width:${v.status === "unpacking" ? 30 : Math.round((v.done / v.total) * 100)}%"></span></div><span class="muted">${words}</span>`;
}

const going = () => ["downloading", "unpacking"].includes(app.voice.status);

function setupHtml() {
  const v = app.voice;
  if (going()) return `<div class="voice-get">${bar()}</div><div class="actions"><button class="btn" data-voice="stop">Stop Download</button><button class="btn blue" data-act="close">Close</button></div>`;
  return `${v.error ? `<div class="err" role="alert">${esc(v.error)}</div>` : ""}<div class="actions"><button class="btn" data-act="close">Cancel</button><button class="btn blue" data-voice="get">Download ${gbs(v.size)}</button></div>`;
}

function setup() {
  openSheet(`<h2>Type by Voice</h2><p>Talk, and your words show up in the message box. You can change them before you send.</p>
    <p>This needs a one-time download of ${gbs(app.voice.size)}, and takes ${gbs(app.voice.full)} ${app.device ? `on ${esc(app.host)}` : "of disk space"}. It understands English. Your voice stays ${esc(place())}, and mun doesn't keep recordings.</p>
    <p>The model is <a class="link" href="https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2" target="_blank" rel="noopener">Parakeet</a> by NVIDIA (CC BY 4.0), and sherpa-onnx runs it.</p>
    <div id="voice-setup">${setupHtml()}</div>`);
}

export function voiceHtml() {
  if (!app.voice?.can) return "";
  return `<section class="group"><div class="group-head"><h2>Voice</h2></div><div class="list" id="voice">${rowHtml()}</div></section>`;
}

function rowHtml() {
  const v = app.voice;
  if (going()) return `<div class="row"><div class="grow voice-get">${bar()}</div><button class="btn small" data-voice="stop">Stop</button></div>`;
  if (v.ready) return `<div class="row"><span class="grow">Type by voice<span class="muted"> · Press the microphone next to a message${touch.matches ? "" : `, or ${esc(hint("voice"))}`}. Uses ${gbs(v.full)} of disk space.</span></span><button class="btn small" data-voice="remove" aria-label="Remove the speech model">Remove</button></div>`;
  return `<div class="row"><span class="grow">Type by voice<span class="muted"> · Runs ${esc(place())}, in English. A ${gbs(v.size)} download.</span>${v.error ? `<br><span class="bad">${esc(v.error)}</span>` : ""}</span><button class="btn small" data-voice="get" aria-label="Download the speech model">Download</button></div>`;
}

export function onVoice(v) {
  const was = app.voice;
  app.voice = v;
  const box = document.getElementById("voice-setup");
  const part = (el, html) => {
    const got = $(".voice-get", el);
    if (got && going() && was.status === v.status) got.innerHTML = bar();
    else el.innerHTML = html();
  };
  if (box && v.ready) closeSheet();
  else if (box) part(box, setupHtml);
  const row = document.getElementById("voice");
  if (row) part(row, rowHtml);
  if (v.ready && !was.ready) toast("Voice typing is ready. Press the microphone and talk.");
  if (v.error && v.error !== was.error && !box && !row) toast(v.error);
}

const acts = {
  mic: talk,
  done: () => done(),
  cancel,
  get: async () => onVoice((await api("POST", "/api/voice/get")).voice),
  stop: async () => onVoice((await api("DELETE", "/api/voice/get")).voice),
  remove: async () => confirm("Remove the speech model? You can download it again.") && onVoice((await api("DELETE", "/api/voice")).voice),
};

// a press would take the cursor out of the box, and on a phone the button then moves away under your finger
document.addEventListener("mousedown", (ev) => ev.target.closest(".mic") && ev.preventDefault());
document.addEventListener("click", (ev) => {
  const el = ev.target.closest("[data-voice]");
  if (el && !el.disabled) Promise.resolve(acts[el.dataset.voice]()).catch((err) => toast(err.message));
});

// while it listens enter and esc are about the recording, never about sending, an ask or the agent
document.addEventListener("keydown", (ev) => {
  if (!now || !sheet.hidden || ev.isComposing || !["Enter", "Escape"].includes(ev.key)) return;
  if (ev.target !== document.body && !ev.target.closest(".composer")) return;
  if (ev.target.matches("button") && ev.key === "Enter" && !ev.ctrlKey && !ev.metaKey) return;
  ev.preventDefault();
  ev.stopImmediatePropagation();
  if (ev.repeat) return;
  ev.key === "Enter" ? done() : cancel();
}, true);

addEventListener("pagehide", () => now && finish(now));
