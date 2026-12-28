import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { load, save, within } from "../store.js";
import { harmless } from "../reads/keys.js";
import { real, repo } from "./places.js";
import { remotes } from "./sites.js";

// hosts of a repo that was there first, [] for any other, null for no repo yet, false while an agent could be making one
const state = load("remotes.json", {});
const busy = new Map();

const at = (folder) => {
  const { git, file } = repo(folder);
  return git && !file && within(folder, git) ? git : "";
};

function set(folder, now) {
  if (state[folder] === now) return;
  state[folder] = now;
  save("remotes.json", state);
}

export function hosts(folder) {
  const git = at(folder);
  const now = git ? remotes(git) : [];
  if (state[folder] === undefined) set(folder, git ? now : null);
  return now.filter((h) => (state[folder] || []).includes(h));
}

export function begin(folder, stays) {
  hosts(folder);
  if (state[folder] === null) set(folder, at(folder) ? [] : false);
  if (!stays) busy.set(folder, (busy.get(folder) || 0) + 1);
}

export function end(folder, left) {
  const n = busy.get(folder) - 1;
  if (n) return busy.set(folder, n);
  busy.delete(folder);
  if (state[folder] === false && !left) set(folder, at(folder) ? [] : null);
}

const fine = /^(?:lfs\.repositoryformatversion|submodule\..+\.(?:url|active)|advice\..+)$/;
const runs = /^core\.(?:fsmonitor|hookspath|editor)$/;

// your prompt or editor asks git about the folder by itself, and git would run what these say
export function clean(folder) {
  folder = real(folder);
  const git = state[folder] === false && at(folder);
  if (!git) return "";
  const file = path.join(git, "config");
  const dir = path.join(git, "hooks");
  for (const f of [file, dir]) if (fs.lstatSync(f, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(f);
  const config = (...args) => execFileSync("git", ["config", "--file", file, ...args], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }).toString();
  let list = [];
  try {
    list = config("--no-includes", "--list", "-z").split("\0").filter(Boolean).map((l) => l.split("\n"));
  } catch {}
  const bad = [...new Set(list.filter(([key, value]) => (runs.test(key) || !harmless.test(key)) && !fine.test(key) && !(key.startsWith("filter.lfs.") && /^(?:git-lfs [\w% -]+|true)$/.test(value))).map(([key]) => key))];
  for (const key of bad) config("--unset-all", key);
  const hooks = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => !/\.(?:sample|off)$/.test(f)) : [];
  for (const f of hooks) fs.renameSync(path.join(dir, f), path.join(dir, `${f}.off`));
  const said = [...bad, ...hooks.map((f) => `hooks/${f}`)];
  return said.length ? `\n[mun] mun took ${said.join(", ")} out of this new git repo, because git would run it outside the walls. To set it, run that command again and mun asks the user.` : "";
}
