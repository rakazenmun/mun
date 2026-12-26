export const length = (text) => [...String(text).matchAll(/([\d.]+)\s*(ms|h|m|s)/gi)].reduce((all, [, n, unit]) => all + parseFloat(n) * { ms: 1, s: 1000, m: 60000, h: 3600000 }[unit.toLowerCase()], 0);

const sets = {
  anthropic: ["requests", "input-tokens", "output-tokens", "tokens"].map((k) => [`anthropic-ratelimit-${k}-limit`, `anthropic-ratelimit-${k}-remaining`, `anthropic-ratelimit-${k}-reset`]),
  openai: ["requests", "tokens", "project-tokens"].map((k) => [`x-ratelimit-limit-${k}`, `x-ratelimit-remaining-${k}`, `x-ratelimit-reset-${k}`]),
};

export function rate(provider, headers) {
  const get = (k) => headers?.get?.(k) ?? headers?.[k];
  const rows = (sets[provider] || []).flatMap(([most, rest, reset]) => {
    const [a, b, c] = [most, rest, reset].map(get);
    if (!(a > 0) || !(b >= 0) || b === "" || !c) return [];
    return [{ id: "rate", name: "Rate limit", used: 100 - (b / a) * 100, until: provider === "anthropic" ? Date.parse(c) : Date.now() + length(c), quick: true }];
  });
  return rows.sort((a, b) => b.used - a.used)[0] || null;
}
