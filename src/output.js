// errors land at the end of command output so keep the start and the end
const HEAD = 4000;
const TAIL = 12000;

// colors and progress bars mean nothing to a model
// node's test report spends six lines on every test that passed
export function plain(text) {
  return text
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
    .split("\n").map((l) => l.replace(/\r$/, "").split("\r").at(-1)).join("\n")
    .replace(/^( *)# Subtest: (.*)\n(?=\1(?:not )?ok \d+ - )/gm, "")
    .replace(/^( *)(ok \d+ .*)\n\1  ---\n\1  duration_ms: ([\d.]+)\n(?:\1  type: '\w+'\n)?\1  \.\.\.$/gm, (m, pad, head, ms) => `${pad}${head} (${Math.round(ms)} ms)`);
}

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
      return gone > 0 ? `${plain(head)}\n[mun cut ${gone} characters from the middle of this output]\n${plain(tail)}` : plain(head + tail);
    },
  };
}

export function ends(text) {
  const k = keeper();
  k.add(text);
  return k.text();
}
