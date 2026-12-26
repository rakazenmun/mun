import { apps } from "./providers/apps/list.js";

const table = {
  "claude-fable-5-2": [8, 0.2, 40],
  "claude-mythos-5-2": [8, 0.2, 40],
  "claude-fable-5-1": [10, 0.25, 50],
  "claude-mythos-5-1": [10, 0.25, 50],
  "claude-fable-5": [10, 1, 50],
  "claude-mythos-5": [10, 1, 50],
  "claude-opus-5-6": [4, 0.2, 20],
  "claude-opus-5-5": [4, 0.2, 20],
  "claude-opus-5": [5, 0.5, 25],
  "claude-opus-4-8": [5, 0.5, 25],
  "claude-opus-4-7": [5, 0.5, 25],
  "claude-opus-4-6": [5, 0.5, 25],
  "claude-opus-4-5": [5, 0.5, 25],
  "claude-sonnet-5-6": [2, 0.1, 10],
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
  "gpt-6-sol": [2, 0.2, 10],
  "gpt-6-luna": [0.1, 0.01, 0.5],
  "gpt-5.6-sol": [5, 0.5, 30],
  "gpt-5.6-terra": [2, 0.2, 12],
  "gpt-5.6-luna": [0.2, 0.02, 1.2],
  "gpt-5.5": [5, 0.5, 30],
  "gpt-5.5-pro": [30, 30, 180],
  "gpt-5.4": [2.5, 0.25, 15],
  "gpt-5.4-pro": [30, 30, 180],
  "gpt-5.4-mini": [0.75, 0.075, 4.5],
  "gpt-5.4-nano": [0.2, 0.02, 1.25],
  "gpt-5.2": [1.75, 0.175, 14],
  "gpt-5.2-pro": [21, 21, 168],
  "gpt-5.1": [1.25, 0.125, 10],
  "gpt-4.1": [2, 0.5, 8],
  "gpt-4.1-mini": [0.4, 0.1, 1.6],
  "gpt-4o": [2.5, 1.25, 10],
  "gpt-4o-mini": [0.15, 0.075, 0.6],
  "gemini-4-argon": [4, 0.2, 20],
  "gemini-4-carbon": [4, 0.2, 20],
  "gemini-4-neon": [3, 0.15, 15],
  "gemini-4-hydrogen": [1.5, 0.075, 7.5],
  "gemini-3.8-flash": [0.75, 0.075, 3.75],
  "gemini-3.7-flash": [0.75, 0.075, 3.75],
  "gemini-3.6-flash": [0.75, 0.075, 3.75],
  "gemini-3.5-flash": [0.75, 0.075, 3.75],
  "gemini-3.5-flash-lite": [0.3, 0.03, 2.5],
  "gemini-3.1-pro-preview": [2, 0.2, 12],
  "gemini-3.1-flash-lite": [0.25, 0.025, 1.5],
  "gemini-3-flash-preview": [0.5, 0.05, 3],
  "gemini-2.5-pro": [1.25, 0.125, 10],
  "gemini-2.5-flash": [0.3, 0.03, 2.5],
  "gemini-2.5-flash-lite": [0.1, 0.01, 0.4],
};

// google sends gemini-3.5-flash to 3.6 flash and 3.7 to 3.8 and the launch prices end with 2026
const from = Date.parse("2027-01-01");
const later = Object.fromEntries(["3.8", "3.7", "3.6", "3.5"].map((v) => [`gemini-${v}-flash`, [1.5, 0.15, 7.5]]));

const long = [
  [/^gpt-(5\.[4-9]|[6-9])(?!.*-(mini|nano))/, 272000, 2, 1.5],
  [/^gemini-(3\.1|2\.5)-pro/, 200000, 2, 1.5],
  [/^claude-haiku-5-5/, 100000, 5, 5],
];

const high = [10, 1, 50];
const dear = [30, 30, 180];

export const more = new Map();
export const rates = new Map();

export const free = (provider) => ["ollama", "test", "chatgpt", "lmstudio", "free"].includes(provider) || !!apps[provider];

export const planned = (provider) => provider === "chatgpt" || !!apps[provider]?.plan;

export function known(provider, model) {
  if (free(provider)) return [0, 0, 0];
  if (more.has(provider)) return more.get(provider)[model] || null;
  if (provider === "openrouter") return rates.get(provider)?.[model] || rates.get(provider)?.[model.replace(/:(?!free)[\w-]+$/, "")] || null;
  // the same model name can cost something else at another service
  if (provider === "custom") return null;
  const id = Object.keys(table).filter((k) => model === k || (model.startsWith(k) && /^[-@](latest|preview|customtools|\d{3,})/.test(model.slice(k.length)))).sort((a, b) => b.length - a.length)[0];
  if (!id) return null;
  return later[id] && Date.now() >= from ? later[id] : table[id];
}

function guess(provider, model) {
  const mine = Object.values(more.get(provider) || {});
  if (mine.length) return [0, 1, 2].map((i) => Math.max(...mine.map((p) => p[i])));
  return provider === "openai" && /-pro\b|^o\d|^gpt-4(-|$)/.test(model) ? dear : high;
}

export function price(provider, model, input = 0) {
  const p = known(provider, model) || guess(provider, model);
  const [, , ins, out] = (!more.has(provider) && !free(provider) && !["openrouter", "custom"].includes(provider) && long.find(([re, over]) => re.test(model) && input > over)) || [0, 0, 1, 1];
  return [p[0] * ins, p[1] * ins, p[2] * out];
}

export function cost(provider, model, u) {
  const p = price(provider, model, u.input);
  const fresh = Math.max(0, u.input - (u.cached || 0) - (u.written || 0));
  return (fresh * p[0] + (u.cached || 0) * p[1] + (u.written || 0) * p[0] * 1.25 + u.output * p[2]) / 1e6;
}
