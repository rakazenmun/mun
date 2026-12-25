import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";

const root = fileURLToPath(new URL("../..", import.meta.url));
export const exe = process.env.MUN_APP;
export const cwd = exe ? path.parse(root).root : root;
export const args = exe ? [] : [".", ...(process.platform === "linux" ? ["--no-sandbox"] : [])];

export function launch({ env, ...more }) {
  const bare = exe && process.platform === "darwin" && { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", SHELL: "/bin/zsh" };
  return _electron.launch({ cwd, args, ...(exe && { executablePath: exe }), env: { ...env, ...bare }, timeout: 60000, ...more });
}
