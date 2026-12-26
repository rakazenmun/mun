export const spare = "There's a picture too, with a blue line around it.";

export function unseen(text, n, model) {
  const left = text.includes(spare) ? n - 1 : n;
  const words = text.replace(` ${spare}`, "").replace(spare, "");
  return left ? `${words}\n[${left} image${left === 1 ? "" : "s"} left out: ${model} can't read images]` : words;
}
