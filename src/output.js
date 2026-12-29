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
    last(n) {
      return plain((head + tail).slice(-n));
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

const passed = /^\s*(ok \d+ |# Subtest: |[✔✓√] |PASS\b)|\bPASSED\b|\.\.\. ok$|^\s*(async )?[\w.<>$][\w.<>$ ]*\((node:|\S*[\\/]node_modules[\\/])/;
const none = /\b(fail\w*|errors?|cancelled)\W{0,3}0\b|\b0 (fail|error)/i;
const loud = /^\s*not ok |[✖✗✘]|\bFAIL|Error\b|\berror[:[ ]|ERR!|assert|panic|Traceback|^E {2,}/;
const hint = /\b(fail\w*|errors?|exception|fatal|expected|unexpected|undefined|cannot|can't|not found|denied|timed? ?out)\b/i;

export function shrink(text, most) {
  const lines = plain(text).split("\n").filter((l) => l.trim() && !passed.test(l)).map((l) => (l.length > 300 ? `${l.slice(0, 300)}…` : l));
  if (lines.join("\n").length <= most) return lines.join("\n");
  const keep = new Set();
  let left = most;
  const add = (i) => {
    if (!lines[i] || keep.has(i)) return true;
    const cost = lines[i].length + (keep.has(i - 1) || keep.has(i + 1) ? 1 : 40);
    if (cost > left) return false;
    left -= cost;
    return keep.add(i);
  };
  for (let i = lines.length - 1; left > most * 0.75 && add(i); i--);
  for (const kind of [loud, hint]) {
    const at = lines.flatMap((l, i) => (kind.test(l) && !none.test(l) ? [i] : []));
    for (const i of at) for (let n = -2; n <= 12; n++) if (!add(i + n)) break;
  }
  for (let i = lines.length - 1; i >= 0 && add(i); i--);
  const out = [];
  let last = -1;
  for (const i of [...keep].sort((a, b) => a - b)) {
    if (i > last + 1) out.push(`[mun left out ${i - last - 1} line${i - last === 2 ? "" : "s"}]`);
    out.push(lines[i]);
    last = i;
  }
  return out.join("\n");
}

// a message can't start a new [chat] line by itself
export const indent = (text, pad = "  ") => String(text).replace(/\r\n?|\n|\u2028|\u2029/g, "\n" + pad);

export const untold = (text) => String(text).replace(/(\S)[ \t]*\[mun\](?=\s|$)/g, "$1");

// where an agent starts writing a message or a test result that never came
export function madeUp(text) {
  for (const m of text.matchAll(/^\[(?:chat\] .{1,80}? to you:|test\] `|mun\] )/gm)) if (text.slice(0, m.index).split("```").length % 2) return m.index;
  return -1;
}

// node says the same values twice for a failed check, once as a comparison and once in full
function lean(text) {
  return text
    .replace(/^( +)---\n[\s\S]*?\n\1\.\.\.$/gm, (all, pad) => {
      const parts = all.split(new RegExp(`\\n(?=${pad}\\S)`));
      const both = /actual - expected|^ +[+-] /m.test(parts.find((x) => /^ +error:/.test(x)) || "");
      return parts.filter((x) => !/^ +(?:duration_ms|type|failureType|location|operator)\b|^ +(?:code: 'ERR_(?:ASSERTION|TEST_FAILURE)'|name: 'AssertionError')\s*$/.test(x) && !(both && /^ +(?:expected|actual):/.test(x))).join("\n");
    })
    .replace(/^# (?:suites|cancelled|skipped|todo) 0$|^# duration_ms .*$|^TAP version \d+$|^1\.\.\d+$/gm, "");
}

// what an agent needs to see from a failed test
export const gist = (text) => shrink(lean(plain(text)), 3000);

const down = /^\s*not ok \d+ - (.+?)(?: # .*)?$|^FAILED (\S+)|^\s*[✖✗✘✕×] (.+?)(?: \(?[\d.]+ ?m?s\)?)?$|^\s*--- FAIL: (\S+)|^test (\S+) \.\.\. FAILED$/gm;

export const failing = (text) => [...new Set([...plain(text).matchAll(down)].map((m) => m.slice(1).find(Boolean).trim().slice(0, 120)))];

// the same failure reads the same with other times, line numbers and temp folders
export function alike(text) {
  return gist(text)
    .replace(/\d{4}-\d\d-\d\d[T ]\d\d:\d\d\S*|\b\d\d:\d\d:\d\d\b/g, "")
    .replace(/\b\d+(?:\.\d+)? ?(?:ms|s|secs?|seconds|m)\b|duration_ms:? [\d.]+/g, "")
    .replace(/0x[\da-f]+/gi, "")
    .replace(/[\\/](?:tmp|temp|T)[\\/][^\s'":)]+/gi, "")
    .replace(/:\d+(?::\d+)?\b|\bline \d+/g, "")
    .split("\n").map((l) => l.trim()).filter(Boolean).sort().join("\n");
}

export function teller(show, out) {
  let timer;
  return {
    more: () => show && (timer ||= setTimeout(() => ((timer = 0), show(out.last(12000))), 400)),
    end: () => clearTimeout(timer),
  };
}
