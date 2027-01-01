const broken = /exceed|too (?:large|big|many)|dimension|pixels|(?:could not|unable to|failed to) (?:process|decode|load)|corrupt|invalid image|image_parse/i;
const pic = (b) => /^(?:image|image_url|input_image)$/.test(b?.type) || /^image\//.test(b?.inlineData?.mimeType);

// one picture a company refuses stays in the chat, and every message after it failed too
export function refused(err, history, sent) {
  const why = String(err.error?.error?.message || err.error?.message || err.message || "");
  if (!/image|picture/i.test(why) || !broken.test(why)) return false;
  const [, m, n] = /messages\.(\d+)\.content\.(\d+)/.exec(why) || [];
  const named = sent?.[m]?.content?.[n];
  const parts = (x) => [x.content, x.parts].find(Array.isArray) || [];
  const at = history.findLast((x) => x.images?.length || parts(x).some((b) => (pic(named) ? b === named : pic(b))));
  if (!at) return false;
  const text = `[mun] A picture was here, and the service turned it down, so you can't see it. It said: ${JSON.stringify(why.replace(/^\d+ |messages\.[\w.]+: /g, "").slice(0, 300))}. If the user asks about the picture, tell them why it didn't work.`;
  if (at.images?.length) {
    at.content = [at.content, text].filter(Boolean).join("\n");
    delete at.images;
    return true;
  }
  const list = parts(at);
  for (const [i, b] of list.entries()) if (pic(named) ? b === named : pic(b)) list[i] = b.inlineData ? { text } : { type: b.type === "input_image" ? "input_text" : "text", text };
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
