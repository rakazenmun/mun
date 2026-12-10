import { anthropic } from "./anthropic.js";
import { openai } from "./openai.js";
import { gemini } from "./gemini.js";

const makers = { anthropic, openai, gemini };

export const providers = Object.keys(makers);

export function provider(key) {
  const base = process.env[`MUN_${key.provider.toUpperCase()}_URL`];
  return makers[key.provider](key.secret, base);
}
