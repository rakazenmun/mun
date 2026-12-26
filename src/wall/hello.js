const BAD = "?";

export function name(b) {
  if (b[0] !== 22) return b.length ? undefined : null;
  if (b.length < 5) return null;
  const end = 5 + b.readUInt16BE(3);
  if (b.length < Math.min(end, 9)) return null;
  if (b[5] !== 1 || end < 9 || 9 + b.readUIntBE(6, 3) > end) return BAD;
  if (b.length < end) return null;
  try {
    let at = 9 + 34;
    at += 1 + b[at];
    at += 2 + b.readUInt16BE(at);
    at += 1 + b[at];
    if (at >= end) return "";
    const stop = at + 2 + b.readUInt16BE(at);
    for (at += 2; at < stop; at += 4 + b.readUInt16BE(at + 2)) {
      if (b.readUInt16BE(at)) continue;
      const long = b.readUInt16BE(at + 7);
      return b.toString("latin1", at + 9, at + 9 + long).toLowerCase().replace(/\.$/, "") || BAD;
    }
    return "";
  } catch {
    return BAD;
  }
}
