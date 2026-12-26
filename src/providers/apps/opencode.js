import crypto from "node:crypto";
import * as clis from "../../clis.js";
import { acp, since } from "./acp.js";

const ID = "opencode";
const call = (name) => `mun_${name}`;
const quiet = { OPENCODE_DISABLE_PROJECT_CONFIG: "1", OPENCODE_PURE: "1", OPENCODE_DISABLE_AUTOUPDATE: "1", OPENCODE_DISABLE_LSP_DOWNLOAD: "1", OPENCODE_DISABLE_CLAUDE_CODE: "1" };
const needs = [1, 15, 0];
let others = null;
let two = false;

const off = () => ({ ...(two && { plugins: ["-*", "opencode.*"] }), mcp: others });

// version 2 would leave a server running in the background
function cli(args, more, ms = 20000) {
  return clis.capture(ID, two ? [...args, "--standalone"] : args, { ...more, ms, extra: { ...quiet, ...(others && { OPENCODE_CONFIG_CONTENT: JSON.stringify(off()) }) } });
}

async function ready(version) {
  if (others && !version) return;
  two = !(version || (await clis.version(ID, needs))).startsWith("1.");
  const { out } = await cli(["debug", "config"]);
  try {
    const all = [JSON.parse(out)].flat().map((x) => (two ? x.info?.mcp?.servers : x.mcp) || {});
    others = Object.fromEntries(all.flatMap(Object.keys).map((name) => [name, { type: "local", command: ["true"], enabled: false }]));
  } catch {
    others = {};
  }
}

function hello(v) {
  if (two !== v.startsWith("1.")) return;
  others = null;
  throw clis.trouble(ID, "failed", "OpenCode was updated. Send the message again.");
}

function config(s, { url, headers }) {
  return {
    default_agent: "mun",
    share: "disabled",
    autoupdate: false,
    snapshot: false,
    ...off(),
    mcp: { ...others, ...(s.tools.length && { mun: { type: "remote", enabled: true, url, headers, oauth: false, timeout: 86400000 } }) },
    agent: {
      title: { disable: true },
      mun: { mode: "primary", prompt: s.system, tools: { "*": false, "mun_*": true }, permission: { "*": "deny", "mun_*": "allow" } },
    },
  };
}

async function total(s) {
  const { out } = await cli([...(two ? ["session"] : []), "export", s.sid], { cwd: s.cwd });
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
  needs,
  hello,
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
    const { out } = await cli(["models"], {}, 30000);
    return out.split("\n").map((l) => l.trim()).filter((l) => /^[\w.-]+\/\S+$/.test(l));
  },
  wipe: (s) => s.sid && cli(["session", "delete", s.sid]).catch(() => {}),
});
