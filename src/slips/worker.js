import { parentPort } from "node:worker_threads";
import { check } from "./check.js";

const waiting = new Map();
let n = 0;

parentPort.on("message", async (m) => {
  if (m.answer !== undefined) {
    waiting.get(m.answer)(m.got);
    return waiting.delete(m.answer);
  }
  const look = (ask) =>
    new Promise((done) => {
      waiting.set(++n, done);
      parentPort.postMessage({ id: m.id, ask, n });
    });
  parentPort.postMessage({ id: m.id, done: await check(m.job, look).catch(() => ({ state: "unsure", list: [] })) });
});
