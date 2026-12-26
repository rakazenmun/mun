import crypto from "node:crypto";
import * as clis from "../../clis.js";
import { acp, since } from "./acp.js";

const ID = "opencode";
const call = (name) => `mun_${name}`;
const quiet = { OPENCODE_DISABLE_PROJECT_CONFIG: "1", OPENCODE_PURE: "1", OPENCODE_DISABLE_AUTOUPDATE: "1", OPENCODE_DISABLE_LSP_DOWNLOAD: "1", OPENCODE_DISABLE_CLAUDE_CODE: "1" };
let others = null;

async function ready(again) {
  if (others && !again) return;
  const { out } = await clis.capture(ID, ["debug", "config"], { ms: 20000, extra: quiet });
  try {
    others = Object.fromEntries(Object.keys(JSON.parse(out).mcp || {}).map((name) => [name, { enabled: false }]));
  } catch {
    others = {};
  }
}

function config(s, { url, headers }) {
  return {
    default_agent: "mun",
    share: "disabled",
    autoupdate: false,
    snapshot: false,
    mcp: { ...others, ...(s.tools.length && { mun: { type: "remote", enabled: true, url, headers, oauth: false, timeout: 86400000 } }) },
    agent: {
      title: { disable: true },
      mun: { mode: "primary", prompt: s.system, tools: { "*": false, "mun_*": true }, permission: { "*": "deny", "mun_*": "allow" } },
    },
  };
}

async function total(s) {
  const { out } = await clis.capture(ID, ["export", s.sid], { cwd: s.cwd, ms: 20000, extra: quiet });
  try {
    const { tokens: t, cost } = JSON.parse(out).info;
    const [cached, written] = [t.cache?.read || 0, t.cache?.write || 0];
    return { input: t.input + cached + written, cached, written, output: t.output + (t.reasoning || 0), cost: cost || 0 };
  } catch {
    return s.total || { input: 0, cached: 0, written: 0, output: 0, cost: 0 };
  }
}

export const opencode = acp({
  id: ID,
  needs: [1, 15, 0],
  priced: true,
  call,
  ready,
  harmless: ["invalid"],
  run: (s, mun) => ({ args: ["acp"], env: { ...quiet, OPENCODE_SERVER_PASSWORD: crypto.randomBytes(24).toString("hex"), OPENCODE_CONFIG_CONTENT: JSON.stringify(config(s, mun)) } }),
  resumed: async (s) => {
    s.total = await total(s);
  },
  tally: async (s) => since(s, await total(s)),
  async models() {
    const { out } = await clis.capture(ID, ["models"], { ms: 30000, extra: quiet });
    return out.split("\n").map((l) => l.trim()).filter((l) => /^[\w.-]+\/\S+$/.test(l));
  },
  wipe: (s) => s.sid && clis.capture(ID, ["session", "delete", s.sid], { ms: 20000, extra: quiet }).catch(() => {}),
});
