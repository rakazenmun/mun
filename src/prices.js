const table = {
  "claude-fable-5-2": [8, 0.2, 40],
  "claude-mythos-5-2": [8, 0.2, 40],
  "claude-fable-5-1": [10, 1, 50],
  "claude-fable-5": [10, 1, 50],
  "claude-opus-5-5": [4, 0.2, 20],
  "claude-opus-5": [5, 0.5, 25],
  "claude-opus-4-8": [5, 0.5, 25],
  "claude-opus-4-7": [5, 0.5, 25],
  "claude-opus-4-6": [5, 0.5, 25],
  "claude-sonnet-5-5": [2, 0.1, 10],
  "claude-sonnet-5": [2, 0.2, 10],
  "claude-sonnet-4-6": [3, 0.3, 15],
  "claude-haiku-5-5": [0.1, 0.01, 0.5],
  "claude-haiku-4-5": [1, 0.1, 5],
  "gpt-6.3-astra": [8, 0.4, 40],
  "gpt-6.2-astra": [8, 0.4, 40],
  "gpt-6.2-sol": [2, 0.1, 10],
  "gpt-6.1-sol": [2, 0.1, 10],
  "gpt-6.1-terra": [1, 0.05, 5],
  "gpt-6-astra": [10, 1, 50],
  "gpt-6-luna": [0.1, 0.01, 0.5],
  "gemini-4-carbon": [4, 0.2, 20],
  "gemini-4-neon": [3, 0.15, 15],
  "gemini-4-hydrogen": [1.5, 0.075, 7.5],
  "gemini-3.8-flash": [0.75, 0.075, 3.75],
  "gemini-3.6-flash": [0.75, 0.075, 3.75],
  "gemini-3.5-flash": [0.75, 0.075, 3.75],
  "gemini-3.5-flash-lite": [0.3, 0.03, 2.5],
  "gemini-3.1-pro-preview": [2, 0.2, 12],
  "gemini-3.1-flash-lite": [0.25, 0.025, 1.5],
  "gemini-3-flash-preview": [0.5, 0.05, 3],
  "gemini-2.5-flash-lite": [0.1, 0.01, 0.4],
};

// google sends gemini-3.5-flash to 3.6 flash and 3.8 flash's launch price ends with 2026
const later = { "gemini-3.8-flash": ["2027-01-01", [1.5, 0.15, 7.5]] };

export const more = new Map();

export function price(provider, model) {
  if (provider === "ollama" || provider === "test" || provider === "chatgpt") return [0, 0, 0];
  if (more.has(provider)) return more.get(provider)[model] || null;
  const id = Object.keys(table).filter((k) => model === k || model.startsWith(k + "-") || model.startsWith(k + "@")).sort((a, b) => b.length - a.length)[0];
  if (!id) return null;
  return later[id] && Date.now() >= Date.parse(later[id][0]) ? later[id][1] : table[id];
}

export function cost(provider, model, u) {
  const p = price(provider, model);
  if (!p) return null;
  const write = provider === "anthropic" ? p[0] * 1.25 : p[0];
  const fresh = Math.max(0, u.input - (u.cached || 0) - (u.written || 0));
  return (fresh * p[0] + (u.cached || 0) * p[1] + (u.written || 0) * write + u.output * p[2]) / 1e6;
}
