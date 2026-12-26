export const apps = {
  claudecode: { name: "Claude Code", bin: "claude", login: "claude", home: "CLAUDE_CONFIG_DIR", main: ".claude", enter: "auth login", plan: true, pdf: true },
  codex: { name: "Codex", bin: "codex", login: "codex", home: "CODEX_HOME", main: ".codex", enter: "login", plan: true },
  copilot: { name: "GitHub Copilot", bin: "copilot", login: "copilot login", plan: true },
  opencode: { name: "OpenCode", bin: "opencode", login: "opencode auth login", dir: [".opencode", "bin"] },
  pi: { name: "Pi", bin: "pi", login: "pi", type: "/login" },
};

export const names = Object.fromEntries(Object.entries(apps).map(([id, a]) => [id, a.name]));

// added by the person
export function put({ id, name, parts, paid, wall, homes = [] }) {
  const [bin, ...args] = parts;
  apps[id] = { name, bin, args, paid, wall, homes, login: bin, other: true };
}

export const added = () => Object.entries(apps).filter(([, a]) => a.other);
