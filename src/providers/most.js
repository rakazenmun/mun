const REPLY = 8e6;
const BODY = 32e6;

export const endless = (why = "The reply didn't end") => Object.assign(new Error(why), { code: "endless" });

export const declined = (why) => Object.assign(new Error(why || "The model declined"), { code: "declined", why: why || "" });

export async function bytes(res, why) {
  const parts = [];
  let size = 0;
  for await (const part of res.body || []) {
    if ((size += part.length) > BODY) throw endless(why);
    parts.push(part);
  }
  return Buffer.concat(parts);
}

export const whole = async (res, why) => new TextDecoder().decode(await bytes(res, why));

export async function* lines(res, tail = true) {
  let buf = "";
  for await (const part of res.body.pipeThrough(new TextDecoderStream())) {
    buf += part;
    if (buf.length > BODY) throw endless();
    if (!part.includes("\n")) continue;
    const all = buf.split(/\r?\n/);
    buf = all.pop();
    yield* all;
  }
  if (buf && tail) yield buf;
}

export function meter() {
  let size = 0;
  return (n) => {
    if ((size += n) > REPLY) throw endless();
  };
}

const LOOK = 400;
const BACK = 12000;

function turns(s, most, times) {
  for (let p = 1; p * times <= s.length && p <= 1500; p++) {
    const need = Math.max(most, p * times);
    if (need > s.length) return 0;
    let i = s.length - 1;
    while (i >= s.length - need + p && s[i] === s[i - p]) i--;
    if (i < s.length - need + p) return p;
  }
  return 0;
}

export function once(s) {
  const p = turns(s, 0, 3);
  while (p && s.slice(-2 * p, -p) === s.slice(-p)) s = s.slice(0, -p);
  return s;
}

export function circles(kind) {
  let s = "";
  let fresh = 0;
  return (more) => {
    s = (s + more).slice(-BACK);
    if ((fresh += more.length) < LOOK) return 0;
    fresh = 0;
    if (kind !== "thinking") return turns(s, kind === "call" ? 6000 : 2000, 8);
    const last = s.slice(-90);
    return turns(s, 600, 4) || (s.split(last).length > 5 ? last.length : 0);
  };
}
