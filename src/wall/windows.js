import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import spawn from "cross-spawn";
import { fileURLToPath } from "node:url";
import { home, within } from "../store.js";
import * as store from "../store.js";
import { user } from "./places.js";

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

const hives = ["Software\\SimonTatham", "Software\\Martin Prikryl", "Software\\OpenSSH\\Agent"];

export const spot = path.join(home, "open");
export const quote = (f) => (/\s/.test(f) ? JSON.stringify(f) : f);
export function copy(name, text = fs.readFileSync(new URL(`./${name}`, import.meta.url))) {
  const to = path.join(spot, name);
  fs.mkdirSync(spot, { recursive: true });
  if (!fs.existsSync(to) || !fs.readFileSync(to).equals(text)) store.write(to, text);
  return to;
}

function inside(dir, skip) {
  const rows = [`top ${dir}`];
  for (const it of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, it.name);
    if (!it.isDirectory() || skip.some((s) => within(s, full))) continue;
    if (skip.some((s) => within(full, s))) rows.push(...inside(full, skip));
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

// what every agent has open, so one command doesn't close it on another
function doors(id, p) {
  const all = store.load("doors.json", {});
  const now = [...p.write, ...p.read.filter((d) => within(user, d))].sort();
  const kept = Object.fromEntries(Object.entries({ ...all, [id]: now }).filter(([k]) => fs.existsSync(path.join(home, "agents", k))));
  if (JSON.stringify(kept) !== JSON.stringify(all)) store.save("doors.json", kept);
  return kept;
}

function around(top, mine) {
  return fs.readdirSync(top, { withFileTypes: true }).filter((x) => !x.isSymbolicLink()).map((x) => path.join(top, x.name)).flatMap((x) => (mine.some((m) => within(x, m)) ? (mine.includes(x) ? [] : around(x, mine)) : [x]));
}

function ways(open, base) {
  const all = new Set();
  for (const d of open) if (within(base, d)) for (let at = path.dirname(d); within(base, at); at = path.dirname(at)) all.add(at);
  return [...all.add(base)].sort((a, b) => a.length - b.length);
}

const word = (w) => (w && !/[\s"]/.test(w) ? w : `"${w.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`);
export function line(argv, list) {
  const x = spawn._parse(argv[0], argv.slice(1), { env: { ...process.env, PATH: list || process.env.PATH } });
  return x.options.windowsVerbatimArguments ? [word(x.command), ...x.args].join(" ") : [x.command, ...x.args].map(word).join(" ");
}

export function wrap(bin, p, command) {
  const mine = p.write.filter((d) => !p.write.some((w) => w !== d && within(w, d)));
  for (const d of mine) if (!p.given.includes(d)) live.add(d);
  const deny = p.deny.filter((d) => d !== p.mun);
  const shut = (d) => deny.some((x) => within(x, d));
  const opened = p.given.filter((d) => !p.write.includes(d) && shut(d));
  if (command.exact) for (const d of opened) live.add(d);
  const near = ways(opened, user).filter(shut);
  const open = [...live, ...p.others, spot];
  const halfOpen = (d) => within(p.mun, d) && open.some((o) => within(d, o)) && !open.some((o) => within(o, d));
  const own = [
    ...mine.filter((d) => p.given.includes(d)).map((d) => `write ${d}`),
    ...opened.map((d) => `open ${d}`),
    ...deny.filter((d) => mine.some((w) => within(w, d))).map((d) => `shut ${d}`),
  ];
  const back = (d) => (shut(d) ? "shut" : mine.some((w) => within(w, d)) ? "write" : "raise");
  const ends = [
    ...mine.filter((d) => p.given.includes(d) && (shut(d) || p.once.includes(d))).map((d) => `${shut(d) ? "shut" : mine.some((w) => w !== d && within(w, d)) ? "write" : "raise"} ${d}`),
    ...[...opened, ...near].map((d) => `shut ${d}`),
  ];
  const all = doors(p.id, p);
  const theirs = [...new Set([...p.others, ...Object.entries(all).filter(([k]) => k !== p.id).flatMap(([, list]) => list)])].filter((d) => !within(d, user) && !within(d, p.mun) && ![...p.write, ...p.read].some((x) => within(x, d)));
  const have = [...mine, ...p.read];
  const holds = (d) => have.some((x) => within(d, x));
  const spots = [...new Set([...Object.values(all).flat(), ...p.others, p.mun])].filter((d) => within(user, d) && d !== user).filter((d, i, list) => !list.some((x) => x !== d && within(x, d)));
  const lines = [
    `cwd ${p.folder}`, `exes ${path.join(home, "wall", `exes-${p.id}.txt`)}`, ...ends.map((r) => `end ${r}`), ...gone(p.id, own).map((d) => `${back(d)} ${d}`),
    ...[...have, ...theirs.filter(holds), p.mun, spot].map((d) => `free ${d}`), ...mine.map((d) => `write ${d}`), ...deny.filter((d) => !halfOpen(d)).map((d) => `keep ${d}`), ...inside(p.mun, open), ...own,
    ...ways(spots, user).map((d) => `way ${d}`), ...have.filter((d) => mine.includes(d) || within(user, d)).map((d) => `own ${d}`), ...theirs.filter((d) => !holds(d)).map((d) => `rest ${d}`), ...theirs.filter(holds).flatMap((d) => around(d, have)).map((d) => `bar ${d}`),
    ...hives.map((k) => `hide ${k}`), ...(p.net ? [] : ["offline yes"]), ...(p.names ? ["names yes"] : []), ...(command.exact ? ["stay yes"] : []), ...p.folders.map((d) => `tree ${d}`),
  ];
  const shell = path.join(root, "System32", "cmd.exe");
  lines.push(`run ${Buffer.from(command.exact || `"${shell}" /d /s /c "${command}"`).toString("base64")}`);
  const dir = path.join(home, "wall");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `run-${crypto.randomBytes(6).toString("hex")}.txt`);
  fs.writeFileSync(file, lines.join("\n"));
  setTimeout(() => fs.rm(file, { force: true }, () => {}), 60000).unref();
  return { file: bin, args: [file], shell: `${file}.pid`, env: { TEMP: p.tmp, TMP: p.tmp, TMPDIR: p.tmp, ...(!p.names && { NODE_OPTIONS: `--require=${quote(copy("names.cjs"))}` }) } };
}
