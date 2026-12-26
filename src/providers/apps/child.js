import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as clis from "../../clis.js";
import * as store from "../../store.js";
import { paid, Session } from "./session.js";
import { drop } from "./tools.js";

export function mistake(id, err) {
  const text = String(err.message || err).replace(/^(Internal error|Error): /, "").trim();
  if (err.code === -32000 || /(authentication|sign-?in|login) (is )?required|not (logged|signed) in|no api key|no credentials/i.test(text)) {
    clis.mark(id, { status: "signedout" });
    return clis.trouble(id, "signedout");
  }
  if (/rate.?limit|usage limit|quota|premium request|too many requests|out of (ai )?credits|\b429\b/i.test(text)) return clis.trouble(id, "limit", text.slice(0, 300));
  return clis.trouble(id, "failed", `${clis.apps[id].name} stopped. ${text.slice(0, 300)}`);
}

// one process per agent that takes json lines and answers them by id
export class Child extends Session {
  constructor(id, args) {
    super(id, args);
    this.think = args.think;
    this.names = args.tools.map((t) => t.name).join();
    this.dir = args.dir || path.join(store.agentDir(args.agent.id), id);
    this.cwd = path.join(this.dir, "home");
    this.open = new Map();
    this.n = 0;
  }

  fits({ model, think, tools }) {
    return model === this.model && think === this.think && tools.map((t) => t.name).join() === this.names;
  }

  put(name, text) {
    const file = path.join(this.dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    store.write(file, text);
    return file;
  }

  launch(args, extra, token, room) {
    fs.mkdirSync(this.cwd, { recursive: true });
    this.child = clis.run(this.id, args, { cwd: this.cwd, extra, room });
    this.child.on("error", (err) => this.quit(clis.trouble(this.id, err.code === "ENOENT" ? "missing" : "failed", err.message)));
    this.child.on("close", () => {
      drop(token);
      const last = this.child.tail.trim().split("\n").at(-1).slice(0, 300);
      this.quit(clis.trouble(this.id, /(unknown|unexpected) (option|argument)/i.test(this.child.tail) ? "old" : "closed", last));
    });
    clis.lines(this.child.stdout, (m) => this.got(m));
  }

  quit(err) {
    for (const { fail } of this.open.values()) fail(err);
    this.open.clear();
    this.gone = err;
    this.fail(err);
  }

  write(m) {
    this.child.stdin.write(`${JSON.stringify(m)}\n`);
  }

  call(m) {
    return new Promise((done, fail) => {
      if (this.gone) return fail(this.gone);
      const id = String(++this.n);
      this.open.set(id, { done, fail });
      this.write({ id, ...m });
    });
  }

  answered(id, err, result) {
    const w = this.open.get(String(id));
    this.open.delete(String(id));
    if (err) w?.fail(err);
    else w?.done(result || {});
  }

  ban(tool) {
    this.fail(clis.trouble(this.id, "tools", tool.slice(0, 100)));
    this.end();
    clis.kill(this.child);
  }

  end() {
    if (!this.child) return;
    this.child.stdin.end();
    setTimeout(() => clis.kill(this.child), 3000).unref();
  }
}

export async function begin(s, history) {
  try {
    await s.start(history && s.past(history));
    return s;
  } catch (err) {
    s.end();
    throw err;
  }
}

// a session with no tools that leaves nothing behind
export async function aside(make, args, fn, wipe) {
  const dir = path.join(clis.place(), `ask-${crypto.randomBytes(6).toString("hex")}`);
  const s = make({ agent: { id: "" }, model: "default", system: "", tools: [], think: "low", ...args, dir });
  const clean = async () => {
    await wipe?.(s);
    fs.rmSync(dir, { recursive: true, force: true });
  };
  try {
    await s.start();
    return await fn(s);
  } finally {
    s.end();
    if (s.child && !s.gone) s.child.once("close", () => clean().catch(() => {}));
    else clean().catch(() => {});
  }
}

export async function answer(s, text) {
  s.reset();
  s.active = true;
  await s.say(text, []);
  const out = await s.next();
  return { text: out.text, usage: paid(s, out.usage) };
}
