import { parentPort } from "node:worker_threads";
import { zip } from "./zip.js";
import * as office from "./office.js";
import { draw } from "./html.js";

const buf = (d) => d && Buffer.from(d.buffer, d.byteOffset, d.length);
const loader = (pics) => (src) => buf(pics[src]) || null;

const jobs = {
  text: ({ file, data }) => office.text(file, data),
  made: ({ data }) => office.made(data),
  draw: ({ kind, data }) => draw(kind, data),
  make({ file, text, data, pics }) {
    const own = data ? office.media(data) : () => null;
    const load = loader(pics);
    return office.make(file, text, (src) => own(src) || load(src));
  },
  change({ file, data, old, now, all, pics }) {
    const { own, parts, files, ...got } = office.change(file, data, old, now, all);
    const load = loader(pics);
    if (got.next !== undefined) return { ...got, ...office.make(file, got.next, (src) => own(src) || load(src)) };
    if (!files) return got;
    const out = zip(Object.fromEntries(Object.entries(parts).filter(([name]) => !name.endsWith("/")).map(([name, part]) => [name, files[name] ?? part.bytes()])));
    return { ...got, data: out, notes: [], next: office.text(file, out) };
  },
};

parentPort.on("message", ({ id, how, job }) => {
  let out;
  try {
    out = { id, got: jobs[how]({ ...job, data: buf(job.data) }) };
  } catch (err) {
    out = { id, bad: err.message, odd: !/[.?]$/.test(err.message) };
  }
  parentPort.postMessage(out);
});
