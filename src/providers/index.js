import { anthropic } from "./anthropic.js";
import { openai } from "./openai.js";
import { gemini } from "./gemini.js";
import { ollama } from "./ollama.js";
import { chat } from "./chat.js";
import { test } from "./test.js";
import * as apps from "./apps/index.js";
import { added } from "./apps/list.js";
import { plug } from "./apps/plug.js";
import { ready } from "../local.js";
import { token } from "../chatgpt.js";
import { more } from "../prices.js";
import * as left from "../left.js";

// these speak the older chat completions format
export const chats = ["openrouter", "lmstudio", "custom"];

const good = ["default", "claude-sonnet-5-5", "gpt-6.2-sol", "gemini-4-neon", "anthropic/claude-sonnet-5.5", "openai/gpt-6.2-sol", "google/gemini-4-neon"];
export const best = (list) => good.find((m) => list.includes(m)) || "";

const makers = { anthropic, openai: (secret, url, heard) => openai(secret, url, null, heard), gemini, ollama, ...apps, ...Object.fromEntries(chats.map((id) => [id, (secret, url) => chat(id, secret, url)])), ...(process.env.MUN_TEST_MODEL ? { test } : {}) };
const extra = new Map();
left.reader("openrouter", (key) => provider(key).left());

export const providers = Object.keys(makers);

export function addMaker(id, def) {
  if (makers[id] || extra.has(id) || id === "chatgpt") throw new Error(`There's already a provider called ${id}.`);
  extra.set(id, def);
  providers.push(id);
  more.set(id, def.prices);
}

export function dropMaker(id) {
  if (!extra.delete(id)) return;
  providers.splice(providers.indexOf(id), 1);
  more.delete(id);
}

export const extraNames = () => Object.fromEntries([...extra, ...added()].map(([id, d]) => [id, d.name]));

for (const [id] of added()) plug(id);

export function provider(key) {
  if (key.local) return ollama("", () => ready());
  if (key.other) return plug(key.provider);
  if (key.app) return makers[key.provider](key.id);
  if (key.provider === "chatgpt") return openai("", process.env.MUN_CHATGPT_URL, { token: () => token(key.id) });
  if (extra.has(key.provider)) return extra.get(key.provider).make(key.secret, key.url);
  if (!makers[key.provider]) throw new Error(`The ${key.provider} provider comes from a plugin that's off or removed. Turn it on in Settings > Plugins.`);
  const base = process.env[`MUN_${key.provider.toUpperCase()}_URL`];
  return makers[key.provider](key.secret, key.url || base, (h) => left.heard(key.id, key.provider, h));
}
