import fs from "node:fs";
import tty from "node:tty";

export function typed() {
  const { platform, versions, stdin, stdout } = process;
  if (platform !== "win32" || !versions.electron || stdin.isTTY || !stdout.isTTY || !fs.fstatSync(0).isCharacterDevice()) return stdin;
  return new tty.ReadStream(fs.openSync("\\\\.\\CONIN$", "r+"));
}

export function keyboard(input) {
  const heard = [];
  input.setRawMode(true);
  input.setEncoding("utf8");
  input.resume();
  input.on("data", (key) => heard.forEach((fn) => fn(key)));
  process.on("exit", () => input.setRawMode(false));
  return { on: (fn) => heard.push(fn) };
}
