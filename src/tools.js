import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { track, watch } from "./undo.js";
import * as box from "./box.js";

const LIMIT = 60000;

export const tools = [
  {
    name: "list_files",
    description: "List files and folders. Paths are relative to your folder. Anything outside your folder needs the user's permission, so give a reason.",
    params: { type: "object", properties: { path: { type: "string" }, reason: { type: "string" } } },
  },
  {
    name: "read_file",
    description: "Read a text file. Paths are relative to your folder. Anything outside your folder needs the user's permission, so give a reason.",
    params: { type: "object", properties: { path: { type: "string" }, reason: { type: "string" } }, required: ["path"] },
  },
  {
    name: "write_file",
    description: "Create or replace a text file. Parent folders are made for you. Anything outside your folder needs the user's permission, so give a reason.",
    params: { type: "object", properties: { path: { type: "string" }, content: { type: "string" }, reason: { type: "string" } }, required: ["path", "content"] },
  },
  {
    name: "delete_file",
    description: "Delete a file or an empty folder. Anything outside your folder needs the user's permission, so give a reason.",
    params: { type: "object", properties: { path: { type: "string" }, reason: { type: "string" } }, required: ["path"] },
  },
  {
    name: "run_command",
    description: "Run a shell command with your folder as the working directory. Times out after 2 minutes. Give a reason. If the output starts with [box], the command ran in a Linux box that holds only your folder, mounted at /work, with no internet: set internet to true when a command needs the network, and the user has to allow it. Otherwise every command needs the user's permission, because it can reach outside your folder.",
    params: { type: "object", properties: { command: { type: "string" }, reason: { type: "string" }, internet: { type: "boolean" } }, required: ["command", "reason"] },
  },
  {
    name: "computer",
    description: "Use your screen: a 1280x800 Linux desktop in your box with Firefox and a terminal. action is screenshot, click, double_click, right_click, move, drag (x,y to to_x,to_y), type (text), key (text like Return, ctrl+l, alt+Tab), scroll (x, y, direction up or down, amount) or wait (amount in seconds). x and y are pixels from the top left of the 1280x800 screen. Every action returns a new screenshot. Each screenshot costs tokens, so use files and commands when they can do the job. The user can watch and take control; your next action waits until they hand it back.",
    params: { type: "object", properties: { action: { type: "string", enum: ["screenshot", "click", "double_click", "right_click", "move", "drag", "type", "key", "scroll", "wait"] }, x: { type: "number" }, y: { type: "number" }, to_x: { type: "number" }, to_y: { type: "number" }, text: { type: "string" }, direction: { type: "string", enum: ["up", "down"] }, amount: { type: "number" } }, required: ["action"] },
  },
  {
    name: "fetch_url",
    description: "GET a web page or API over http or https and return its text. Each website needs the user's permission, so give a reason.",
    params: { type: "object", properties: { url: { type: "string" }, reason: { type: "string" } }, required: ["url", "reason"] },
  },
  {
    name: "send_message",
    description: "Post in the agent chat. 'to' is 'user' for the person using mun, another agent's name, or 'everyone'. Leave 'to' out to answer whoever wrote to you. This is the only way to reach other agents.",
    params: { type: "object", properties: { to: { type: "string" }, text: { type: "string" } }, required: ["text"] },
  },
  {
    name: "list_tasks",
    description: "Show the task board: every task that isn't done, with its id, who it's for and its status.",
    params: { type: "object", properties: {} },
  },
  {
    name: "add_task",
    description: "Put a task on the board for another agent, 'everyone' or yourself. Whoever it's for gets a chat message about it.",
    params: { type: "object", properties: { title: { type: "string" }, to: { type: "string" }, notes: { type: "string" } }, required: ["title", "to"] },
  },
  {
    name: "update_task",
    description: "Move a task on the board. status is 'todo', 'doing' or 'done'. Move yours to doing when you start and done when you finish.",
    params: { type: "object", properties: { id: { type: "string" }, status: { type: "string", enum: ["todo", "doing", "done"] } }, required: ["id", "status"] },
  },
];

const needed = Object.fromEntries(tools.map((t) => [t.name, t.params.required || []]));

export function resolve(folder, p = ".") {
  let raw = String(p).trim() || ".";
  if (raw === "~" || raw.startsWith("~/")) raw = path.join(os.homedir(), raw.slice(1));
  const full = path.resolve(folder, raw);
  let real = full;
  let rest = "";
  while (!fs.existsSync(real)) {
    rest = path.join(path.basename(real), rest);
    const up = path.dirname(real);
    if (up === real) break;
    real = up;
  }
  real = path.join(fs.realpathSync(real), rest);
  const rel = path.relative(folder, real);
  const inside = rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  return { full: real, inside, show: inside ? rel || "." : real };
}

async function gate(ctx, spot, reason, what) {
  if (spot.inside) return;
  const res = await ctx.ask({ kind: "path", target: spot.full, reason, detail: what });
  if (res !== "allow") throw new Error(`The user denied access to ${spot.full}.`);
}

function cut(text) {
  return text.length > LIMIT ? text.slice(0, LIMIT) + `\n[cut, ${text.length - LIMIT} more characters]` : text;
}

function walk(dir, base, depth, out) {
  if (out.length > 400) return;
  let items;
  try {
    items = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const it of items.sort((a, b) => a.name.localeCompare(b.name))) {
    if (it.name === "node_modules" || it.name === ".git") continue;
    const rel = path.join(base, it.name);
    out.push(it.isDirectory() ? rel + "/" : rel);
    if (it.isDirectory() && depth > 0) walk(path.join(dir, it.name), rel, depth - 1, out);
  }
}

export function tree(folder) {
  const out = [];
  walk(folder, "", 4, out);
  return out;
}

function run(command, cwd, signal, full) {
  return new Promise((done) => {
    let env = { PATH: process.env.PATH, HOME: cwd, LANG: process.env.LANG || "en_US.UTF-8", TERM: "dumb" };
    if (process.platform === "win32") Object.assign(env, { SystemRoot: process.env.SystemRoot, COMSPEC: process.env.COMSPEC });
    if (full) env = { ...process.env, TERM: "dumb" };
    const win = process.platform === "win32";
    const child = spawn(command, { cwd, env, shell: true, detached: !win, windowsHide: true });
    const kill = () => {
      try {
        if (win) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
        else process.kill(-child.pid, "SIGKILL");
      } catch {}
    };
    let text = "";
    const add = (d) => {
      if (text.length < LIMIT * 2) text += d;
    };
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    const timer = setTimeout(kill, 120000);
    signal.addEventListener("abort", kill, { once: true });
    child.on("error", (e) => add(`\n${e.message}`));
    child.on("close", (code) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", kill);
      done(`exit code ${code}${signal.aborted ? " (stopped)" : ""}\n${cut(text)}`);
    });
  });
}

export async function runTool(agent, name, input, ctx) {
  if (!needed[name]) throw new Error(`There is no tool called ${name}.`);
  if (!input || typeof input !== "object") throw new Error("The tool input was not valid JSON.");
  for (const k of needed[name]) if (typeof input[k] !== "string") throw new Error(`${name} needs '${k}' as text.`);
  const folder = agent.folder;

  if (name === "list_files") {
    const spot = resolve(folder, input.path);
    await gate(ctx, spot, input.reason, "list this folder");
    const out = [];
    walk(spot.full, "", 3, out);
    return { output: out.length ? out.join("\n") : "(empty)", label: spot.show };
  }

  if (name === "read_file") {
    const spot = resolve(folder, input.path);
    await gate(ctx, spot, input.reason, "read this file");
    return { output: cut(fs.readFileSync(spot.full, "utf8")), label: spot.show };
  }

  if (name === "write_file") {
    const spot = resolve(folder, input.path);
    await gate(ctx, spot, input.reason, "write this file");
    const had = fs.existsSync(spot.full);
    const done = track(agent, "write_file", spot.show, spot.full, spot.show);
    fs.mkdirSync(path.dirname(spot.full), { recursive: true });
    fs.writeFileSync(spot.full, input.content);
    done();
    const lines = input.content.split("\n").length;
    return { output: `${had ? "Replaced" : "Created"} ${spot.show} (${lines} lines).`, label: spot.show, note: `${had ? "edit" : "new"} · ${lines} lines`, files: true };
  }

  if (name === "delete_file") {
    const spot = resolve(folder, input.path);
    if (spot.inside && spot.show === ".") throw new Error("You can't delete your own folder.");
    await gate(ctx, spot, input.reason, "delete this");
    const stat = fs.statSync(spot.full);
    const done = track(agent, "delete_file", spot.show, spot.full, spot.show);
    if (stat.isDirectory()) fs.rmdirSync(spot.full);
    else fs.unlinkSync(spot.full);
    done();
    return { output: `Deleted ${spot.show}.`, label: spot.show, files: true };
  }

  if (name === "computer") {
    if (!box.on() || !agent.screen) throw new Error("This agent has no screen. The user can turn it on in the agent's settings once boxes are on.");
    const { image, waited } = await box.act(agent, input);
    if (waited) return { output: `The user took control of your screen and has handed it back, so ${input.action === "screenshot" ? "here is" : "your action was skipped. Here is"} the screen now.`, label: "after the user", image };
    const what = input.action === "type" ? `type "${String(input.text || "").slice(0, 40)}"` : input.action === "key" ? `key ${input.text}` : ["screenshot", "wait"].includes(input.action) ? input.action : `${input.action.replace("_", " ")} ${Math.round(input.x || 0)},${Math.round(input.y || 0)}`;
    return { output: `Done: ${what}. The screenshot follows, scaled to 1024x640; give x and y on the 1280x800 screen.`, label: what, image };
  }

  if (name === "run_command" && box.on() && !agent.full) {
    if (input.internet === true) {
      const res = await ctx.ask({ kind: "net", target: "internet", reason: input.reason, detail: input.command });
      if (res !== "allow") throw new Error("The user denied internet for this command. It can still run without internet.");
    }
    const done = watch(agent);
    const output = await box.run(agent, input.command, { signal: ctx.signal, net: input.internet === true });
    done(input.command);
    return { output: `[box${input.internet === true ? ", internet on" : ""}]\n${output}`, label: input.command, note: output.split("\n")[0], files: true };
  }

  if (name === "run_command") {
    const res = await ctx.ask({ kind: "command", target: input.command, reason: input.reason, detail: "run this command" });
    if (res !== "allow") throw new Error("The user denied this command.");
    const done = watch(agent);
    const output = await run(input.command, folder, ctx.signal, agent.full);
    done(input.command);
    return { output, label: input.command, note: output.split("\n")[0], files: true };
  }

  if (name === "fetch_url") {
    let url;
    try {
      url = new URL(input.url);
    } catch {
      throw new Error("That is not a valid URL.");
    }
    if (!/^https?:$/.test(url.protocol)) throw new Error("Only http and https URLs work.");
    const res = await ctx.ask({ kind: "web", target: url.host, reason: input.reason, detail: url.href });
    if (res !== "allow") throw new Error(`The user denied access to ${url.host}.`);
    const reply = await fetch(url, { redirect: "manual", signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20000)]) });
    if (reply.status >= 300 && reply.status < 400) {
      return { output: `Redirected (${reply.status}) to ${reply.headers.get("location")}. Fetch that URL if you still need it.`, label: url.host, note: `${reply.status}` };
    }
    const body = await reply.text();
    return { output: `HTTP ${reply.status}\n${cut(body)}`, label: url.href, note: `${reply.status}` };
  }

  if (name === "send_message") {
    const sent = ctx.message(input.to, input.text);
    return { output: sent, label: `to ${input.to}` };
  }
}
