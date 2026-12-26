import fs from "node:fs";
import path from "node:path";
import { home, within, write } from "../store.js";
import { real } from "./places.js";

const calls = {
  x64: { arch: 0xc000003e, connect: 42, socket: 41, keys: [248, 249, 250] },
  arm64: { arch: 0xc00000b7, connect: 203, socket: 198, keys: [217, 218, 219] },
}[process.arch];
const RING = [425, 426, 427];
const VSOCK = 40;
const [ALLOW, NO, NONE] = [0x7fff0000, 0x00050001, 0x00050026];

function doors() {
  try {
    const names = fs.readFileSync("/proc/net/unix", "utf8").split("\n").flatMap((l) => /^\S+ \S+ \S+ 00010000 .* @(.+)$/.exec(l)?.[1] ?? []);
    return [...new Set(names.filter((n) => /X11-unix|ICE-unix|dbus|ibus|fcitx/.test(n)).map((n) => 3 + Buffer.byteLength(n)))];
  } catch {
    return [];
  }
}

function filter() {
  const out = [];
  const op = (code, k, yes = 0, no = 0) => out.push([code, yes, no, k >>> 0]);
  const load = (at) => op(0x20, at);
  const end = (k) => op(0x06, k);
  const when = (k, then) => {
    op(0x15, k, 0, 1);
    end(then);
  };
  load(4);
  op(0x15, calls.arch, 1, 0);
  end(NONE);
  load(0);
  op(0x35, 0x40000000, 0, 1);
  end(NONE);
  for (const n of [...calls.keys, ...RING]) when(n, NONE);
  const lens = doors();
  op(0x15, calls.connect, 0, lens.length * 2 + 2);
  load(32);
  for (const n of lens) when(n, NO);
  end(ALLOW);
  op(0x15, calls.socket, 0, 3);
  load(16);
  when(VSOCK, NO);
  end(ALLOW);
  const buf = Buffer.alloc(out.length * 8);
  out.forEach(([code, yes, no, k], i) => {
    buf.writeUInt16LE(code, i * 8);
    buf.writeUInt8(yes, i * 8 + 2);
    buf.writeUInt8(no, i * 8 + 3);
    buf.writeUInt32LE(k, i * 8 + 4);
  });
  return buf;
}

function own(name, data, mode) {
  const file = path.join(home, "wall", name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file) || (data.length && !fs.readFileSync(file).equals(data))) write(file, data, mode);
  return file;
}

function sockets(p) {
  try {
    const all = fs.readFileSync("/proc/net/unix", "utf8").split("\n").flatMap((l) => /^\S+ \S+ \S+ 00010000 .* (\/.+)$/.exec(l)?.[1] ?? []);
    const hidden = [...p.homes, "/run", "/tmp", "/var/tmp", "/mnt", "/media"];
    return [...new Set(all.map(real))].filter((s) => s && ![...hidden, ...p.write].some((d) => within(d, s)) && fs.lstatSync(s, { throwIfNoEntry: false })?.isSocket());
  } catch {
    return [];
  }
}

const KEEP = ["/run/current-system", "/run/booted-system", "/run/wrappers", "/run/opengl-driver", "/run/nscd"];

const KEEPER = 'sh -c "$1" 3>&-; code=$?; echo $code >&3; exec 3>&- >/dev/null 2>&1; while :; do set -- /proc/[0-9]*; [ $# -gt 2 ] || exit $code; sleep 1; done';

const isDir = (p) => fs.statSync(p, { throwIfNoEntry: false })?.isDirectory();

const loose = (p, d) => p.write.some((w) => w !== d && within(w, d) && ![...p.lock, ...p.deny, ...p.homes].some((x) => within(w, x) && x !== w && within(x, d)) && !p.lock.some((l) => within(d, l)));

export function wrap(bin, p, command) {
  const args = ["--unshare-user", "--unshare-pid", "--unshare-ipc", "--unshare-cgroup-try", ...(p.net ? [] : ["--unshare-net"]), "--die-with-parent", "--cap-drop", "ALL", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc"];
  const shut = [];
  const empty = (d, perms = "0111") => {
    args.push("--perms", perms, "--tmpfs", d);
    shut.push(d);
  };
  for (const d of [...new Set(["/run", "/var/run", "/mnt", "/media", ...p.homes].map(real))].sort((a, b) => a.length - b.length)) if (d && isDir(d)) empty(d, ["/run", "/var/run"].includes(d) ? "0755" : "0111");
  const dns = real("/etc/resolv.conf");
  for (const f of [...KEEP, ...(dns.startsWith("/run/") ? [dns] : [])]) if (fs.existsSync(f)) args.push("--ro-bind", f, f);
  for (const s of sockets(p)) args.push("--ro-bind", "/dev/null", s);
  args.push("--bind", p.tmp, "/tmp", "--bind", p.tmp, "/var/tmp");
  const all = [...p.read.map((d) => [d, "--ro-bind"]), ...p.write.filter((d) => !loose(p, d)).map((d) => [d, "--bind"]), ...p.lock.map((d) => [d, "--ro-bind"]), ...p.deny.map((d) => [d, "no"])].sort((a, b) => a[0].length - b[0].length);
  for (const [d, how] of all) {
    if (how !== "no") args.push(how, d, d);
    else if (isDir(d)) empty(d, all.some(([x, k]) => k !== "no" && x !== d && within(d, x)) ? "0111" : "0000");
    else args.push("--ro-bind", own("none", Buffer.alloc(0), 0), d);
  }
  for (const d of shut) args.push("--remount-ro", d);
  args.push("--chdir", p.folder, "--seccomp", "4", "--", "/bin/sh", "-c", KEEPER, "sh", command);
  return { file: bin, args, open: [own("calls.bpf", filter())], keeps: true };
}
