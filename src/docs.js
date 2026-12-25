import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

export const kinds = { ".pdf": "application/pdf", ".docx": "docx", ".pptx": "pptx", ".xlsx": "xlsx" };

export const isDoc = (name) => !!kinds[path.extname(name).toLowerCase()];

function unzip(buf) {
  const out = {};
  let left = 1e8;
  let end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error("This file is damaged.");
  let at = buf.readUInt32LE(end + 16);
  const count = buf.readUInt16LE(end + 10);
  for (let i = 0; i < count; i++) {
    const how = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const extra = buf.readUInt16LE(at + 30);
    const note = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString("utf8", at + 46, at + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    out[name] = () => {
      try {
        const data = how === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: left }) : raw;
        left -= data.length;
        return data.toString("utf8");
      } catch (err) {
        throw /^(ERR_BUFFER_TOO_LARGE|ERR_OUT_OF_RANGE)$/.test(err.code) ? new Error("This file is over 100 MB when it's unpacked, so mun didn't read it.") : err;
      }
    };
    at += 46 + nameLen + extra + note;
  }
  return out;
}

const decode = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(x?)([\da-f]+);/gi, (m, x, n) => (parseInt(n, x ? 16 : 10) <= 0x10ffff ? String.fromCodePoint(parseInt(n, x ? 16 : 10)) : m)).replace(/&amp;/g, "&");
const order = (a, b) => Number(a.match(/(\d+)\.xml$/)?.[1] || 0) - Number(b.match(/(\d+)\.xml$/)?.[1] || 0);

function word(zip) {
  return decode(zip["word/document.xml"]().replace(/<w:tab\/>/g, "\t").replace(/<w:br\/>|<\/w:p>/g, "\n").replace(/<[^>]+>/g, "")).replace(/\n{3,}/g, "\n\n").trim();
}

function slides(zip) {
  return Object.keys(zip).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort(order).map((n, i) => {
    const text = [...zip[n]().matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)].map((p) => decode([...p[1].matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((t) => t[1]).join(""))).filter(Boolean);
    return `Slide ${i + 1}\n${text.join("\n")}`;
  }).join("\n\n");
}

const column = (letters) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

function sheets(zip) {
  const shared = zip["xl/sharedStrings.xml"] ? [...zip["xl/sharedStrings.xml"]().matchAll(/<si\s*\/>|<si>([\s\S]*?)<\/si>/g)].map((m) => decode([...(m[1] || "").matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((t) => t[1]).join(""))) : [];
  return Object.keys(zip).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort(order).map((n, i) => {
    const rows = [...zip[n]().matchAll(/<row[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)].map((row) => {
      const cells = [];
      for (const [, attrs, body = ""] of (row[1] || "").matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const v = body.match(/<v>([^<]*)<\/v>/)?.[1] ?? body.match(/<t[^>]*>([^<]*)<\/t>/)?.[1] ?? "";
        const at = /\br="([A-Z]{1,3})\d+"/.exec(attrs)?.[1];
        cells[at ? Math.min(column(at), cells.length + 50) : cells.length] = /t="s"/.test(attrs) ? shared[Number(v)] ?? "" : decode(v);
      }
      return cells.join("\t");
    });
    return `Sheet ${i + 1}\n${rows.join("\n")}`;
  }).join("\n\n");
}

export async function text(file, buf = fs.readFileSync(file)) {
  const ext = path.extname(file).toLowerCase();
  if (ext === ".pdf") {
    if (!globalThis.Iterator) throw new Error("Reading a PDF needs Node 22 or newer. Update Node or use the mun app.");
    const { extractText } = await import("unpdf");
    const { text: pages } = await extractText(new Uint8Array(buf), { mergePages: false });
    const out = pages.map((p, i) => `Page ${i + 1}\n${p.trim()}`).join("\n\n");
    return out.replace(/Page \d+\n/g, "").trim() ? out : "This PDF has no text in it. It may be scanned pages.";
  }
  const zip = unzip(buf);
  if (ext === ".docx") return word(zip);
  if (ext === ".pptx") return slides(zip);
  return sheets(zip);
}
