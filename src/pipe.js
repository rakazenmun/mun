import fs from "node:fs";
import spawn from "cross-spawn";
import { lines } from "./lines.js";

const MOST = 10 * 1024 * 1024;

export class Pipe {
  constructor({ file, args, cwd, env, open = [], keeps }) {
    Object.assign(this, { file, args, cwd, env, open, keeps, said: "", told: 0 });
  }

  start() {
    return new Promise((done, fail) => {
      const fds = this.open.map((f) => fs.openSync(f, "r"));
      const child = (this.child = spawn(this.file, this.args, { cwd: this.cwd, env: this.env, windowsHide: true, stdio: ["pipe", "pipe", "pipe", ...(this.keeps ? ["pipe"] : []), ...fds] }));
      for (const fd of fds) fs.closeSync(fd);
      child.on("spawn", done);
      child.on("error", (err) => {
        fail(err);
        this.onerror?.(err);
      });
      child.on("close", () => this.over());
      child.stdio[3]?.on("data", () => {
        this.over();
        child.kill("SIGKILL");
      });
      for (const s of child.stdio) s?.on("error", () => {});
      child.stderr.setEncoding("utf8").on("data", (d) => this.hear(d));
      child.stdout.setEncoding("utf8").on("data", lines((l) => this.got(l), MOST, () => child.kill("SIGKILL")));
    });
  }

  over() {
    if (this.done) return;
    this.done = true;
    this.onclose?.();
  }

  hear(d) {
    this.told += d.length;
    this.said = (this.said + d).slice(-20000);
  }

  since(at) {
    return this.told > at ? this.said.slice(at - this.told) : "";
  }

  got(line) {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return this.hear(`${line.slice(-20000)}\n`);
    }
    if (m?.jsonrpc === "2.0") this.onmessage?.(m);
  }

  send(m) {
    return new Promise((done, fail) => {
      if (this.done || !this.child?.stdin.writable) return fail(new Error("Not connected"));
      this.child.stdin.write(`${JSON.stringify(m)}\n`, () => done());
    });
  }

  async close() {
    const { child } = this;
    if (!child) return;
    const gone = new Promise((r) => (child.exitCode !== null || child.signalCode !== null ? r() : child.once("close", r)));
    const wait = () => Promise.race([gone, new Promise((r) => setTimeout(r, 2000).unref())]);
    child.stdin.end();
    for (const how of ["SIGTERM", "SIGKILL"]) {
      await wait();
      if (child.exitCode !== null || child.signalCode !== null) break;
      child.kill(how);
    }
  }
}
