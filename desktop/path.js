import { execFileSync } from "node:child_process";

export function fixPath(env = process.env, system = process.platform) {
  if (system !== "darwin") return;
  const mark = "__mun_path__";
  try {
    const out = execFileSync(env.SHELL || "/bin/zsh", ["-ilc", `printf '${mark}%s${mark}' "$PATH"`], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"], env: { ...env, DISABLE_AUTO_UPDATE: "true" } });
    const got = out.split(mark)[1];
    if (got) env.PATH = got;
  } catch {}
  const have = String(env.PATH || "").split(":").filter(Boolean);
  env.PATH = [...have, ...["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"].filter((d) => !have.includes(d))].join(":");
}
