import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";

const kinds = { ".docx": "Word", ".xlsx": "Excel", ".pptx": "PowerPoint" };
const older = { ".doc": ".docx", ".xls": ".xlsx", ".ppt": ".pptx" };
const end = (file) => path.extname(file).toLowerCase();
export const kindOf = (file) => kinds[end(file)];
export const newer = (file) => older[end(file)];
export const isDoc = (name) => end(name) === ".pdf" || !!kindOf(name);

// a file from outside can be made to take forever or eat all the memory, so it's opened in a place mun can close
const LIMIT = Number(process.env.MUN_DOC_LIMIT) || 20000;
const REST = 30000;
const queue = [];
let worker = null;
let now = null;
let rest = null;

function stop(why) {
  worker?.removeAllListeners();
  worker?.on("error", () => {});
  worker?.terminate();
  worker = null;
  if (now) finish(null, new Error(why));
}

function finish(got, err) {
  const job = now;
  now = null;
  clearTimeout(job.late);
  err ? job.no(err) : job.go(got);
  next();
}

function open() {
  worker = new Worker(new URL("./office/worker.js", import.meta.url), { env: {}, resourceLimits: { maxOldGenerationSizeMb: 1024 } });
  worker.on("message", (m) => now?.id === m.id && finish(m.got, m.bad && new Error(m.odd ? "This file is damaged, so mun couldn't open it." : m.bad)));
  worker.on("error", () => stop("This file is too big for mun to open."));
}

function next() {
  clearTimeout(rest);
  if (now) return;
  now = queue.shift() || null;
  if (!now) {
    worker?.unref();
    rest = setTimeout(() => !now && stop(), REST).unref();
    return;
  }
  if (!worker) open();
  worker.ref();
  now.late = setTimeout(() => stop("This file took too long to open, so mun stopped."), LIMIT);
  worker.postMessage({ id: now.id, how: now.how, job: now.job });
}

let count = 0;
const ask = (how, job) => new Promise((go, no) => {
  queue.push({ id: ++count, how, job, go, no });
  next();
});

// Office puts a file with a password in a wrapper of its own
const locked = (data) => data.toString("hex", 0, 8) === "d0cf11e0a1b11ae1" && data.includes(Buffer.from("EncryptedPackage", "utf16le"));
function shut(data) {
  if (locked(data)) throw new Error("This file has a password, so mun can't open it. Save a copy without one.");
}

// Word, Excel and LibreOffice leave a small file next to one they have open
export function held(file) {
  const [dir, name] = [path.dirname(file), path.basename(file)];
  return [...[0, 1, 2].map((n) => `~$${name.slice(n)}`), `.~lock.${name}#`].some((f) => fs.existsSync(path.join(dir, f)));
}

const bytes = (d) => d && Buffer.from(d.buffer, d.byteOffset, d.length);

export async function text(file, buf = fs.readFileSync(file)) {
  // agents save a CSV as .xlsx with a script and think it worked
  if (kindOf(file) && buf.length && !buf.includes(0) && buf.toString("latin1", 0, 2) !== "PK") throw new Error(`${path.basename(file)} has plain text in it, so ${kindOf(file)} can't open it. Make it again with write_file.`);
  shut(buf);
  if (end(file) !== ".pdf") return ask("text", { file: path.basename(file), data: buf });
  if (!globalThis.Iterator) throw new Error("Reading a PDF needs Node 22 or newer. Update Node or use the mun app.");
  const { extractText } = await import("unpdf");
  const { text: pages } = await extractText(new Uint8Array(buf), { mergePages: false });
  const out = pages.map((p, i) => `Page ${i + 1}\n${p.trim()}`).join("\n\n");
  return out.replace(/Page \d+\n/g, "").trim() ? out : "This PDF has no text in it. It may be scanned pages.";
}

export const made = (data) => ask("made", { data });
export async function draw(file, data) {
  shut(data);
  return ask("draw", { kind: kindOf(file), data });
}

// load gives a picture by the name the text has for it
const shown = (text, load) => Object.fromEntries([...text.matchAll(/!\[[^\]\n]*\]\(\s*<?([^)>\n]+?)>?(?:\s+"[^"\n]*")?\s*\)/g)].slice(0, 200).map((m) => m[1].trim()).map((src) => [src, load(src)]).filter(([, d]) => d));

export async function make(file, text, load, old) {
  const got = await ask("make", { file: path.basename(file), text, data: old, pics: shown(text, load) });
  return { ...got, data: bytes(got.data) };
}

export async function change(file, data, old, now, all, load) {
  const got = await ask("change", { file: path.basename(file), data, old, now, all, pics: shown(now, load) });
  return { ...got, data: bytes(got.data) };
}
