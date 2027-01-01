const broken = /exceed|too (?:large|big|many)|dimension|pixels|(?:could not|unable to|failed to) (?:process|decode|load|read|extract)|corrupt|invalid (?:image|pdf|file|document)|image_parse|password|encrypted|(?:not|isn't) (?:a )?valid|no pages|maximum of \d+|media.?type|unsupported|appears to be/i;
const crowd = /many-image|too many (?:images|pictures)|too much media|maximum of \d+ images/i;
const heavy = /request_too_large|(?:request|payload|body).{0,40}(?:too large|maximum size|size limit)/i;
const kinds = [
  { name: "picture", says: /image|picture/i, is: (b) => /^(?:image|image_url|input_image)$/.test(b?.type) || /^image\//.test(b?.inlineData?.mimeType) },
  { name: "PDF", says: /pdf|document|\bfile\b/i, is: (b) => /^(?:document|input_file)$/.test(b?.type) || b?.inlineData?.mimeType === "application/pdf" },
];

const parts = (x) => [x.content, x.parts].find(Array.isArray) || [];
const swap = (b, text) => (b.inlineData ? { text } : { type: b.type.startsWith("input_") ? "input_text" : "text", text });
const MOST = 10;
const SPACE = 15e6;

// one out for each refusal made every new screenshot cost a refused call and the whole chat again at full price
function thin(history, size) {
  const spots = history.flatMap((x) => (x.images?.length
    ? [{ n: x.images.length, size: x.images.join("").length, drop: (text) => (delete x.images, (x.content = `${x.content}\n${text}`)) }]
    : parts(x).flatMap((b, i, list) => (kinds.some((k) => k.is(b)) ? [{ n: 1, size: JSON.stringify(b).length, drop: (text) => (list[i] = swap(b, text)) }] : []))));
  let [n, sum, gone] = [0, 0, 0];
  for (const s of spots.reverse()) {
    n += s.n;
    sum += s.size;
    if (n <= MOST && (!size || sum <= SPACE)) continue;
    s.drop("[mun] An old picture or PDF was here. There were too many in the chat, so mun took it out. Ask the user to send it again if you need it.");
    gone++;
  }
  return gone > 0;
}

// one picture or PDF a company refuses stays in the chat, and every message after it failed too
export function refused(err, history, sent) {
  const why = String(err.error?.error?.message || err.error?.message || err.message || "");
  const big = err.status === 413 || heavy.test(`${err.error?.error?.type || ""} ${why}`);
  if ((big || crowd.test(why)) && thin(history, big)) return true;
  const kind = kinds.find((k) => k.says.test(why));
  if (!kind || !broken.test(why)) return false;
  const [, m, n] = /messages\.(\d+)\.content\.(\d+)/.exec(why) || [];
  const named = sent?.[m]?.content?.[n];
  const it = (b) => (kind.is(named) ? b === named : kind.is(b));
  // too many of them, so the oldest goes and not the one just sent
  const at = history[kind.name === "picture" && /too many|maximum of \d+/i.test(why) ? "find" : "findLast"]((x) => (kind.name === "picture" && x.images?.length) || parts(x).some(it));
  if (!at) return false;
  const text = `[mun] A ${kind.name} was here, and the service turned it down, so you can't see it. It said: ${JSON.stringify(why.replace(/^\d+ |messages\.[\w.]+: /g, "").slice(0, 300))}. If the user asks about the ${kind.name}, tell them why it didn't work.`;
  if (at.images?.length) {
    at.content = [at.content, text].filter(Boolean).join("\n");
    delete at.images;
    return true;
  }
  const list = parts(at);
  for (const [i, b] of list.entries()) if (it(b)) list[i] = swap(b, text);
  return true;
}

export const spare = "There's a picture too, with a blue line around it.";

export function unseen(text, n) {
  if (text.startsWith("[screen]")) return "[screen] mun took a screenshot here. You can't see pictures, so go by the words in your tool results.";
  const left = text.includes(spare) ? n - 1 : n;
  const words = text.replace(` ${spare}`, "").replace(spare, "").replaceAll(" image, shown to you", " a picture");
  const [they, it] = left === 1 ? ["a picture", "it"] : [`${left} pictures`, "them"];
  return left ? `${words}\n[mun] The user sent ${they} here. You can't see pictures, so you don't know what's in ${it}. If you need to know, tell the user that you can't see pictures and ask what's in ${it}.` : words;
}
