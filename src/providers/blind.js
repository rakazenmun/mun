export const spare = "There's a picture too, with a blue line around it.";

export function unseen(text, n) {
  if (text.startsWith("[screen]")) return "[screen] mun took a screenshot here. You can't see pictures, so go by the words in your tool results.";
  const left = text.includes(spare) ? n - 1 : n;
  const words = text.replace(` ${spare}`, "").replace(spare, "").replaceAll(" image, shown to you", " a picture");
  const [they, it] = left === 1 ? ["a picture", "it"] : [`${left} pictures`, "them"];
  return left ? `${words}\n[mun] The user sent ${they} here. You can't see pictures, so you don't know what's in ${it}. If you need to know, tell the user that you can't see pictures and ask what's in ${it}.` : words;
}
