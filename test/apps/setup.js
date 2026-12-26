import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const all = ["claude", "codex", "copilot", "opencode", "pi"];

export function fakeApps(names = ["claude", "codex"]) {
  for (const n of all) process.env[`MUN_${n.toUpperCase()}_BIN`] = "";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mun apps-"));
  process.env.FAKE_APPS = dir;
  for (const name of names) {
    const js = fileURLToPath(new URL(`./${["copilot", "opencode"].includes(name) ? "acp" : name}.mjs`, import.meta.url));
    const win = process.platform === "win32";
    const tag = ["claude", "codex"].includes(name) ? "" : `${name} `;
    const bin = path.join(dir, win ? `${name}.cmd` : name);
    fs.writeFileSync(bin, win ? `@"${process.execPath}" "${js}" ${tag}%*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${js}" ${tag}"$@"\n`, { mode: 0o755 });
    process.env[`MUN_${name.toUpperCase()}_BIN`] = bin;
    fs.writeFileSync(path.join(dir, `${name}.log`), "");
  }
  const set = (name, steps = [], more = {}) => fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify({ steps, ...more }));
  const log = (name) => fs.readFileSync(path.join(dir, `${name}.log`), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const wipe = (name) => fs.writeFileSync(path.join(dir, `${name}.log`), "");
  const burst = (on) => {
    const at = path.join(dir, "codex.json");
    fs.writeFileSync(at, JSON.stringify({ ...JSON.parse(fs.readFileSync(at, "utf8")), burst: on }));
  };
  for (const name of names) set(name);
  return { dir, set, log, wipe, burst };
}
