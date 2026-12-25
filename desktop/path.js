import { execFileSync } from "node:child_process";

const mark = "__mun_path__";

function shellPath(env) {
  try {
    const out = execFileSync(env.SHELL || "/bin/zsh", ["-ilc", `printf '${mark}%s${mark}' "$PATH"`], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"], env: { ...env, DISABLE_AUTO_UPDATE: "true" } });
    return out.split(mark)[1];
  } catch {}
}

// AppImage
function unwrap(env) {
  if (!env.APPIMAGE || !env.APPDIR) return;
  for (const k of ["PATH", "LD_LIBRARY_PATH", "XDG_DATA_DIRS", "GSETTINGS_SCHEMA_DIR"]) {
    const left = (env[k] || "").split(":").filter((d) => d && !d.startsWith(env.APPDIR));
    if (left.length) env[k] = left.join(":");
    else delete env[k];
  }
  for (const k of ["APPDIR", "ARGV0", "OWD"]) delete env[k];
}

export function fixPath(env = process.env, system = process.platform) {
  if (system === "linux") {
    unwrap(env);
    const more = !env.TERM && env.SHELL && shellPath(env);
    if (more) env.PATH = [...new Set(`${more}:${env.PATH}`.split(":"))].join(":");
  }
  if (system !== "darwin") return;
  env.PATH = shellPath(env) || env.PATH;
  const have = String(env.PATH || "").split(":").filter(Boolean);
  env.PATH = [...have, ...["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"].filter((d) => !have.includes(d))].join(":");
}
