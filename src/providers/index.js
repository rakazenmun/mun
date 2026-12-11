import { anthropic } from "./anthropic.js";
import { openai } from "./openai.js";
import { gemini } from "./gemini.js";
import { ollama } from "./ollama.js";
import { test } from "./test.js";
import { ready } from "../local.js";
import { token } from "../chatgpt.js";

const makers = { anthropic, openai, gemini, ollama, test };

export const providers = Object.keys(makers);

export function provider(key) {
  if (key.local) return ollama("", () => ready());
  if (key.provider === "test") return test();
  if (key.provider === "chatgpt") return openai("", process.env.MUN_CHATGPT_URL, { token: () => token(key.id) });
  const base = process.env[`MUN_${key.provider.toUpperCase()}_URL`];
  return makers[key.provider](key.secret, key.url || base);
}
