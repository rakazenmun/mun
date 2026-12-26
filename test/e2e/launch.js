import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";

const root = fileURLToPath(new URL("../..", import.meta.url));
export const exe = process.env.MUN_APP;
export const cwd = exe ? path.parse(root).root : root;
export const args = exe ? [] : [".", ...(process.platform === "linux" ? ["--no-sandbox"] : [])];

function finder({ PATH }) {
  const ZDOTDIR = fs.mkdtempSync(path.join(os.tmpdir(), "mun-zsh-"));
  fs.writeFileSync(path.join(ZDOTDIR, ".zshrc"), `export PATH=${JSON.stringify(PATH)}\n`);
  return { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", SHELL: "/bin/zsh", ZDOTDIR };
}

function homed({ USERPROFILE: home }) {
  if (!home || home === process.env.USERPROFILE) return {};
  const [APPDATA, LOCALAPPDATA] = ["Roaming", "Local"].map((n) => path.join(home, "AppData", n));
  for (const d of [APPDATA, LOCALAPPDATA]) fs.mkdirSync(d, { recursive: true });
  return { APPDATA, LOCALAPPDATA };
}

export function launch({ env, ...more }) {
  const bare = exe && process.platform === "darwin" && finder(env);
  return _electron.launch({ cwd, args, ...(exe && { executablePath: exe }), env: { ...env, ...homed(env), ...bare }, timeout: 60000, ...more });
}
