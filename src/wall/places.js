import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { home, agentDir, within, under, listAgents, rulesFor } from "../store.js";
import { cacheOf } from "../caches.js";

const win = process.platform === "win32";
const mac = process.platform === "darwin";

const kits = [
  ".nvm", ".volta", ".fnm", ".n", ".asdf", ".nodenv", ".pyenv", ".rbenv", ".rvm", ".gem", ".jenv", ".jabba", ".sdkman", ".phpenv", ".goenv", ".plenv",
  ".bun/bin", ".deno/bin", ".cargo/bin", ".rustup", "go/bin", "go/pkg", "sdk", ".dotnet", ".ghcup", ".elan", ".juliaup", ".julia/juliaup", ".opam", ".swiftly", ".foundry/bin", ".pixi", ".moon", ".proto",
  ".nix-profile", ".local/state/nix", ".linuxbrew", ".npm-global", ".yarn/bin", ".config/yarn/global", ".composer/vendor", ".poetry", ".local/bin", ".local/lib", ".local/pipx",
  ".local/share/fnm", ".local/share/mise", ".local/share/rtx", ".local/share/uv", ".local/share/pipx", ".local/share/pnpm", ".local/share/virtualenvs", ".local/share/nvm", ".local/share/zig", ".local/share/swiftly",
  "miniconda3", "anaconda3", "miniforge3", "mambaforge", "micromamba", "flutter", "Android/Sdk", "development/flutter",
  "Library/pnpm", "Library/Python", "Library/Android/sdk", "Library/Java", "Library/Application Support/fnm", "Library/Application Support/pypoetry",
  "AppData/Local/Programs/Python", "AppData/Local/Programs/Git", "AppData/Local/Programs/nodejs", "AppData/Local/Python", "AppData/Local/fnm", "AppData/Local/fnm_multishells", "AppData/Local/Volta", "AppData/Local/pnpm", "AppData/Local/mise", "AppData/Local/uv", "AppData/Roaming/npm", "AppData/Roaming/nvm", "AppData/Roaming/fnm", "AppData/Roaming/Python", "AppData/Roaming/uv", "scoop/apps", "scoop/shims",
];

// package managers keep logins here too
const roaming = {
  npm: ["AppData/Roaming/npm/etc/npmrc", "AppData/Local/pnpm/config/rc", "AppData/Local/pnpm/config/auth.ini"],
  pip: ["AppData/Roaming/pip/pip.ini", "AppData/Roaming/pypoetry/auth.toml", "Library/Application Support/pypoetry/auth.toml"],
  nuget: ["AppData/Roaming/NuGet/NuGet.Config"],
  composer: ["AppData/Roaming/Composer/auth.json"],
};

const secret = [
  ...Object.values(roaming).flat(),
  ".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker", ".netrc", "_netrc", ".npmrc", ".yarnrc", ".pypirc", ".git-credentials", ".password-store", ".vault-token", ".pgpass", ".my.cnf", ".cargo/credentials", ".cargo/credentials.toml", ".gem/credentials", ".terraform.d", ".claude", ".claude.json", ".codex", ".gemini",
  ".config/gcloud", ".config/gh", ".config/hub", ".config/op", ".config/rclone", ".config/doctl", ".config/configstore", ".config/git/credentials",
  ".mozilla", ".thunderbird", ".config/google-chrome", ".config/chromium", ".config/BraveSoftware", ".config/microsoft-edge", ".config/vivaldi", ".config/opera", ".config/Signal", ".config/Slack", ".config/discord", ".local/share/keyrings", ".local/share/kwalletd", "snap/firefox", "snap/chromium", ".var/app",
  "Library/Keychains", "Library/Cookies", "Library/Mail", "Library/Messages", "Library/Safari", "Library/Containers", "Library/Group Containers", "Library/Accounts", "Library/Application Support/Google", "Library/Application Support/Chromium", "Library/Application Support/Firefox", "Library/Application Support/BraveSoftware", "Library/Application Support/Microsoft Edge", "Library/Application Support/Arc", "Library/Application Support/Vivaldi", "Library/Application Support/Signal", "Library/Application Support/Slack", "Library/Application Support/discord", "Library/Application Support/com.apple.TCC", "Library/Application Support/1Password",
  "AppData/Local/Microsoft/Credentials", "AppData/Local/Microsoft/Vault", "AppData/Roaming/Microsoft/Credentials", "AppData/Roaming/Microsoft/Vault", "AppData/Roaming/gcloud", "AppData/Roaming/GitHub CLI", "AppData/Roaming/npm/etc", "AppData/Roaming/pypoetry", "AppData/Local/Packages/Microsoft.WindowsTerminal_8wekyb3d8bbwe",
];

const chromes = ["AppData/Local/Google/Chrome/User Data", "AppData/Local/Google/Chrome Beta/User Data", "AppData/Local/Microsoft/Edge/User Data", "AppData/Local/BraveSoftware/Brave-Browser/User Data", "AppData/Local/Vivaldi/User Data", "AppData/Local/Chromium/User Data", "AppData/Roaming/Opera Software/Opera Stable", "AppData/Roaming/discord", "AppData/Roaming/Slack", "AppData/Roaming/Signal"];
const kept = ["Local State", "Login Data", "Login Data For Account", "Web Data", "History", "Bookmarks", "Local Storage", "Session Storage", "Sessions", "IndexedDB", "Local Extension Settings", "config.json", "sql"];
const foxes = ["key4.db", "logins.json", "cookies.sqlite", "cookies.sqlite-wal", "places.sqlite", "formhistory.sqlite", "sessionstore.jsonlz4", "sessionstore-backups"];

const startup = [
  ".bashrc", ".bash_profile", ".bash_login", ".bash_logout", ".bash_aliases", ".profile", ".zshrc", ".zshenv", ".zprofile", ".zlogin", ".zlogout", ".inputrc", ".gitconfig", ".config/git", ".config/fish", ".config/autostart", ".config/systemd", ".config/environment.d", ".config/nushell", ".local/bin", ".local/share/applications", ".tmux.conf", ".vimrc", ".config/nvim", ".pam_environment", ".xprofile", ".xinitrc", ".xsessionrc",
  "Library/LaunchAgents", "Library/Services", "Library/Application Support/iTerm2", "Library/Preferences",
  "Documents/PowerShell", "Documents/WindowsPowerShell", "AppData/Roaming/Microsoft/Windows/Start Menu",
];

const named = ["RUSTUP_HOME", "NVM_DIR", "PYENV_ROOT", "RBENV_ROOT", "ASDF_DATA_DIR", "MISE_DATA_DIR", "VOLTA_HOME", "FNM_DIR", "SDKMAN_DIR", "JAVA_HOME", "GOROOT", "ANDROID_HOME", "ANDROID_SDK_ROOT", "DOTNET_ROOT", "CONDA_PREFIX", "BUN_INSTALL", "DENO_INSTALL", "PNPM_HOME", "FLUTTER_ROOT"];

const plain = (list) => list.map((f) => [f]);
const logins = [
  [/\b(?:npm|npx|pnpm|pnpx|yarn|bun|bunx|corepack)\b/, [[".npmrc", "NPM_CONFIG_USERCONFIG"], ...plain([".yarnrc", ".yarnrc.yml", ...roaming.npm])]],
  [/\b(?:pip3?|pipx|pipenv|poetry|uv|go)\b/, [[".netrc", "NETRC"], [".config/pip/pip.conf", "PIP_CONFIG_FILE"], [".pip/pip.conf"], ...plain(roaming.pip)]],
  [/\bmvnw?\b/, plain([".m2/settings.xml", ".m2/settings-security.xml"])],
  [/\bbundle\b/, [[".bundle/config", "BUNDLE_USER_CONFIG"]]],
  [/\b(?:dotnet|nuget)\b/, plain(roaming.nuget)],
  [/\bcomposer\b/, plain(roaming.composer)],
];

export const real = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return "";
  }
};

const stat = (p) => {
  try {
    return fs.lstatSync(p, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
};
const uniq = (list) => [...new Set(list.filter(Boolean))];
export const user = real(os.homedir()) || os.homedir();
const at = (list) => list.map((p) => path.join(user, p));

export const secrets = () => at(secret);

export const homes = () => uniq([user, ...(win ? [] : mac ? [real("/Users")] : ["/home", "/root"].map(real))]);

const dirsIn = (d) => fs.readdirSync(d, { withFileTypes: true }).filter((x) => x.isDirectory()).map((x) => path.join(d, x.name));

function browsers() {
  const near = at(chromes).filter((d) => stat(d)?.isDirectory()).flatMap((d) => [d, ...dirsIn(d).filter((x) => stat(path.join(x, "Preferences")))]).flatMap((d) => kept.map((k) => path.join(d, k)));
  const fire = path.join(user, "AppData/Roaming/Mozilla/Firefox/Profiles");
  return [...near, ...(stat(fire) ? dirsIn(fire).flatMap((d) => foxes.map((k) => path.join(d, k))) : [])].filter(stat);
}

const inHomes = (p) => homes().some((h) => within(h, p));

export const spaces = (a) => [a.of || a, ...((a.of || a).more || [])].map((x) => x.folder);

export const tmpOf = (id) => path.join(agentDir(id), "tmp");

function fromPath(list) {
  return String(list || "").split(path.delimiter).filter((d) => path.isAbsolute(d) && !ours(d)).flatMap((d) => {
    const full = real(d);
    if (!full || !inHomes(full) || homes().includes(full)) return [];
    const up = path.dirname(full);
    const kit = /^(bin|sbin|shims|scripts|condabin)$/i.test(path.basename(full)) && !homes().includes(up) && ![".local", ".cargo"].includes(path.basename(up));
    return [kit ? up : full];
  });
}

const read = (p) => (stat(p)?.isFile() ? fs.readFileSync(p, "utf8") : "");
const same = (a, b) => !!a && !!b && real(a) === real(b);

function linked(dot, dir) {
  const link = /^gitdir: (.+)$/m.exec(read(dot))?.[1].trim();
  const own = link && real(path.resolve(dir, link));
  if (!own) return "";
  const common = read(path.join(own, "commondir")).trim();
  if (common) {
    const base = real(path.resolve(own, common));
    return path.basename(base) === ".git" && within(path.join(base, "worktrees"), own) && same(read(path.join(own, "gitdir")).trim(), dot) ? base : "";
  }
  const tree = /^\s*worktree = (.+)$/m.exec(read(path.join(own, "config")))?.[1].trim();
  return /[\\/]\.git[\\/]modules[\\/]/.test(own) && tree && same(path.resolve(own, tree), dir) ? own : "";
}

export function login(command) {
  const files = [];
  const env = {};
  for (const [name, key] of logins.filter(([tool]) => tool.test(command)).flatMap(([, list]) => list)) {
    const file = [process.env[key], ...at([name])].map((f) => (f ? real(f) : "")).find((f) => f && stat(f).isFile());
    if (!file) continue;
    files.push(file);
    if (key) env[key] = file;
  }
  return { files: uniq(files), env };
}

// a policy looks these up for every folder on PATH
let held;
function once(key, make) {
  if (!held) return make();
  if (!held.has(key)) held.set(key, make());
  return held.get(key);
}

const none = () => [];
const areasOf = (more = none) => once(more, () => listAgents().flatMap((a) => [...spaces(a), ...more(a)]).map((f) => real(f) || f));
const given = (a) => rulesFor(a.id).filter((r) => r.kind === "path" && r.act === "write").map((r) => r.target);

// an agent can swap a folder of its own for a link, like the .venv/bin on your PATH
function ours(p) {
  const areas = areasOf().filter((a) => !within(a, user));
  for (let at = p; path.dirname(at) !== at; at = path.dirname(at)) if (areas.includes(once(at, () => real(at)))) return true;
  return !!planted(p);
}

export function planted(p) {
  const areas = areasOf(given);
  for (let at = p; path.dirname(at) !== at; at = path.dirname(at)) if (stat(at)?.isSymbolicLink() && areas.some((a) => within(a, path.dirname(at)))) return at;
  return "";
}

export function repo(folder) {
  for (let dir = folder; ; dir = path.dirname(dir)) {
    const dot = path.join(dir, ".git");
    const s = stat(dot);
    if (s?.isDirectory()) return { top: dir, git: dot, more: dir === folder || homes().some((h) => within(dir, h)) ? [] : [dir] };
    if (s?.isFile()) {
      const base = linked(dot, dir);
      return { top: dir, git: dot, file: true, more: [...(base ? [base] : []), ...(dir === folder || homes().some((h) => within(dir, h)) ? [] : [dir])] };
    }
    if (path.dirname(dir) === dir) return { more: [] };
  }
}

function gitLocks(r, folder) {
  if (!r.git || !within(folder, r.git)) return [];
  if (r.file) return [r.git];
  const hooks = path.join(r.git, "hooks");
  if (!stat(hooks)) fs.mkdirSync(hooks);
  return [path.join(r.git, "config"), hooks].filter((p) => stat(p) && !stat(p).isSymbolicLink());
}

export function policy(...args) {
  held = new Map();
  try {
    return rows(...args);
  } finally {
    held = null;
  }
}

function rows(agent, folder, { rules = [], shut = [], list, net = true } = {}) {
  const all = [...new Set([folder, ...(spaces(agent).includes(folder) ? spaces(agent) : [])])];
  for (const f of all) if (planted(f)) throw new Error(`${f} is a link now, so mun didn't run this. Pick the folder again in the agent's Edit sheet.`);
  const folders = uniq(all.map(real));
  folder = folders[0];
  const inside = (p) => folders.some((f) => within(f, p));
  const mun = real(home);
  const cache = cacheOf(agent.id);
  const tmp = tmpOf(agent.id);
  for (const d of [cache, tmp]) {
    if (stat(d)?.isSymbolicLink()) fs.unlinkSync(d);
    fs.mkdirSync(d, { recursive: true });
  }
  const repos = folders.map((f) => ({ folder: f, ...repo(f) }));
  const gits = repos.filter((r) => r.git && !r.file && within(r.folder, r.git)).map((r) => r.git);
  const ok = (p) => p && !planted(p) && !(under(mun, p) && !inside(p));
  const paths = rules.filter((x) => x.kind === "path" && ok(x.target));
  const write = uniq([...folders, ...gits, real(cache), real(tmp), ...paths.filter((x) => x.act === "write").map((x) => real(x.target))]);
  const reads = uniq([...[...at(kits), ...named.map((k) => process.env[k]).filter((d) => d && path.isAbsolute(d))].filter((d) => !ours(d)).map(real), ...fromPath(list), ...repos.flatMap((r) => r.more), ...paths.filter((x) => x.act !== "write" && x.act !== "delete").map((x) => real(x.target))]).filter((p) => !homes().includes(p) && !within(p, user))
    .filter((p) => !write.some((w) => within(w, p)));
  const wide = folders.some((f) => within(f, user));
  const keep = (p) => stat(p) && !folders.some((f) => within(p, f)) && (win || !paths.some((x) => within(p, x.target) || within(x.target, p)));
  const deny = uniq([...at(secret).filter(keep), ...(win ? browsers().filter(keep) : []), mun, ...shut.filter((p) => stat(p)), ...(agent.off || []).map(real)]).filter((p) => !folders.includes(p) && (p === mun || !folders.some((f) => within(p, f)) || shut.includes(p)));
  const lock = uniq([...repos.flatMap((r) => gitLocks(r, r.folder)), ...(wide ? at(startup).filter(keep) : [])]).filter((p) => !write.some((w) => within(w, p) && !folders.includes(w) && !gits.includes(w)));
  return { id: agent.id, list, folder, folders, tmp: real(tmp), cache: real(cache), write, read: reads, deny, lock, homes: homes(), others: win ? listAgents().flatMap((a) => [...spaces(a).filter((d) => !planted(d)), ...[cacheOf(a.id), tmpOf(a.id)].filter((d) => !stat(d)?.isSymbolicLink())]).map(real).filter(Boolean) : [], never: shut, given: uniq(paths.map((x) => real(x.target))), mun, net, gits };
}

export function reach(p, full) {
  const best = (list) => list.filter((d) => within(d, full)).sort((a, b) => b.length - a.length)[0]?.length ?? -1;
  const open = Math.max(best(p.write), best(p.read));
  const shut = Math.max(best(p.deny), best(p.homes));
  const writes = best(p.write);
  return { read: open >= shut, write: writes >= 0 && writes >= shut && writes > best(p.lock) };
}
