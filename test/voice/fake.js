import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { tar } from "../../src/procs.js";

// an engine in plain js that hears "Fix the login page" when there's sound and nothing in silence
const engine = `const fs = require("node:fs");
const path = require("node:path");
if (fs.existsSync(path.join(__dirname, "stuck"))) throw new Error("no such engine");
module.exports = {
  createOfflineRecognizer: (c) => {
    if (!fs.existsSync(c.modelConfig.tokens)) throw new Error("no tokens");
    return {};
  },
  createOfflineStream: (r, hints) => ({ hints }),
  acceptWaveformOffline: (s, { samples }) => (s.loud = samples.some((v) => Math.abs(v) > 0.01)),
  decodeOfflineStreamAsync: async (r, s) => {
    if (fs.existsSync(path.join(__dirname, "crash"))) process.exit(7);
    if (fs.existsSync(path.join(__dirname, "slow"))) await new Promise((r) => setTimeout(r, 1500));
    return JSON.stringify({ text: s.loud ? "Fix the login page" + (s.hints.startsWith("Ada/") ? ", Ada." : ".") : "" });
  },
};
`;

export async function fakeVoice(home) {
  const from = path.join(home, "from");
  fs.mkdirSync(path.join(from, "package"), { recursive: true });
  fs.mkdirSync(path.join(from, "words", "test_wavs"), { recursive: true });
  fs.writeFileSync(path.join(from, "package", "index.js"), engine);
  fs.writeFileSync(path.join(from, "words", "tokens.txt"), "a 0\n");
  fs.writeFileSync(path.join(from, "words", "weights"), crypto.randomBytes(2e6));
  const files = {};
  for (const [name, dir] of [["engine", "package"], ["model", "words"]]) {
    const file = path.join(home, `${name}.tgz`);
    execFileSync(tar(), ["-czf", file, "-C", from, dir]);
    files[name] = fs.readFileSync(file);
  }
  const seen = [];
  const state = { seen, files, cut: 0, slow: 0, down: false };
  const server = http.createServer((req, res) => {
    const name = req.url.slice(1);
    const data = files[name];
    seen.push([name, req.headers.range || ""]);
    if (state.down) return res.writeHead(404).end();
    const at = Number(/=(\d+)-/.exec(req.headers.range || "")?.[1] || 0);
    res.writeHead(at ? 206 : 200, { "content-length": data.length - at });
    if (state.slow && name === "model") return res.write(data.subarray(at, at + 1000));
    if (state.cut && name === "model") {
      state.cut--;
      return res.write(data.subarray(at, at + (data.length >> 2)), () => setTimeout(() => res.destroy(), 30));
    }
    res.end(data.subarray(at));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const sum = (d) => `sha256-${crypto.createHash("sha256").update(d).digest("base64")}`;
  state.parts = [["engine", "package"], ["model", "words"]].map(([id, inside]) => ({ id, dir: `${id}-1`, inside, url: `http://127.0.0.1:${server.address().port}/${id}`, size: files[id].length, full: 3e6, sum: sum(files[id]) }));
  state.file = path.join(home, "parts.json");
  fs.writeFileSync(state.file, JSON.stringify(state.parts));
  state.close = () => (server.closeAllConnections(), server.close());
  return state;
}

export function tone(sec, rate = 16000) {
  const x = Int16Array.from({ length: sec * rate }, (_, i) => Math.sin(i / 9) * 9000);
  return Buffer.from(x.buffer);
}
