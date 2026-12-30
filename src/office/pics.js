// what kind of picture it is and how big, read from its own bytes and never from its name

export function look(data) {
  const at = (n, s) => data.toString("latin1", n, n + s.length) === s;
  if (data.length < 30) return null;
  if (at(0, "\x89PNG\r\n\x1a\n")) return { ext: "png", type: "image/png", w: data.readUInt32BE(16), h: data.readUInt32BE(20) };
  if (at(0, "GIF8")) return { ext: "gif", type: "image/gif", w: data.readUInt16LE(6), h: data.readUInt16LE(8) };
  if (data[0] !== 0xff || data[1] !== 0xd8) return null;
  let turned = false;
  for (let i = 2; i + 9 < data.length && data[i] === 0xff; i += 2 + data.readUInt16BE(i + 2)) {
    const m = data[i + 1];
    if (m === 0xe1 && at(i + 4, "Exif\0\0")) turned = sideways(data.subarray(i + 10));
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) {
      const [h, w] = [data.readUInt16BE(i + 5), data.readUInt16BE(i + 7)];
      return { ext: "jpeg", type: "image/jpeg", w, h, turned };
    }
  }
  return null;
}

// a phone keeps a photo on its side and says so, which Office doesn't look at
function sideways(t) {
  try {
    const le = t.toString("latin1", 0, 2) === "II";
    const n16 = (o) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
    const first = le ? t.readUInt32LE(4) : t.readUInt32BE(4);
    for (let i = 0; i < n16(first); i++) if (n16(first + 2 + i * 12) === 0x112) return { 3: 180, 6: 90, 8: 270 }[n16(first + 10 + i * 12)] || 0;
  } catch {}
  return 0;
}

export function fit(pic, wide, tall) {
  const flat = pic.turned === 90 || pic.turned === 270;
  const [w, h] = flat ? [pic.h, pic.w] : [pic.w, pic.h];
  const k = Math.min(wide / (w || 1), tall / (h || 1));
  return { w: Math.round((w || 1) * k), h: Math.round((h || 1) * k), k };
}
