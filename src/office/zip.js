import zlib from "node:zlib";

const bad = () => new Error("This file is damaged.");

export function unzip(buf) {
  const out = {};
  let left = 1e8;
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw bad();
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
    let paid = 0;
    const bytes = () => {
      try {
        const data = how === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: paid || left }) : raw;
        if (!paid) left -= paid = data.length;
        return data;
      } catch (err) {
        throw /^(ERR_BUFFER_TOO_LARGE|ERR_OUT_OF_RANGE)$/.test(err.code) ? new Error("This file is over 100 MB when it's unpacked, so mun didn't read it.") : err;
      }
    };
    out[name] = Object.assign(() => bytes().toString("utf8"), { bytes });
    at += 46 + nameLen + extra + note;
  }
  return out;
}

// the same text gives the same bytes, so writing a file again unchanged leaves nothing to undo
const DAY = ((2026 - 1980) << 9) | (1 << 5) | 1;

export function zip(files) {
  const parts = [];
  const dir = [];
  let at = 0;
  for (const [name, body] of Object.entries(files)) {
    const data = Buffer.from(body);
    const label = Buffer.from(name);
    const packed = zlib.deflateRawSync(data);
    const how = packed.length < data.length ? 8 : 0;
    const raw = how ? packed : data;
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0);
    head.writeUInt16LE(0x800, 2);
    head.writeUInt16LE(how, 4);
    head.writeUInt16LE(DAY, 8);
    head.writeUInt32LE(zlib.crc32 ? zlib.crc32(data) : crc(data), 10);
    head.writeUInt32LE(raw.length, 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt16LE(label.length, 22);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(at, 10);
    const local = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), head, label, raw]);
    dir.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), head, rest.subarray(0, 14), label);
    parts.push(local);
    at += local.length;
  }
  const list = Buffer.concat(dir);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", "latin1");
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
}

let table;
function crc(data) {
  table ||= Int32Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
    return n;
  });
  let c = -1;
  for (const b of data) c = table[(c ^ b) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}
