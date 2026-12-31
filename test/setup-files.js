import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { claude, claudeAt, ids, put } from "./old-files.js";
import { cursor, logAt, logOf, uid } from "./cursor-files.js";

export const echo = fileURLToPath(new URL("./files/echo-mcp.js", import.meta.url));
export const secret = "s3cret-value-1";
const day = 86400000;

// a made-up person who has used Cursor for a while
export function person(home, roam) {
  const user = path.join(roam, "Cursor", "User");
  const shop = path.join(home, "shop");
  const git = (...args) => execFileSync("git", ["-C", shop, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "pipe" });
  put(path.join(shop, ".cursor", "rules", "style.mdc"), "---\nalwaysApply: true\n---\nUse tabs.\n");
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "first");
  put(path.join(shop, ".cursor", "rules", "mine.mdc"), "---\nalwaysApply: true\n---\nMy port is 4000.\n");
  put(path.join(shop, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { shopdb: { command: "node", args: [echo], env: { SHOP_TOKEN: secret } } } }));
  put(path.join(home, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { echo: { command: "node", args: [echo] }, "<img src=x onerror=boom()>": { type: "sse", url: "https://a.example/sse" } } }));
  put(path.join(home, ".cursor", "rules", "tone.mdc"), "---\nalwaysApply: true\n---\nAnswer in short sentences.\n");
  put(path.join(home, ".cursor", "hooks.json"), "{}");
  const chats = Array.from({ length: 40 }, (_, i) => ({ id: uid(i + 1), name: i ? `Chat ${i} about the shop` : "Fix the cart total", folder: shop, at: Date.now() - (i + 1) * 2 * day + 3600000, talk: [{ you: `Question ${i}` }, { it: `Answer ${i} about zanzibar.` }] }));
  cursor(user, { chats, spaces: { ws: { folder: shop } }, items: { "aicontext.personalContext": "Always write a test first.\n<b>Never</b> push." } });
  put(logAt(home, "shop", uid(90)), logOf([{ you: "From the agent window" }, { it: "Done." }]));
  put(claudeAt(home, ids(1)), claude({ talk: [{ you: "Hello there" }, { it: "Hi." }] }));
  put(path.join(home, ".claude", "CLAUDE.md"), "Prefer small functions.");
  return { user, shop };
}
