// errors land at the end of command output so keep the start and the end
const HEAD = 4000;
const TAIL = 12000;

export function keeper() {
  let head = "";
  let tail = "";
  let total = 0;
  return {
    add(d) {
      d = String(d);
      total += d.length;
      if (head.length < HEAD) {
        const n = HEAD - head.length;
        head += d.slice(0, n);
        d = d.slice(n);
      }
      tail = (tail + d).slice(-TAIL);
    },
    text() {
      const gone = total - head.length - tail.length;
      return gone > 0 ? `${head}\n[mun cut ${gone} characters from the middle of this output]\n${tail}` : head + tail;
    },
  };
}

export function ends(text) {
  const k = keeper();
  k.add(text);
  return k.text();
}
