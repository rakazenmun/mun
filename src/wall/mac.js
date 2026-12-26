import fs from "node:fs";
import path from "node:path";
import { within } from "../store.js";

const q = (s) => `"${s.replace(/[\\"]/g, "\\$&")}"`;
const lit = (p) => `(literal ${q(p)})`;
const sub = (p) => `(subpath ${q(p)})`;

const services = [
  "com.apple.system.opendirectoryd.libinfo", "com.apple.system.opendirectoryd.membership", "com.apple.system.notification_center", "com.apple.system.logger", "com.apple.logd", "com.apple.bsd.dirhelper",
  "com.apple.FontObjectsServer", "com.apple.fonts", "com.apple.PowerManagement.control", "com.apple.distributed_notifications@Uv3",
  "com.apple.trustd", "com.apple.trustd.agent", "com.apple.SystemConfiguration.configd", "com.apple.SystemConfiguration.DNSConfiguration", "com.apple.dnssd.service",
];

const CHROME = '#"^(org\\.chromium\\.Chromium|com\\.google\\.chrome\\.for\\.testing)[.A-Za-z]*\\.MachPortRendezvousServer\\.[0-9]+$"';

const isDir = (p) => fs.statSync(p, { throwIfNoEntry: false })?.isDirectory();

const ups = (p, top) => {
  const out = [];
  for (let at = path.dirname(p); at !== top && path.dirname(at) !== at; at = path.dirname(at)) out.push(at);
  return out;
};

function profile(p) {
  const say = ["(version 1)", "(deny default)", "(allow process-exec process-fork)", "(allow process-info* (target same-sandbox))", "(allow signal (target same-sandbox))", "(allow mach-priv-task-port (target same-sandbox))"];
  const add = (...lines) => say.push(...lines);
  add(`(allow mach-lookup ${services.map((s) => `(global-name ${q(s)})`).join(" ")})`);
  add(`(allow mach-register mach-lookup (global-name-regex ${CHROME}))`);
  add("(allow ipc-posix-shm ipc-posix-sem)", "(allow iokit-get-properties)", '(allow iokit-open (iokit-registry-entry-class "IOSurfaceRootUserClient") (iokit-registry-entry-class "RootDomainUserClient") (iokit-user-client-class "IOSurfaceSendRight"))');
  add("(allow sysctl-read)", '(allow sysctl-write (sysctl-name "kern.tcsm_enable"))', "(allow system-socket (require-all (socket-domain AF_SYSTEM) (socket-protocol 2)))");

  add("(allow file-read* file-test-existence)");
  if (!p.all) add(`(deny file-read* ${[...p.homes, "/Volumes", "/private/var/folders"].map(sub).join(" ")})`);
  add('(allow file-read* (regex #"^/private/var/folders/[^/]+/[^/]+/T/xcrun_db$"))');
  add('(allow file-write-data file-ioctl (literal "/dev/null") (literal "/dev/zero") (literal "/dev/random") (literal "/dev/urandom") (literal "/dev/dtracehelper"))', '(allow file-write* (literal "/dev/null") (regex #"^/dev/fd/"))');
  add("(allow pseudo-tty)", '(allow file-read* file-write* file-ioctl (literal "/dev/ptmx"))', '(deny file-read* file-write* file-ioctl (regex #"^/dev/ttys"))', '(allow file-read* file-write* file-ioctl (require-all (regex #"^/dev/ttys[0-9]+") (extension "com.apple.sandbox.pty")))');
  add(`(allow file-write* ${sub("/private/tmp")} ${sub("/private/var/tmp")})`, '(deny file-read* file-write* (regex #"^/private/(var/)?tmp/(tmux-|com\\.apple\\.|ssh-)"))');

  if (p.all) add(`(allow file-read* file-write* file-ioctl ${sub("/")})`);
  else add(`(allow file-read-metadata ${[...new Set([...p.read, ...p.write].flatMap((d) => ups(d, "/")))].map(lit).join(" ")})`);

  const all = p.all ? [] : [...p.read.map((d) => [d, "read"]), ...p.write.map((d) => [d, "write"]), ...p.lock.map((d) => [d, "lock"]), ...p.deny.map((d) => [d, "no"])].sort((a, b) => a[0].length - b[0].length);
  for (const [d, how] of all) add({ read: `(allow file-read* ${sub(d)})`, write: `(allow file-read* file-write* ${sub(d)})`, lock: `(deny file-write* ${sub(d)})`, no: `(deny file-read* file-write* ${sub(d)})` }[how]);
  for (const [at] of p.ways || []) add(`(allow file-read* ${lit(at)})`, `(allow file-read-metadata ${ups(at, "/").map(lit).join(" ")})`);
  for (const d of p.gits.map((g) => path.join(g, "commondir"))) add(`(deny file-write* ${lit(d)})`);
  const still = new Set([...p.write.filter(isDir), ...p.gits, ...[...p.lock, ...p.deny].flatMap((d) => p.write.filter((w) => w !== d && within(w, d)).flatMap((w) => ups(d, path.dirname(w))))]);
  add(`(deny file-write-unlink ${[...still].map(lit).join(" ")})`);

  add("(allow system-socket)");
  for (const d of p.write) add(`(allow network-bind network-inbound (local unix-socket ${sub(d)}))`, `(allow network-outbound (remote unix-socket ${sub(d)}))`);
  add('(allow network-bind network-inbound (local ip "*:*"))', ...(p.alone ? [] : ['(allow network-outbound (remote ip "localhost:*"))']));
  if (p.sites) add(`(deny network-outbound ${p.sites.map((n) => `(remote ip "localhost:${n}")`).join(" ")})`);
  if (p.net) add('(allow network-outbound (remote ip "*:*"))', '(allow network-outbound (literal "/private/var/run/mDNSResponder"))');
  return say.join("\n");
}

export function wrap(bin, p, command) {
  return { file: bin, args: ["-p", profile(p), "/bin/sh", "-c", command], env: { TMPDIR: `${p.tmp}/`, TMP: p.tmp, TEMP: p.tmp } };
}
