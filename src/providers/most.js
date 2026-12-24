const REPLY = 8e6;
const BODY = 32e6;

export const endless = (why = "The reply didn't end") => Object.assign(new Error(why), { code: "endless" });

export async function whole(res, why) {
  const parts = [];
  let size = 0;
  for await (const part of res.body || []) {
    if ((size += part.length) > BODY) throw endless(why);
    parts.push(part);
  }
  return new TextDecoder().decode(Buffer.concat(parts));
}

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
