import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { home, within } from "../store.js";
import * as store from "../store.js";
import { fromShare } from "../procs.js";

const run = promisify(execFile);
const source = fileURLToPath(new URL("./wall.cs", import.meta.url));
const root = process.env.SystemRoot || "C:\\Windows";

// setup
// mun can close before it clears these
function sweep(dir) {
  for (const f of fs.readdirSync(dir).filter((f) => /^run-|\.exe\./.test(f))) {
    const { mtimeMs } = fs.statSync(path.join(dir, f), { throwIfNoEntry: false }) || {};
    if (mtimeMs < Date.now() - 120000) fs.rmSync(path.join(dir, f), { force: true });
  }
}

export async function find() {
  const code = fs.readFileSync(source);
  const dir = path.join(home, "wall");
  const exe = path.join(dir, `wall-${crypto.createHash("sha256").update(code).digest("hex").slice(0, 10)}.exe`);
  fs.mkdirSync(dir, { recursive: true });
  sweep(dir);
  if (fs.existsSync(exe)) return exe;
  const kit = ["FrameworkArm64", "Framework64", "Framework"].map((f) => path.join(root, "Microsoft.NET", f, "v4.0.30319", "csc.exe")).find((f) => fs.existsSync(f));
  if (!kit) return "";
  const next = `${exe}.${process.pid}.exe`;
  const src = `${next}.cs`;
  fs.writeFileSync(src, code);
  await run(kit, ["/nologo", "/optimize", "/platform:anycpu", `/out:${next}`, src], { cwd: dir, windowsHide: true, timeout: 60000 }).catch((err) => {
    throw new Error((err.stdout || err.message).trim().split("\n").at(-1));
  });
  fs.rmSync(src, { force: true });
  store.move(next, exe);
  return exe;
}

const live = new Set();

function around(dir, skip) {
  const rows = [`top ${dir}`];
  for (const it of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, it.name);
    if (!it.isDirectory() || skip.some((s) => within(s, full))) continue;
    if (skip.some((s) => within(full, s))) rows.push(...around(full, skip));
    else rows.push(`shut ${full}`);
  }
  return rows;
}

function gone(id, now) {
  const all = store.load("wall.json", {});
  const old = all[id] || [];
  if (String(old) !== String(now)) store.save("wall.json", { ...all, [id]: now });
  return old.filter((r) => !now.includes(r)).map((r) => r.slice(r.indexOf(" ") + 1));
}

export function wrap(bin, p, command) {
  const mine = p.write.filter((d) => !p.write.some((w) => w !== d && within(w, d)));
  for (const d of mine) if (!p.given.includes(d)) live.add(d);
  const deny = p.deny.filter((d) => d !== p.mun);
  const shut = (d) => deny.some((x) => within(x, d));
  const opened = p.given.filter((d) => !p.write.includes(d) && shut(d));
  const way = [];
  for (const d of opened) for (let at = path.dirname(d); shut(at) && !way.includes(at); at = path.dirname(at)) way.unshift(at);
  const open = [...live, ...p.others];
  const halfOpen = (d) => within(p.mun, d) && open.some((o) => within(d, o)) && !open.some((o) => within(o, d));
  const own = [
    ...mine.filter((d) => p.given.includes(d)).map((d) => `write ${d}`),
    ...way.map((d) => `peek ${d}`), ...opened.map((d) => `open ${d}`),
    ...deny.filter((d) => mine.some((w) => within(w, d))).map((d) => `shut ${d}`),
  ];
  const back = (d) => (shut(d) ? "shut" : mine.some((w) => within(w, d)) ? "write" : "raise");
  const ends = [
    ...mine.filter((d) => p.given.includes(d) && (shut(d) || p.once.includes(d))).map((d) => `${shut(d) ? "shut" : mine.some((w) => w !== d && within(w, d)) ? "write" : "raise"} ${d}`),
    ...[...opened, ...way].map((d) => `shut ${d}`),
  ];
  const moved = !command.exact && fromShare(command, p.folder);
  const lines = [
    `cwd ${moved ? p.tmp : p.folder}`, `exes ${path.join(home, "wall", `exes-${p.id}.txt`)}`, ...ends.map((r) => `end ${r}`), ...gone(p.id, own).map((d) => `${back(d)} ${d}`),
    ...mine.map((d) => `write ${d}`), ...deny.filter((d) => !halfOpen(d)).map((d) => `keep ${d}`), ...around(p.mun, open), ...own,
    ...p.folders.map((d) => `tree ${d}`),
  ];
  const shell = path.join(root, "System32", "cmd.exe");
  lines.push(`run ${Buffer.from(command.exact || `"${shell}" /d /s /c "${moved || command}"`).toString("base64")}`);
  const dir = path.join(home, "wall");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `run-${crypto.randomBytes(6).toString("hex")}.txt`);
  fs.writeFileSync(file, lines.join("\n"));
  setTimeout(() => fs.rm(file, { force: true }, () => {}), 60000).unref();
  return { file: bin, args: [file], shell: `${file}.pid`, env: { TEMP: p.tmp, TMP: p.tmp, TMPDIR: p.tmp } };
}
