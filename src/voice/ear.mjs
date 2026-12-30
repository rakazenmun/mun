import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { cut } from "./cut.js";

const [lib, model] = process.argv.slice(2);
const engine = createRequire(import.meta.url)(path.join(lib, "index.js"));
const at = (name) => path.join(model, name);
const maker = engine.createOfflineRecognizer({
  featConfig: { sampleRate: 16000, featureDim: 80 },
  modelConfig: {
    transducer: { encoder: at("encoder.int8.onnx"), decoder: at("decoder.int8.onnx"), joiner: at("joiner.int8.onnx") },
    tokens: at("tokens.txt"),
    modelType: "nemo_transducer",
    modelingUnit: "bpe",
    bpeVocab: at("bpe.vocab"),
    numThreads: Math.min(4, Math.max(1, os.availableParallelism() - 1)),
    provider: "cpu",
    debug: 0,
  },
  decodingMethod: "modified_beam_search",
  hotwordsScore: 1.5,
});

const talks = new Map();
const say = (m) => process.connected && process.send(m);

// it hears "Yeah." or "Okay." in a second of silence, and nothing in four
function pad(x, rate) {
  if (x.length >= rate * 4) return x;
  const out = new Float32Array(rate * 4);
  out.set(x, Math.min(rate >> 1, out.length - x.length));
  return out;
}

async function write(t, x) {
  if (x.length < t.rate / 10) return "";
  const s = engine.createOfflineStream(maker, t.hints);
  engine.acceptWaveformOffline(s, { samples: pad(x, t.rate), sampleRate: t.rate });
  return JSON.parse(await engine.decodeOfflineStreamAsync(maker, s)).text.trim();
}

function take(t) {
  const x = new Float32Array(t.left.length + t.fresh.reduce((n, p) => n + p.length, 0));
  x.set(t.left);
  let n = t.left.length;
  for (const p of t.fresh.splice(0)) for (const v of p) x[n++] = v / 32768;
  t.left = x;
}

let busy = false;
let rest = 0;

// words that show while you talk are written again and again, so the processor gets as long off in between
async function turn() {
  if (busy) return;
  busy = true;
  for (let t; (t = [...talks.values()].find((t) => t.over || (t.fresh.length && Date.now() >= rest))); ) {
    const over = t.over;
    const began = Date.now();
    take(t);
    for (let n; (n = cut(t.left, t.rate)); ) {
      t.said.push(await write(t, t.left.slice(0, n)));
      t.left = t.left.slice(n);
    }
    const text = [...t.said, await write(t, t.left)].filter(Boolean).join(" ");
    if (over) talks.delete(t.id);
    if (over || talks.has(t.id)) say({ id: t.id, text, over });
    rest = Date.now() + Math.max(200, Date.now() - began);
  }
  busy = false;
}

const go = () => turn().catch((err) => {
  say({ bad: err.message });
  process.exit(1);
});

process.on("message", (m) => {
  if (m.open) return talks.set(m.open, { id: m.open, rate: m.rate, hints: m.hints, said: [], fresh: [], left: new Float32Array(0), over: false });
  const t = talks.get(m.id);
  if (!t) return;
  if (m.drop) return talks.delete(m.id);
  if (m.end) t.over = true;
  else t.fresh.push(new Int16Array(Uint8Array.from(m.pcm).buffer, 0, m.pcm.length >> 1));
  go();
});
process.on("disconnect", () => process.exit(0));
say({ ready: true });
