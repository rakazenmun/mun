import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as clis from "../../clis.js";
import { acp, since } from "./acp.js";

const ID = "copilot";
const call = (name) => `mun-${name}`;
let others = null;

// the person's own servers stay off so nothing starts that mun doesn't know
async function ready(again) {
  if (others && !again) return;
  const { out } = await clis.capture(ID, ["mcp", "list", "--json"], { ms: 20000 });
  try {
    others = Object.entries(JSON.parse(out).mcpServers).filter(([, s]) => s.enabled !== false).map(([name]) => name);
  } catch {
    others = [];
  }
}

const note = "Your tools are the ones whose names start with mun-. bash, view, edit, grep, glob and gh aren't here, so skip any advice about them. Don't add a Co-authored-by line to commits.";

export const copilot = acp({
  id: ID,
  needs: [1, 0, 0],
  call,
  ready,
  plan: () => !process.env.COPILOT_PROVIDER_BASE_URL,
  run(s, { url, headers }) {
    s.put("home/AGENTS.md", s.tools.length ? `${s.system}\n\n${note}` : `${s.system}\n\nYou have no tools. Answer in plain text.`);
    const servers = s.tools.length ? { mun: { type: "http", url, headers, tools: ["*"], timeout: 86400000 } } : {};
    return {
      args: [
        "--acp", "--no-auto-update", "--no-ask-user", "--disable-builtin-mcps", "--disallow-temp-dir", "--sync-session=off",
        ...others.flatMap((name) => ["--disable-mcp-server", name]),
        "--additional-mcp-config", `@${s.put("mcp.json", JSON.stringify({ mcpServers: servers }))}`,
        `--available-tools=${s.tools.map((t) => call(t.name)).join() || "none"}`,
        "--allow-tool=mun",
      ],
      env: { COPILOT_PLUGIN_DIR_ONLY: "true", COPILOT_ALLOW_ALL: "false", COPILOT_DISABLE_DESKTOP_NOTIFICATIONS: "1" },
    };
  },
  // its own words come as an answer without a message id
  notice(s, text) {
    if (/^Error: /.test(text)) s.wrong = text;
    return /^(Error|Info): /.test(text);
  },
  tally: (s, u) => since(s, { input: u.inputTokens || 0, cached: u.cachedReadTokens || 0, written: u.cachedWriteTokens || 0, output: u.outputTokens || 0 }),
  wipe(s) {
    const home = process.env.COPILOT_HOME || path.join(os.homedir(), ".copilot");
    if (/^[\w-]{20,}$/.test(s.sid || "")) fs.rmSync(path.join(home, "session-state", s.sid), { recursive: true, force: true });
  },
});
