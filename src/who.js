import fs from "node:fs";
import os from "node:os";

const hex = (n, size) => n.toString(16).toUpperCase().padStart(size, "0");
const spot = (ip, port) => `${ip.split(".").reverse().map((n) => hex(Number(n), 2)).join("")}:${hex(port, 4)}`;
const me = process.getuid?.();
const all = () => ["tcp", "tcp6"].map((f) => `/proc/net/${f}`).filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f, "utf8")).join("\n");
const rows = (text) => text.split("\n").map((l) => l.trim().split(/\s+/)).filter((r) => r.length > 9);

export function userOf(text, ip, from, to) {
  const found = rows(text).filter((r) => r[1].endsWith(spot(ip, from)) && r[2].endsWith(spot("127.0.0.1", to)));
  const live = found.find((r) => r[9] !== "0");
  if (live) return Number(live[7]);
  return found.length ? -1 : undefined;
}

export function guard(server) {
  const { port } = server.address();
  if (process.platform !== "linux" || !me || !rows(all()).some((r) => r[1].endsWith(spot("127.0.0.1", port)) && r[3] === "0A")) return;
  server.prependListener("connection", (s) => (s.stranger = !s.remoteAddress || ![me, 0, undefined].includes(userOf(all(), s.remoteAddress, s.remotePort, port))));
}

export function user() {
  try {
    return os.userInfo().username;
  } catch {
    return String(me);
  }
}
