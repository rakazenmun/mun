import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { isUtf8 } from "node:buffer";
import { spawn, execFileSync } from "node:child_process";
import { reader } from "./oem.js";
import { fromShare, groupsUnder, kids, kidsNow, living, print, same, thisBoot } from "./procs.js";
import { track, trackAll, watch } from "./undo.js";
import * as box from "./box.js";
import * as docs from "./docs.js";
import { within, under, mine, home, addUpload, load, save } from "./store.js";
import { paced } from "./files.js";
import { flush } from "./scan.js";
import { keeper, teller } from "./output.js";
import { gitty } from "./copies.js";
import { swept } from "./git.js";
import * as gits from "./wall/repos.js";
import { cacheOf, caches, rust } from "./caches.js";
import * as wall from "./wall/wall.js";
import { whole, bytes as all } from "./providers/most.js";
import * as env from "./env.js";
import { gone } from "./shown.js";
import { into, far, items as itemsIn } from "./into.js";
import { roots, inRepo, showOf, join } from "./roots.js";
import * as small from "./small.js";
import { viewPage } from "./page/tool.js";
import { view, asksFor, ready } from "./page/view.js";
import { useSite } from "./site/tool.js";
import { use } from "./site/site.js";
import { allowed } from "./broker.js";
import * as reads from "./reads.js";
import * as seen from "./seen.js";

const LIMIT = 60000;
const MOVED = 500e6;
const big = "That page is over 32 MB, so mun didn't read it.";
export const host = { darwin: "Host commands run in sh on macOS, where Python is python3, not python.", win32: "Host commands run in cmd.exe on Windows, so use Windows commands. A program in your folder needs .\\ in front, like .\\build.bat." }[process.platform] || "Host commands run in sh on Linux.";

export const tools = [
  {
    name: "list_files",
    description: "List files and folders. Leave path out to list your own folder.",
    params: { type: "object", properties: { path: { type: "string" }, reason: { type: "string" } } },
  },
  {
    name: "read_file",
    description: "Read a text file. PDF, Word, PowerPoint and Excel files come back as their text.",
    params: { type: "object", properties: { path: { type: "string" }, reason: { type: "string" } }, required: ["path"] },
  },
  {
    name: "search_files",
    description: "Find text in the files of your folder. Gives the file, line number and line of each match, in any letter case. Put | between texts to find any of them, and .* for anything in between. path narrows it to one file or folder.",
    params: { type: "object", properties: { query: { type: "string" }, path: { type: "string" } }, required: ["query"] },
  },
  {
    name: "write_file",
    description: "Create or replace a text file. Parent folders are made for you.",
    params: { type: "object", properties: { path: { type: "string" }, content: { type: "string" }, reason: { type: "string" } }, required: ["path", "content"] },
  },
  {
    name: "edit_file",
    description: "Change part of a text file. old is the exact text from the file, spaces and line breaks included, and new replaces it. old must appear once unless all is true, which replaces every copy. Use write_file for new files or full rewrites.",
    params: { type: "object", properties: { path: { type: "string" }, old: { type: "string" }, new: { type: "string" }, all: { type: "boolean" }, reason: { type: "string" } }, required: ["path", "old", "new"] },
  },
  {
    name: "delete_file",
    description: "Delete a file or an empty folder.",
    params: { type: "object", properties: { path: { type: "string" }, reason: { type: "string" } }, required: ["path"] },
  },
  {
    name: "move_file",
    description: "Move or rename files in your folder. path is one file, or a pattern like *.jpg for every file that fits. to is the new path, or a folder like photos/, and folders are made for you.",
    params: { type: "object", properties: { path: { type: "string" }, to: { type: "string" }, reason: { type: "string" } }, required: ["path", "to"] },
  },
  {
    name: "run_command",
    description: `Run a shell command with your folder as the working directory. Times out after 2 minutes unless you set minutes, up to 30. Give a reason. Output starting with [box] ran in a Linux box that holds only your folder, mounted at /work, and has internet unless the user turned it off. Output starting with [host] ran on the user's computer, which needs the user's permission because it can reach outside your folder. ${host}`,
    params: { type: "object", properties: { command: { type: "string" }, reason: { type: "string" }, minutes: { type: "number" } }, required: ["command", "reason"] },
  },
  {
    name: "computer",
    description: "Use your screen: a 1280x800 Linux desktop in your box with Firefox and a terminal. action is screenshot, click, double_click, right_click, move, drag (x,y to to_x,to_y), type (text), key (text like Return, ctrl+l, alt+Tab), scroll (x, y, direction up or down, amount) or wait (amount in seconds). x and y are pixels from the top left of the 1280x800 screen. A terminal is always open in your folder, which is /work there, and a closed one comes back. Start apps from it with setsid, like setsid firefox &, so the terminal stays free, or right-click the desktop and pick Terminal emulator for a new one. Every action returns a new screenshot. Each screenshot costs tokens, so use files and commands when they can do the job. The user can watch and take control; your next action waits until they hand it back.",
    params: { type: "object", properties: { action: { type: "string", enum: ["screenshot", "click", "double_click", "right_click", "move", "drag", "type", "key", "scroll", "wait"] }, x: { type: "number" }, y: { type: "number" }, to_x: { type: "number" }, to_y: { type: "number" }, text: { type: "string" }, direction: { type: "string", enum: ["up", "down"] }, amount: { type: "number" } }, required: ["action"] },
  },
  {
    name: "fetch_url",
    description: "GET a web page or API over http or https. Pages come back as readable text; set raw to true for the HTML. max caps how many characters come back.",
    params: { type: "object", properties: { url: { type: "string" }, reason: { type: "string" }, raw: { type: "boolean" }, max: { type: "number" } }, required: ["url", "reason"] },
  },
  {
    name: "web_search",
    description: "Search the web with DuckDuckGo. Returns up to 8 results with title, link and a short snippet. Use fetch_url to read a result. The first search needs the user's permission.",
    params: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
  {
    name: "open_url",
    description: "Open links in the user's own browser, for pages they should see themselves.",
    params: { type: "object", properties: { urls: { type: "array", items: { type: "string" } }, reason: { type: "string" } }, required: ["urls", "reason"] },
  },
  viewPage,
  useSite,
  {
    name: "send_message",
    description: "Post in the agent chat. 'to' is 'user' for the person using mun, another agent's name, or 'everyone'. Leave 'to' out to answer whoever wrote to you. This is the only way to reach other agents. files lists paths of files in your folder to send with it, up to 10. Each one is copied into the receiver's attachments folder and the message says where.",
    params: { type: "object", properties: { to: { type: "string" }, text: { type: "string" }, files: { type: "array", items: { type: "string" } } }, required: ["text"] },
  },
  {
    name: "show_plan",
    description: "Show the user your plan and wait for their OK. Write a short numbered list of the steps you'll take. You can't change files, run commands or use the screen until they say go ahead.",
    params: { type: "object", properties: { plan: { type: "string" } }, required: ["plan"] },
  },
  {
    name: "make_agent",
    description: "Make a helper agent for a job, as the lead. It gets your API key, model and its own folder, and the job as its first message from you. Give it a short name, a role in a sentence, and the job. Only make one when no agent in the [agents] line fits the job. To give work to an agent that's already there, use send_message or add_task. It stays until the user deletes it, so reuse a helper you already made for similar work. This needs the user's permission.",
    params: { type: "object", properties: { name: { type: "string" }, role: { type: "string" }, job: { type: "string" } }, required: ["name", "role", "job"] },
  },
  {
    name: "remember",
    description: "Save a short note to your memory. Notes stay when the chat is cleared, so keep things like the user's preferences, where things are and what you learned. One fact per note.",
    params: { type: "object", properties: { note: { type: "string" } }, required: ["note"] },
  },
  {
    name: "forget",
    description: "Remove a note from your memory by its number, when it's wrong or no longer needed.",
    params: { type: "object", properties: { n: { type: "number" } }, required: ["n"] },
  },
  {
    name: "use_skill",
    description: "Read a skill from the [skills] list when it fits the job, before you start on it. args fills in what the skill asks for, like an issue number. file gives you one of the skill's other files instead.",
    params: { type: "object", properties: { name: { type: "string" }, args: { type: "string" }, file: { type: "string" } }, required: ["name"] },
  },
  {
    name: "offer_rule",
    description: "Offer the user a rule when they tell you something that should last, like \"don't ask before running tests\" or \"never touch main\". They get a card, and it only counts if they add it. how is never, ask (ask in chat first) or go (don't ask in chat), and rule is just the act, like \"Touch main\". kind and target are for the one exact command, path or site it's about, if there is one.",
    params: { type: "object", properties: { how: { type: "string", enum: ["never", "ask", "go"] }, rule: { type: "string" }, kind: { type: "string", enum: ["command", "path", "site"] }, target: { type: "string" } }, required: ["how", "rule"] },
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

// a small local model picks other tools when any of these texts change and its tokens are free, so only paid models get the short ones
const short = {
  list_files: { description: "List files and folders. Leave path out to list your own folder. Folders marked (folded) hold installed or built files, so list one by its path to look inside." },
  read_file: { description: "Read a text file. PDF, Word, PowerPoint and Excel files come back as their text. from and to are line numbers. A long file comes back as its outline or its first lines unless you give them, so find the spot with search_files first and read just the lines around it.", params: { type: "object", properties: { path: { type: "string" }, from: { type: "number" }, to: { type: "number" }, reason: { type: "string" } }, required: ["path"] } },
  send_message: { description: "Post in the agent chat. 'to' is 'user' for the person using mun, another agent's name, or 'everyone'. Leave 'to' out to answer whoever wrote to you. files lists up to 10 paths in your folder to send with it. Each one is copied into the receiver's attachments folder." },
  make_agent: { description: "Make a helper agent for a job, as the lead. It gets its own folder and the job as its first message. Give it a short name, a role in a sentence, and the job. Only make one when no agent in the [agents] line fits, and reuse a helper you already made for similar work. This needs the user's permission." },
  remember: { description: "Save a short note to your memory, one fact per note. Notes stay when the chat is cleared." },
  list_tasks: { description: "Show every task on the board that isn't done." },
  update_task: { description: "Move a task on the board." },
};

export const unsighted = {
  computer: {
    description: "Use your screen: a Linux desktop in your box with a terminal and Firefox. The terminal opens in your folder, which is /work there. The user watches it live in mun and can take control. You can't see pictures, so each action tells you in words which windows are open and what the terminal shows. action is look, type (text), key (text like Return, ctrl+c, alt+Tab) or wait (amount in seconds). type goes into the window in front and doesn't press Return. Start an app from the terminal, like setsid firefox https://example.com &. Only type what belongs in that window. Anything you want to tell the user goes in your answer, never on the screen. To read a website use fetch_url, and use your other tools for files and commands.",
    params: { type: "object", properties: { action: { type: "string", enum: ["look", "type", "key", "wait"] }, text: { type: "string" }, amount: { type: "number" } }, required: ["action"] },
  },
  view_page: {
    description: viewPage.description.replace(/ picture adds [^.]*\./, ""),
    params: { ...viewPage.params, properties: Object.fromEntries(Object.entries(viewPage.params.properties).filter(([k]) => k !== "picture")) },
  },
  use_site: {
    description: useSite.description.replace(/ picture adds [^.]*\./, ""),
    params: { ...useSite.params, properties: Object.fromEntries(Object.entries(useSite.params.properties).filter(([k]) => k !== "picture")) },
  },
};

// a local model read the first 60,000 characters of a long file and had no way to the rest
const forLong = ["list_files", "read_file"];

export const fit = (list, local, long) => list.filter((t) => (local ? long || t.name !== "search_files" : t.name !== "move_file")).map((t) => ((local && !(long && forLong.includes(t.name))) || !short[t.name] ? t : { ...t, ...short[t.name] }));

// a small model picks other tools once this is in, so it only hears it when the talk is about documents
const makes = " A path that ends in .docx, .pptx or .xlsx makes a real Word, PowerPoint or Excel file, so write its text straight there with no .md file first: markdown for Word and PowerPoint, with --- between slides, and CSV for Excel, with # and the sheet's name above each sheet and formulas like =SUM(B2:B5). edit_file changes these files too, with old taken from read_file.";
// asked for a plain letter, a small model copied these lines into it as they stand
const looks = " ![name](chart.png) puts in a picture from your folder. Only when the user wants another look, start with lines like color: navy, font: Georgia or dark: yes between two --- lines.";
export const withDocs = (t, local) => {
  // it wrote a CSV with Python and named it .xlsx
  if (local && t.name === "run_command") return { ...t, description: `${t.description} Don't use it to make Word, Excel or PowerPoint files, write_file makes them.` };
  return t.name === "write_file" ? { ...t, description: t.description.replace("a text file.", "a file.") + makes + (local ? "" : looks) } : t;
};

const needed = Object.fromEntries(tools.map((t) => [t.name, (t.params.required || []).filter((k) => t.params.properties[k].type === "string")]));

export function real(p) {
  const rest = [];
  let hops = 0;
  while (true) {
    const stat = fs.lstatSync(p, { throwIfNoEntry: false });
    if (!stat) {
      const up = path.dirname(p);
      if (up === p) break;
      rest.unshift(path.basename(p));
      p = up;
      continue;
    }
    if (!stat.isSymbolicLink()) break;
    try {
      return path.join(fs.realpathSync(p), ...rest);
    } catch {
      if (++hops > 40) throw new Error("This path has too many links in it.");
      p = path.resolve(fs.realpathSync(path.dirname(p)), fs.readlinkSync(p));
    }
  }
  return path.join(fs.realpathSync(p), ...rest);
}

export function resolve(folder, p = ".") {
  let raw = String(p).trim() || ".";
  const base = real(folder);
  if (raw === "~" || raw.startsWith("~/")) raw = path.join(os.homedir(), raw.slice(1));
  if (/^[\\/]{2}/.test(raw) || far(path.resolve(base, raw), base)) throw new Error("Network and device paths like //server/share don't work. Use a path in your folder.");
  const full = real(path.resolve(base, raw));
  const mine = real(home);
  const inside = within(base, full) && (under(mine, base) || !under(mine, full));
  const git = inside && path.relative(base, full).split(path.sep).some(gitty);
  return { full, inside, git, show: inside ? path.relative(base, full) || "." : full };
}

// several repos
function aim(a, p) {
  const all = roots(a);
  const raw = String(p ?? ".").trim();
  const at = all.length > 1 && all.find((r) => raw.toLowerCase().startsWith(`${r.name.toLowerCase()}:`));
  const rest = at && raw.slice(at.name.length + 1).trim().replace(/^[\\/]+/, "");
  const from = at || all.find((r) => r.name === a.spot) || all[0];
  const slip = all.length > 1 && meant(all, from, at ? rest : raw, !!at);
  if (slip) return slip;
  if (at) return { at, pre: `${at.name}:`, rest: `./${rest}` };
  return { at: from, pre: "", rest: raw };
}

// small models write server/src or shop:server for server:src
function meant(all, from, p, alone) {
  const [, lead, , rest = ""] = p.match(/^(?:\.?[\\/])?([\w.-]+)([\\/]+(.*))?$/) || [];
  const at = lead && !(alone && rest) && all.find((r) => r !== from && r.name.toLowerCase() === lead.toLowerCase());
  if (at && !fs.existsSync(path.join(from.folder, lead))) return { at, pre: `${at.name}:`, rest: `./${rest}` };
}

const theirs = /^(desktop|documents|downloads|pictures|music|movies|videos)$/i;

// people say Documents and mean their own, and the agent looked for one in its folder or right beside it
function homeward(folder, full) {
  const user = real(os.homedir());
  const base = real(folder);
  for (const from of [base, path.dirname(base), real(home)]) {
    if (!within(from, full)) continue;
    const [first, ...rest] = path.relative(from, full).split(path.sep);
    if (!theirs.test(first) || fs.existsSync(path.join(from, first))) continue;
    const at = fs.readdirSync(user).find((n) => n.toLowerCase() === first.toLowerCase());
    if (at) return path.join(user, at, ...rest);
  }
}

export function seek(a, p) {
  const { at, pre, rest } = aim(a, p);
  const near = resolve(at.folder, rest);
  const own = !pre && homeward(at.folder, near.full);
  const first = own ? resolve(at.folder, own) : near;
  const root = first.inside ? at : roots(a).find((r) => r !== at && resolve(r.folder, first.full).inside);
  if (!root) return { ...first, root: at };
  const spot = root === at ? first : resolve(root.folder, first.full);
  return { ...spot, root, rel: spot.show, show: showOf(root, spot.show) };
}

// a file sent along lands in attachments, and models ask for it by its bare name
function attached(a, spot) {
  if (!spot.inside || fs.existsSync(spot.full)) return spot;
  const at = seek(a, `attachments/${path.basename(spot.full)}`);
  return at.inside && fs.existsSync(at.full) ? at : spot;
}

function linkAt(a, p) {
  const { pre, rest } = aim(a, p);
  const up = seek(a, pre + path.dirname(rest));
  const full = path.join(up.full, path.basename(rest));
  if (!fs.lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) return seek(a, p);
  const rel = up.inside && path.relative(real(up.root.folder), full);
  return { ...up, full, link: true, git: up.git || (up.inside && gitty(path.basename(rest))), rel, show: up.inside ? showOf(up.root, rel) : full };
}

const { O_RDONLY, O_RDWR, O_CREAT, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants;

function still(spot) {
  const dir = path.dirname(spot.full);
  if (fs.realpathSync(dir) !== dir || !!spot.link !== !!fs.lstatSync(spot.full, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${spot.show} changed into a link while mun was using it, so mun stopped.`);
}

export function grab(spot, most) {
  still(spot);
  return into(spot, (p) => {
    const fd = fs.openSync(p, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    try {
      if (!fs.fstatSync(fd).isFile()) throw new Error(`${spot.show} isn't a file.`);
      if (!most) return fs.readFileSync(fd);
      const data = Buffer.alloc(most);
      return data.subarray(0, fs.readSync(fd, data, 0, most, 0));
    } finally {
      fs.closeSync(fd);
    }
  });
}

export function doorTo(spot) {
  still(spot);
  return into(spot, (p) => {
    const fd = fs.openSync(p, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (stat.isFile()) return { fd, size: stat.size };
    fs.closeSync(fd);
    throw new Error(`${spot.show} isn't a file.`);
  });
}

function lay(fd, data) {
  for (let at = 0; at < data.length; ) at += fs.writeSync(fd, data, at, data.length - at, at);
  fs.ftruncateSync(fd, data.length);
  return paced((flush) => flush && (fs.fsyncSync(fd), true));
}

// emptying a file before the new text was safe left it empty when the disk was full
function put(spot, data) {
  fs.mkdirSync(path.dirname(spot.full), { recursive: true });
  still(spot);
  data = Buffer.from(data);
  const firm = into(spot, (p) => {
    const old = fs.existsSync(p);
    let fd;
    try {
      fd = fs.openSync(p, O_RDWR | O_CREAT | O_NOFOLLOW | O_NONBLOCK, 0o666);
    } catch (err) {
      if (err.code === "EBUSY") throw new Error(`${spot.show} is open in another program, so it can't be changed now. Ask the user to close it there, then try again.`);
      throw err;
    }
    try {
      if (!fs.fstatSync(fd).isFile()) throw new Error(`${spot.show} isn't a file.`);
      const was = old && fs.readFileSync(fd);
      try {
        return lay(fd, data);
      } catch (err) {
        if (old) lay(fd, was);
        else fs.unlinkSync(p);
        throw err;
      }
    } finally {
      fs.closeSync(fd);
    }
  });
  if (!firm && !win) flush([spot.full]);
}

// encodings
const west = Array.from({ length: 256 }, (_, i) => String.fromCharCode(i));
west.splice(128, 32, ..."€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ");
const bytes = new Map(west.map((c, i) => [c, i]));

function open(data) {
  if (data[0] === 0xff && data[1] === 0xfe) return { text: data.toString("utf16le"), back: (s) => Buffer.from(s, "utf16le") };
  const text = data.toString("utf8");
  if (isUtf8(data)) return { text, back: (s) => Buffer.from(s) };
  if (/[^\0-\x7f\ufffd]/.test(text)) return { text };
  return { text: Array.from(data, (b) => west[b]).join(""), back: western };
}

// before it's cut to size, or half a key slips through
const textOf = (spot, data) => (env.brought(spot.full) ? env.hide(open(data).text) : open(data).text);

function unbroken(spot, text) {
  if (text.includes(gone) && env.has(before(spot) || "")) throw new Error(`Some values in ${spot.show} are hidden from you, so writing [key hidden] would lose them. Use edit_file on just the lines you want to change.`);
}

const binary = (data) => !open(data).back || (data.includes(0) && !(data[0] === 0xff && data[1] === 0xfe));

function western(text) {
  const odd = [...new Set(text)].filter((c) => !bytes.has(c));
  if (odd.length) throw new Error(`This file is in an old Windows encoding that has no ${odd.slice(0, 5).join(" ")}. Write it without ${odd.length > 1 ? "those characters" : "that character"}.`);
  return Buffer.from(Array.from(text, (c) => bytes.get(c)));
}

function filesIn(a, dir) {
  const at = seek(a, dir);
  if (!at.inside || !fs.statSync(at.full, { throwIfNoEntry: false })?.isDirectory()) return [];
  return itemsIn(at.full).filter((it) => it.isFile() && !gitty(it.name)).map((it) => it.name).sort();
}

// it listed notes and then asked for transport.md without the folder
function lost(a, spot) {
  if (fs.existsSync(spot.full)) return;
  const all = trees(a).filter((f) => !f.endsWith("/"));
  const like = all.filter((f) => path.basename(f).toLowerCase() === path.basename(spot.full).toLowerCase());
  throw new Error(`There is no ${spot.show}. ${like.length ? `Did you mean ${like.slice(0, 5).join(" or ")}?` : `Files here: ${all.slice(0, 60).join(", ") || "none"}`}`);
}

const wide = (a, p) => /\*/.test(p) || !!fs.statSync(seek(a, p).full, { throwIfNoEntry: false })?.isDirectory();

export function spread(a, p) {
  if (!wide(a, p)) return [seek(a, p)];
  const { at: root, rest, pre } = aim(a, p);
  const folder = root.folder;
  const at = String(rest).trim().replace(/\\/g, "/").replace(/^\.\//, "");
  const dir = /\*/.test(at) ? "" : resolve(folder, at).show.split(path.sep).join("/");
  const parts = at.split(/(\*+\/?)/).map((s) => (/^\*\*+\/?$/.test(s) ? ".*" : /^\*/.test(s) ? `[^/]*${s.endsWith("/") ? "/" : ""}` : s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))).join("");
  const fits = new RegExp(`^${at.includes("/") ? "" : "(?:.*/)?"}${parts}$`, "i");
  const out = [];
  walk(real(folder), "", 6, out, true);
  return out.filter((f) => !/\/( \(folded\))?$|\)$/.test(f) && !noise.test(path.basename(f)) && (dir ? dir === "." || f.startsWith(`${dir}/`) : fits.test(f))).map((f) => seek(a, pre + f)).filter((s) => s.inside && !s.git);
}

// asked to rename something everywhere, a small model gave one edit for the path *
async function everywhere(agent, input, ctx) {
  const { path: at, old } = input;
  const now = input.new;
  if (old.trim().length < 3) throw new Error("To change many files at once, old has to be at least 3 characters.");
  if (old === now) throw new Error("old and new are the same, so nothing changed.");
  const word = /^[\w$]+$/.test(old) ? new RegExp(`(?<![\\w$])${old.replace(/\$/g, "\\$")}(?![\\w$])`, "g") : null;
  const list = [];
  for (const spot of spread(agent, at)) {
    const was = before(spot);
    if (!was || was.includes("\0") || !open(grab(spot)).back) continue;
    if ((old + now).includes(gone) && env.has(was)) throw new Error(`${spot.show} has the real value where you see [key hidden]. Pick old from a part without it, and leave it out of new.`);
    const hits = word ? (was.match(word) || []).length : was.split(old).length - 1;
    if (hits) list.push({ spot, was, hits, next: word ? was.replace(word, () => now) : was.split(old).join(now) });
  }
  if (!list.length) throw new Error(`No file that fits ${at} has old in it. Files here: ${trees(agent).slice(0, 60).join(", ")}`);
  const label = `${list.length} file${list.length === 1 ? "" : "s"}`;
  const done = trackAll(agent, "edit_file", label, list.map((x) => x.spot));
  try {
    for (const { spot, next } of list) {
      const data = grab(spot);
      const text = open(data).back(next);
      put(spot, text);
      seen.edited(agent, spot.full, data, text);
    }
  } finally {
    done();
  }
  for (const x of list) ctx.help.seen.add(x.spot.full);
  return { output: `Changed ${list.map((x) => `${x.spot.show} (${x.hits} place${x.hits === 1 ? "" : "s"})`).join(", ")}.`, label, note: `edit · ${label}`, files: true, edits: list.map((x) => ({ full: x.spot.full, show: x.spot.show, rel: x.spot.rel, repo: x.spot.root, was: x.was, now: x.next })) };
}

export function moves(a, input) {
  const { pre, rest } = aim(a, input.path ?? "");
  const to = String(input.to ?? "").trim();
  const last = path.basename(rest);
  const up = pre + path.dirname(rest);
  const many = last.includes("*");
  const fits = many && new RegExp(`^${last.split(/\*+/).map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`, "i");
  const list = many ? filesIn(a, up).filter((n) => fits.test(n)).map((n) => pre + path.join(path.dirname(rest), n)) : [pre + rest];
  const dir = many || /[\\/]$/.test(to) || fs.statSync(seek(a, to).full, { throwIfNoEntry: false })?.isDirectory() || (path.extname(last) && !path.extname(to) && !fs.existsSync(seek(a, to).full));
  return list.map((f) => ({ from: seek(a, f), to: seek(a, dir ? join(to.replace(/[\\/]+$/, ""), path.basename(aim(a, f).rest)) : to) }));
}

export function written(a, file) {
  try {
    const spot = seek(a, file);
    return spot.inside && !spot.git ? before(spot) || "" : "";
  } catch {
    return "";
  }
}

function before(spot) {
  try {
    return fs.lstatSync(spot.full).size < 1e6 ? open(grab(spot)).text : undefined;
  } catch {
    return undefined;
  }
}

// a picture for a document comes from the agent's own folder and nowhere else
const picture = (agent, spot, ctx) => (src) => {
  for (const p of [path.join(path.dirname(spot.full), src), src]) {
    try {
      const at = seek(agent, p);
      if (at.inside && !at.git && !ctx.shut?.(at.show) && !env.brought(at.full) && fs.lstatSync(at.full).size < MOVED / 10) return grab(at);
    } catch {}
  }
  return null;
};

const isZip = (data) => data[0] === 0x50 && data[1] === 0x4b;

async function readDoc(spot) {
  try {
    return await docs.text(spot.full, grab(spot));
  } catch {
    return undefined;
  }
}

async function gate(ctx, spot, reason, act, what, whole) {
  if (spot.inside && !(spot.git && ["write", "delete"].includes(act))) return;
  const res = await ctx.ask({ kind: "path", target: spot.full, act, reason, detail: what, ...(spot.git && { git: true }), ...(whole && { whole }) });
  if (res !== "allow") throw new Error(`The user denied access to ${spot.full}.`);
}

const mineAt = (agent, spot, name) => within(path.join(real(home), "agents", agent.id, name), spot.full);
const temp = (agent, spot) => wall.up(agent) && mineAt(agent, spot, "tmp");
const kept = (agent, spot) => mineAt(agent, spot, "cache") || temp(agent, spot);

export function sent(list) {
  if (list == null || list === "") return [];
  if (typeof list === "string" && list.trim().startsWith("[")) {
    try {
      list = JSON.parse(list);
    } catch {}
  }
  return (Array.isArray(list) ? list : [list]).map((p) => String(p ?? "").trim()).filter(Boolean);
}

export function pack(agent, list) {
  const paths = sent(list);
  if (paths.length > 10) throw new Error("send_message can carry up to 10 files. Send the rest in another message.");
  return paths.map((p) => {
    const spot = seek(agent, p);
    if (!spot.inside) throw new Error(`${p} is outside your folder. You can only send files from your own folder, so copy it in first.`);
    if (!fs.lstatSync(spot.full, { throwIfNoEntry: false })) throw new Error(`There is no ${spot.show} in your folder.`);
    const data = grab(spot);
    if (env.brought(spot.full) || env.has(data)) throw new Error(`${spot.show} has secret values in it, so mun won't send it.`);
    return addUpload({ name: path.basename(spot.full), type: kind(spot.full), data: data.toString("base64") });
  });
}

const kinds = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".pdf": "application/pdf", ".txt": "text/plain", ".md": "text/markdown", ".csv": "text/csv", ".json": "application/json", ".html": "text/html" };

function kind(file) {
  return kinds[path.extname(file).toLowerCase()] || "application/octet-stream";
}

function cut(text) {
  return text.length > LIMIT ? text.slice(0, LIMIT) + `\n[cut, ${text.length - LIMIT} more characters]` : text;
}

const heavy = new Set(["node_modules", ".git"]);
const built = new Set(["dist", "out", "target", "vendor", "venv", ".venv", "__pycache__", ".next", ".nuxt", ".cache", ".pytest_cache", ".mypy_cache", ".gradle", "coverage", "Pods"]);

export const folded = (name) => heavy.has(name) || built.has(name) || gitty(name);

const WIDE = 1000;

function walk(dir, base, depth, out, fold, ours = mine(dir), most = 400) {
  if (out.length > most) return (out.cut ??= base);
  let items;
  try {
    items = itemsIn(dir);
  } catch {
    return;
  }
  items = items.filter((it) => !heavy.has(it.name) && !ours(path.join(dir, it.name))).sort((a, b) => a.name.localeCompare(b.name));
  const more = items.length - WIDE;
  for (const it of items.slice(0, WIDE)) {
    const rel = base ? `${base}/${it.name}` : it.name;
    const shut = fold && it.isDirectory() && built.has(it.name);
    out.push(it.isDirectory() ? rel + (shut ? "/ (folded)" : "/") : rel);
    if (it.isDirectory() && depth > 0 && !shut) walk(path.join(dir, it.name), rel, depth - 1, out, fold, ours, most);
  }
  if (more > 0) out.push(`${base ? `${base}/` : ""}(${more.toLocaleString("en-US")} more)`);
}

// a repo of 600 files took 5,000 tokens to list, most of them the same folder names over and over
const PLAIN = 60;
const ROOM = 7000;

function shelve(out) {
  if (out.length <= PLAIN) return out.join("\n");
  const last = out.filter((l) => l.startsWith("("));
  const list = out.filter((l) => !l.startsWith("("));
  const has = new Set(list.map((l) => l.slice(0, l.replace(/\/( \(folded\))?$/, "").lastIndexOf("/") + 1)));
  const dirs = new Map([["", []]]);
  for (const l of list) {
    if (has.has(l)) continue;
    const at = l.replace(/\/( \(folded\))?$/, "").lastIndexOf("/") + 1;
    dirs.set(l.slice(0, at), [...(dirs.get(l.slice(0, at)) || []), l.slice(at)]);
  }
  const line = ([dir, files]) => (dir ? `${dir}: ${files.join(", ")}` : files.join(", "));
  const rows = [...dirs].filter(([, files]) => files.length).map((d) => [d[0], line(d), d[1].length]);
  let size = rows.reduce((n, r) => n + r[1].length, 0);
  for (const r of rows.filter((r) => r[0]).sort((a, b) => b[1].length - a[1].length)) {
    if (size <= ROOM || r[2] < 20) break;
    size -= r[1].length;
    r[1] = `${r[0]}: ${r[2]} files, list ${r[0].slice(0, -1)} to see them`;
  }
  let left = ROOM * 2;
  const some = rows.findIndex((r) => (left -= r[1].length + 1) < 0);
  const more = some > 0 ? [`(${rows[some][0]} and more aren't listed here. Give a path to list one folder.)`] : last;
  return [...rows.slice(0, some > 0 ? some : rows.length).map((r) => r[1]), ...more].join("\n");
}

export function tree(folder) {
  const out = [];
  walk(real(folder), "", 4, out);
  return out;
}

export const trees = (a) => (roots(a).length < 2 ? tree(a.folder) : roots(a).flatMap((r) => [`${r.name}:/`, ...tree(r.folder).map((f) => `${r.name}:/${f}`)]));

export function spotFor(a, p) {
  const all = roots(a);
  const at = all.find((r) => r.name && p.startsWith(`${r.name}:`)) || all.find((r) => path.isAbsolute(p) && resolve(r.folder, p).inside) || all[0];
  const spot = resolve(at.folder, at.name && p.startsWith(`${at.name}:`) ? p.slice(at.name.length + 1).replace(/^\//, "") : p);
  if (!spot.inside) throw new Error("That file is outside the folder.");
  const rel = spot.show.split(path.sep).join("/");
  return { ...spot, path: at.name ? `${at.name}:/${rel}` : rel };
}

// the first part of a file for the person to read, null when it isn't text
export function glance(a, p, most = 200000) {
  const spot = spotFor(a, p);
  const size = fs.lstatSync(spot.full, { throwIfNoEntry: false })?.size;
  if (size === undefined) throw new Error("That file is gone.");
  const { text } = open(grab(spot, most));
  return { text: text.includes("\0") ? null : text, more: size > most };
}

// a fix to one line read a 50,000 character file whole and it rode along on every later call
const WHOLE = 24000;
const START = 10000;

const names = /\b(function|def|func|fn|fun|class|struct|impl|interface|module|sub)\b/;
const starts = /^(?:(?:public|private|protected|static|async|get|set|override)\s+)*[\w$]+\s*\([^)]*\)\s*\{$/;
const flow = /^(?:\}\s*)?(?:if|for|while|switch|catch|else|do|try|with|return)\b/;

// an agent read a 500 line function backwards bit by bit to find out where it was
function inside(lines, a) {
  const deep = (l) => l.search(/\S/);
  let at = a - 1;
  while (at < lines.length && deep(lines[at]) < 0) at++;
  let least = deep(lines[at] || "");
  const chain = [];
  while (least > 0 && --at >= 0) {
    const n = deep(lines[at]);
    if (n < 0 || n >= least || /^\s*[)\]}]/.test(lines[at])) continue;
    least = n;
    if (at < a - 1) chain.push(at);
  }
  if (least !== 0 || !chain.length) return "";
  const own = (i) => {
    const l = lines[i].trim();
    return !flow.test(l) && (names.test(l) || starts.test(l));
  };
  const top = chain.at(-1);
  const near = chain.find(own) ?? top;
  return [...new Set([top, near])].map((i) => `${i + 1}: ${lines[i].trim().slice(0, 120)}`).join(", ");
}

export const made = /^(?:export\s+)?(?:const|let|var)\s+[\w$]+\s*=\s*(?:async\s*)?(?:\([^)]*\)\s*=>|[\w$]+\s*=>|function\b)/;
const cases = /^(?:test|it|describe)(?:\.\w+)?\(/;
export const heads = /^(?:(?:export|default|declare|public|private|protected|internal|static|final|abstract|sealed|async|pub(?:\([^)]*\))?|unsafe|extern|inline|override|get|set)\s+)*(?:function|def|func|fn|fun|class|struct|impl|interface|trait|enum|module|sub)\b/;

// the start of a long file told the agent little, and it read on bit by bit to find its way
function outline(lines, wide = 120) {
  const all = lines.flatMap((l, i) => {
    const t = l.trim();
    if (!t || flow.test(t) || !(heads.test(t) || starts.test(t) || (t === l.trimEnd() && (made.test(t) || cases.test(t))))) return [];
    return [{ deep: l.length - l.trimStart().length, text: `${i + 1}: ${l.slice(0, wide).trimEnd()}` }];
  });
  const size = (list) => list.reduce((n, x) => n + x.text.length + 1, 0);
  const top = size(all) > START ? all.filter((x) => !x.deep) : all;
  return top.length >= 8 && size(top) <= START ? top.map((x) => x.text).join("\n") : "";
}

// one read of 700 lines filled half the memory of a small model and took it 4 minutes
const LITTLE = 12000;

export function part(text, from, to, cap = LIMIT) {
  const asked = from > 0 || to > 0;
  if (!asked && text.length <= Math.min(WHOLE, cap)) return text;
  const lines = text.split("\n");
  const parts = asked ? "" : outline(lines, cap === LITTLE ? 60 : 120);
  if (parts) return `[${lines.length} lines, too long to show whole. This is where its parts start, so read the lines you need with from and to.]\n${parts}`;
  const a = Math.max(1, Math.floor(from) || 1);
  if (a > lines.length) throw new Error(`from is past the end. The file has ${lines.length} lines.`);
  const b = Math.min(lines.length, Math.max(a, Math.floor(to) || lines.length));
  const most = asked ? cap : START;
  let end = a;
  let size = lines[a - 1].length;
  while (end < b && size + lines[end].length < most) size += lines[end++].length + 1;
  const body = lines.slice(a - 1, end).join("\n");
  const shown = body.length > most ? `${body.slice(0, most)}\n[cut, ${body.length - most} more characters in this line]` : body;
  if (a === 1 && end === lines.length) return shown;
  const where = inside(lines, a);
  return `[lines ${a} to ${end} of ${lines.length}${where && `, inside ${where}`}${end < b ? ". Find the rest with search_files, or read more with from and to" : ""}]\n${shown}`;
}

export function hasLong(folder) {
  const dirs = [real(folder)];
  for (let n = 0; dirs.length && n < 5000; ) {
    const dir = dirs.shift();
    let items = [];
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {}
    for (const it of items) {
      n++;
      const full = path.join(dir, it.name);
      if (it.isDirectory() && !heavy.has(it.name) && !built.has(it.name)) dirs.push(full);
      else if (it.isFile() && !noise.test(it.name) && isLong(full)) return true;
    }
  }
  return false;
}

function isLong(file) {
  const size = fs.lstatSync(file, { throwIfNoEntry: false })?.size || 0;
  if (size <= WHOLE || size > 2e6 || docs.isDoc(file)) return false;
  let fd;
  try {
    fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    const data = Buffer.alloc(8000);
    return !data.subarray(0, fs.readSync(fd, data, 0, 8000, 0)).includes(0);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// search
const FOUND = 60;
const EACH = 15;
const NEAR = 4;
const noise = /(^package-lock\.json|^yarn\.lock|^pnpm-lock\.yaml|\.min\.(js|css)|\.map)$/;

// a pattern from a model could hang mun so this only looks for pieces of text in order
function finder(query) {
  const low = query.toLowerCase();
  const any = low.split("|").map((s) => s.split(/\.[*+]\??|\\[swbd][*+]?/).map((p) => p.replace(/^\^|\$$/g, "").replace(/\\(.)/g, "$1").trim()).filter(Boolean)).filter((l) => l.length);
  const loose = (line) => {
    for (const list of any) {
      let at = -1;
      let i = 0;
      for (const p of list) {
        i = line.indexOf(p, i);
        if (i < 0) break;
        if (at < 0) at = i;
        i += p.length;
      }
      if (i >= 0) return at;
    }
    return -1;
  };
  // "export function compare" found nothing in a file with "export async function compare"
  const words = low.split(/[^\w$]+/).filter(Boolean);
  const order = words.length > 1 && words.length < 9 && !low.includes("|") && new RegExp(words.map((w) => `(?<![\\w$])${w.replaceAll("$", "\\$")}(?![\\w$])`).join(".*"));
  return [(line) => line.indexOf(low), loose, (line) => (order && line.length < 500 ? line.search(order) : -1)];
}

// an agent looked for two words that never share a line and learned nothing from it
const pieces = (query) => {
  const all = [...new Set(query.toLowerCase().split(/[^\w$-]+/).filter((w) => w.length > 2 && !small.common.has(w)))];
  return all.length > 1 ? all.slice(0, 8) : [];
};

function apart(query, words) {
  const some = [...words].filter(([, at]) => at.length);
  if (!some.length) return "This looks for plain text, so try a shorter piece of it.";
  const all = some.map(([, at]) => at).reduce((a, b) => a.filter((f) => b.includes(f)));
  const both = some.length > 1 && all.length ? ` ${some.length === words.size ? "All of them are" : `${some.map(([w]) => w).join(" and ")} are both`} in ${all.slice(0, 8).join(", ")}${all.length > 8 ? ` and ${all.length - 8} more` : ""}.` : "";
  return `On their own: ${[...words].map(([w, at]) => `${w} is in ${at.length || "no"} file${at.length === 1 ? "" : "s"}${at.length && at.length < 6 && !both ? ` (${at.join(", ")})` : ""}`).join(", ")}.${both}`;
}

async function search(spots, query, { signal, shut, help }) {
  const mine = real(home);
  let inner;
  const files = [];
  let kept = false;
  const add = (dir, rel) => {
    let items = [];
    try {
      items = itemsIn(dir);
    } catch {}
    for (const it of items.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, it.name);
      const show = join(rel, it.name);
      if (shut?.(show)) {
        kept = true;
        continue;
      }
      if (it.isDirectory() && !heavy.has(it.name) && !built.has(it.name) && (inner || !under(mine, full)) && files.length < 20000) add(full, show);
      else if (it.isFile() && !noise.test(it.name)) files.push({ full, show });
    }
  };
  let one = false;
  for (const spot of spots) {
    still(spot);
    inner = under(mine, spot.full);
    const base = spot.show === "." ? "" : spot.show.split(path.sep).join("/");
    one = !fs.statSync(spot.full).isDirectory();
    if (!one) add(spot.full, base);
    else files.push({ full: spot.full, show: base });
  }
  const tests = finder(query);
  const hits = tests.map(() => []);
  const words = new Map(pieces(query).map((w) => [w, []]));
  const end = Date.now() + 20000;
  let early = false;
  const wide = [];
  for (const [n, f] of files.entries()) {
    if (n % 50 === 49) await new Promise((go) => setImmediate(go));
    if (signal?.aborted || Date.now() > end) {
      early = true;
      break;
    }
    let data;
    let utf16;
    try {
      const big = fs.lstatSync(f.full).size > 2e6;
      data = grab(f, big && 8000);
      utf16 = data[0] === 0xff && data[1] === 0xfe;
      if (big && (utf16 || !data.includes(0)) && !docs.isDoc(f.show)) wide.push(f.show);
      if (big) continue;
    } catch {
      continue;
    }
    if (!utf16 && data.subarray(0, 8000).includes(0)) continue;
    const lines = textOf(f, data).split("\n");
    if (words.size && !hits.some((h) => h.length)) {
      const low = lines.join("\n").toLowerCase();
      for (const [w, at] of words) if (low.includes(w)) at.push(f.show);
    }
    tests.forEach((fits, k) => {
      if (hits.slice(0, k).some((h) => h.length)) return;
      const got = [];
      lines.forEach((l, i) => {
        const at = fits(l.toLowerCase());
        if (at >= 0) got.push([i + 1, l.length > 200 ? l.slice(Math.max(0, at - 60), Math.max(0, at - 60) + 200) + "…" : l.trim()]);
      });
      if (got.length) hits[k].push({ show: f.show, got, ...(help && { lines }) });
    });
  }
  const count = (l) => l.reduce((n, f) => n + f.got.length, 0);
  let list = hits.find((h) => h.length) || [];
  const all = count(list);
  const word = new RegExp(`${/^\w/.test(query) ? "(?<![\\w$])" : ""}${query.replace(/[^\w\s]/g, "\\$&")}${/\w$/.test(query) ? "(?![\\w$])" : ""}`);
  const exact = all > FOUND ? list.map((f) => ({ ...f, got: f.got.filter(([, l]) => word.test(l)) })).filter((f) => f.got.length) : [];
  const alone = exact.length && count(exact) < all;
  if (alone) list = exact;
  const most = help ? FOUND / 2 : FOUND;
  let left = most;
  // a small model read hundreds of lines around the one it found
  if (help && count(list) <= NEAR) {
    for (const f of list) f.near = [...new Set(f.got.flatMap(([n]) => Array.from({ length: 11 }, (_, i) => n - 5 + i)))].filter((n) => n > 0 && n <= f.lines.length).map((n) => `${n}: ${f.lines[n - 1].slice(0, 200)}`);
  }
  const out = [];
  for (const f of list) {
    if (left <= 0) break;
    const some = f.got.slice(0, Math.min(one ? most : EACH, left));
    left -= some.length;
    if (f.near) {
      out.push(`${f.show}\n${f.near.join("\n")}`);
      continue;
    }
    out.push(`${f.show}\n${some.map(([n, l]) => `${n}: ${l}`).join("\n")}${f.got.length > some.length ? `\n(${f.got.length - some.length} more in this file)` : ""}`);
  }
  const shown = most - left;
  const head = [wide.length && `[Files over 2 MB aren't searched: ${wide.slice(0, 5).join(", ")}${wide.length > 5 ? ` and ${wide.length - 5} more` : ""}.]`, kept && "[The user's rules keep you out of some files, so this left them out.]", shown < all && `[${all} lines match and this shows ${shown}${alone ? ", where it stands on its own" : ""}. Search for something longer${one ? "" : " or give a path"}.]`, early && "[The search stopped early because it took too long. Give a path.]"].filter(Boolean);
  if (!out.length) out.push(`No line has that. ${apart(query, words)}`);
  return { all, text: [...head, ...out].join("\n") };
}

// commands outlive a crash because they run in their own group so mun kills them next time it opens
const jobs = new Map();
const since = Math.round(Date.now() / 1000 - os.uptime());
const boot = thisBoot || since;
const thisRun = (j) => j.boot === boot || Math.abs(j.boot - since) < 5;
const LONGEST = Number(process.env.MUN_COMMAND_LIMIT) || 120000;
const MOST = 30;
const longest = (minutes) => (minutes > 0 ? Math.min(minutes, MOST) * 60000 : LONGEST);
const win = process.platform === "win32";
const SEEN = 5000;
let pulse = null;

const keepJobs = () => save("commands.json", [...jobs.values()]);

function note(child, on) {
  if (on) jobs.set(child.pid, { pid: child.pid, at: Date.now(), print: print(child.pid), ...on, ...(win && { seen: Date.now() }) });
  else jobs.delete(child.pid);
  for (const j of jobs.values()) if (j.left && !win && !alive(j.pid)) jobs.delete(j.pid);
  keepJobs();
  if (win) pulse ||= setInterval(beat, SEEN).unref();
}

function beat() {
  const on = [...jobs.values()].filter((j) => !j.left);
  for (const j of on) j.seen = Date.now();
  if (on.length) return keepJobs();
  clearInterval(pulse);
  pulse = null;
}

const born = (j) => [j.shell || j.pid, j.at - 3000, (j.seen || j.at) + SEEN + 1000];
const endOrphans = async (j) => (await kids(...born(j))).forEach(killGroup);
const endNow = (j) => kidsNow(...born(j)).forEach(killGroup);

function killGroup(pid) {
  try {
    if (win) spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true }).on("error", () => {});
    else process.kill(-pid, "SIGKILL");
  } catch {}
}

// a program can move itself out of its group, and then stop left it running
const killAll = (pid) => [pid, ...groupsUnder(pid)].forEach(killGroup);

function alive(pid) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function sweep() {
  const left = load("commands.json", []);
  if (!left.length) return;
  for (const j of left) {
    try {
      // the shell of a background command is gone so its start time can't be checked, but its group number isn't reused while it runs
      if (!(j.left && !win && thisRun(j)) && !same(j.pid, j.at, j.print)) endNow(j);
      else if (win) execFileSync("taskkill", ["/pid", String(j.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      else killAll(j.pid);
    } catch {}
  }
  save("commands.json", [...jobs.values()]);
}

export const holding = (id) => [...jobs.values()].some((j) => j.id === id);

// what a command left running ends when its agent stops or mun quits
export async function endLeft(id) {
  const left = [...jobs.values()].filter((j) => j.left && (!id || j.id === id));
  if (!left.length) return;
  if (win) await Promise.all(left.map(endOrphans));
  else for (const j of left) killGroup(j.pid);
  for (const j of left) if (jobs.get(j.pid) === j) jobs.delete(j.pid);
  keepJobs();
}

// the app lives on for a moment after this, and an agent whose command just ended went on and started another one
let bye = false;
export const stay = () => bye && new Promise(() => {});

process.on("exit", () => {
  bye = true;
  const left = [...jobs.values()];
  for (const j of left) {
    if (win && j.left) endNow(j);
    else killAll(j.pid);
    jobs.delete(j.pid);
  }
  if (left.length) keepJobs();
});

// windows can take 10 seconds to say what a test left running, and the result is known before that
let looking = null;
export const looked = () => looking;

function lookFor(j) {
  const mine = Promise.all([looking, endOrphans(j)]).then(() => {
    if (looking === mine) looking = null;
    if (jobs.get(j.pid) !== j) return;
    jobs.delete(j.pid);
    keepJobs();
  });
  looking = mine;
}

export const paths = new Map();
const folders = ["SystemRoot", "COMSPEC", "PSModulePath", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"];

// npm ci behind a company proxy or with a private registry needs these, and the user picked the command
const own = ["HOME", "USER", "TMPDIR", "SSH_AUTH_SOCK", "http_proxy", "https_proxy", "no_proxy", "all_proxy", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "PIP_CERT", "GIT_SSL_CAINFO", "npm_config_registry", "NPM_CONFIG_USERCONFIG", "PNPM_HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "ProgramFiles", "ProgramFiles(x86)", "ProgramData", "PATHEXT", "PROCESSOR_ARCHITECTURE"];
const likeYours = () => Object.fromEntries(own.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));

export function run(command, cwd, signal, full, id, most = LONGEST, by = id, w = null, show = null) {
  if (bye) return stay();
  if (signal.aborted) return Promise.resolve("stopped\n");
  return new Promise((done) => {
    const user = full === "user";
    let env = { ...(by && !user && { ...caches(w?.p?.cache || cacheOf(by), cwd), ...rust() }), PATH: paths.get(by) || process.env.PATH, HOME: cwd, LANG: process.env.LANG || "en_US.UTF-8", TERM: "dumb" };
    // windows powershell takes about 20s to start without psmodulepath and its list of commands
    if (win) {
      for (const k of folders) env[k] = process.env[k];
      env.PSModuleAnalysisCachePath = process.env.PSModuleAnalysisCachePath || `${process.env.LOCALAPPDATA}\\Microsoft\\Windows\\PowerShell\\ModuleAnalysisCache`;
      if (by) env.APPDATA = path.join(cacheOf(by), "roaming");
    }
    // husky would switch on hooks in the config your own copy shares
    if (user) Object.assign(env, likeYours(), { HUSKY: "0" });
    else if (full) env = { ...process.env, TERM: "dumb" };
    if (win) env.NoDefaultCurrentDirectoryInExePath = "1";
    if (command.env) env = { ...command.env };
    if (w) Object.assign(env, w.env);
    env.MUN_INSIDE = home;
    const open = (w?.open || []).map((f) => fs.openSync(f, "r"));
    const moved = !w && !command.file && fromShare(command, cwd);
    const child = w
      ? spawn(w.file, w.args, { cwd, env, detached: !win, windowsHide: true, stdio: ["ignore", "pipe", "pipe", w.keeps ? "pipe" : "ignore", ...open] })
      : spawn(moved || command.file || command, command.args || [], { cwd: moved ? os.tmpdir() : command.cwd || cwd, env, shell: !command.file, detached: !win, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    for (const fd of open) fs.closeSync(fd);
    if (child.pid) note(child, {});
    const kill = () => killAll(child.pid);
    const out = keeper();
    const live = teller(show, out);
    const add = (d) => (out.add(d), live.more());
    for (const s of [child.stdout, child.stderr]) {
      if (!win) s.setEncoding("utf8").on("data", add);
      else {
        const old = reader();
        s.on("data", (d) => add(old.add(d))).on("end", () => add(old.end()));
      }
    }
    let late = false;
    let over = false;
    const ring = () => {
      late = true;
      kill();
    };
    let timer = setTimeout(ring, most);
    let spent = 0;
    let since = Date.now();
    if (w?.who) w.who.hold = (on) => {
      if (on) spent += Date.now() - since;
      else since = Date.now();
      clearTimeout(timer);
      if (!on && !over) timer = setTimeout(ring, Math.max(5000, most - spent));
    };
    signal.addEventListener("abort", kill, { once: true });
    child.on("error", (e) => add(`\n${e.message}`));
    const end = (code, held) => {
      if (over || bye) return;
      over = true;
      clearTimeout(timer);
      live.end();
      signal.removeEventListener("abort", kill);
      const shell = w?.shell && Number(fs.existsSync(w.shell) && fs.readFileSync(w.shell, "utf8"));
      if (w?.shell) fs.rmSync(w.shell, { force: true });
      const look = !id && win && held;
      if (look) lookFor(Object.assign(jobs.get(child.pid), { left: true, shell }));
      else if (!id) kill();
      const left = id && held && !signal.aborted && !late;
      if (w?.who) w.who.left = left;
      if (child.pid && !look) note(child, left && (win || alive(child.pid)) && { left: true, boot, id, at: jobs.get(child.pid)?.at, shell });
      const how = signal.aborted ? "stopped" : late ? `stopped after ${Math.round(most / 1000)} seconds` : `exit code ${code}`;
      done(`${how}\n${out.text()}${left ? "\n[mun] The command ended, but something it started is still running." : ""}`);
    };
    // a server started with & kept the output open so the agent hung on it, and Stop couldn't end that either
    child.on("exit", (code) => setTimeout(end, 1000, code, true));
    child.stdio[3]?.once("data", (code) => setTimeout(end, 1000, parseInt(code), true));
    child.on("close", async (code) => {
      // a server started with its output sent to a file closes this too, and Stop has to know about it
      const more = !win && alive(child.pid) && (await new Promise((r) => setTimeout(r, 200)), living(child.pid));
      end(code, more);
      if (jobs.get(child.pid)?.left && !alive(child.pid)) note(child, false);
      if (w?.who?.left && !alive(child.pid)) wall.done(w.who);
    });
  });
}

async function walled(agent, { command, reason, saw, most }, ctx, sweep) {
  const { folder } = agent;
  const { held } = ctx;
  await wall.online();
  if (held && !wall.up(agent)) throw new Error("The wall went off just now, so mun didn't run this. Run it again and mun asks the user.");
  if (!wall.up(agent) || allowed(agent, "command", command, wall.LOOSE)) return run(command, folder, ctx.signal, agent.full, agent.id, most, agent.id, null, ctx.show);
  const more = [];
  const tidy = [];
  let net;
  let said = "";
  let who;
  const spots = wall.folders(agent);
  spots.forEach((f) => gits.begin(f));
  try {
    for (let tries = 0; ; tries++) {
      // the way out closes when nothing uses it, like while you're away from an ask
      if (tries) await wall.online();
      const w = wall.build(agent, folder, command, { more, net, saw, list: paths.get(agent.id) });
      who = w.who;
      if (who) Object.assign(who, { ...(!tries && { once: new Set() }), late: false, no: new Map(), ask: (key, url, rule) => site(ctx, agent, key, url, rule, reason, command) });
      said = await run(command, folder, ctx.signal, false, agent.id, most, agent.id, w, ctx.show);
      const open = who ? await Promise.all(who.waits.values()) : [];
      if ((who?.late || open.some(Boolean)) && tries < 4 && !ctx.signal.aborted && !/^exit code 0\n/.test(said)) continue;
      const no = who && [...who.no.keys()];
      const out = said + sweep() + (no?.length ? `\n[mun] The user said no to ${no.join(", ")}, so leave ${no.length > 1 ? "them" : "it"} alone.` : "");
      const stop = wall.stopped(said, w.p);
      if (!stop || ctx.signal.aborted) return out;
      const line = wall.told(stop);
      if (no?.length && stop.kind === "net") return out;
      if (stop.kind === "note" || tries > 3 || (stop.act !== "write" && /^exit code 0\n/.test(said))) return `${out}\n[mun] ${line}`;
      const res = await ctx.ask({ ...wall.asking(stop, command), repo: agent.spot, reason }).catch((err) => err.message);
      if (res !== "allow") return `${out}\n[mun] ${line} ${res === "deny" ? "The user said no, so leave it alone." : res}`;
      if (stop.kind === "loose") return (said = await run(command, folder, ctx.signal, false, agent.id));
      if (stop.kind === "net") net = true;
      else {
        tidy.push(wall.prepare(stop));
        more.push({ kind: "path", target: stop.target, act: stop.act, dir: stop.dir });
      }
    }
  } finally {
    if (who) who.left ? wall.again(who) : wall.done(who);
    spots.forEach((f) => gits.end(f, holding(agent.id)));
    for (const fn of tidy) fn(said);
  }
}

async function site(ctx, agent, target, detail, rule, reason, command) {
  if (rule) ctx.rule = rule.text;
  return (await ctx.ask({ kind: "web", target, detail, repo: agent.spot, reason, command })) === "allow";
}

// a server the agent left running could swap a file for a link after the check
const peek = (at, quick, ctx) => run(quick, at.folder, ctx.signal, false, at.id, LONGEST, at.id, wall.up(at) ? wall.build(at, at.folder, quick.line, { net: false, list: paths.get(at.id) }) : null);

// whether runTool asks the user itself
export function asks(agent, name, input) {
  if (name === "run_command") return !box.on() || (agent.full && input.where !== "box");
  if (name === "move_file") return moves(agent, input).some((m) => [m.from, m.to].some((x) => !x.inside || x.git));
  if (["write_file", "edit_file", "delete_file"].includes(name)) {
    const spot = (name === "delete_file" ? linkAt : seek)(agent, box.on() ? input.path : wall.temp(agent, input.path));
    return (!spot.inside && !temp(agent, spot)) || spot.git;
  }
  if (name === "view_page") return asksFor(agent, input.page);
  if (name === "use_site") return !!input.page;
  return ["fetch_url", "open_url", "web_search"].includes(name) || name.startsWith("mcp_");
}

// a small model got the spaces wrong and read the whole file again to find out
function near(text, old, inside) {
  const flat = (s) => s.replace(/\s+/g, " ").trim();
  const want = old.split("\n").map(flat).filter(Boolean);
  const lines = text.split("\n");
  const seen = lines.map(flat);
  const end = Date.now() + 300;
  for (let i = 0; want.length && i < lines.length && Date.now() < end; i++) {
    if (seen[i] !== want[0]) continue;
    let j = i;
    let k = 0;
    while (j < lines.length && k < want.length && (!seen[j] || seen[j] === want[k])) if (seen[j++]) k++;
    if (k === want.length) return `Only the spaces or line breaks differ. The file has this at line ${i + 1}, so copy it from here:\n${cut(lines.slice(i, j).join("\n"))}`;
  }
  const like = inside && close(seen, old.split("\n").map(flat));
  if (like) return `The file is closest at line ${like.at + 1}. Copy old from here:\n${cut(lines.slice(like.at, like.end).join("\n"))}`;
  return "Read those lines again and copy the text exactly, spaces and line breaks included.";
}

function close(lines, old) {
  const want = new Map(old.map((l, k) => [l, k]).filter(([l]) => /\w{2}/.test(l)));
  const span = old.length + 5;
  const at = lines.map((l) => want.get(l));
  const count = new Map();
  let best = null;
  for (let i = at.length - 1; i >= 0; i--) {
    const gone = at[i + span];
    if (gone !== undefined && count.set(gone, count.get(gone) - 1).get(gone) === 0) count.delete(gone);
    if (at[i] === undefined) continue;
    count.set(at[i], (count.get(at[i]) || 0) + 1);
    if (count.size >= (best?.n || 1)) best = { n: count.size, i };
  }
  if (!best || best.n * 2 < want.size) return null;
  const from = Math.max(0, best.i - at[best.i]);
  return { at: from, end: Math.min(lines.length, from + span) };
}

// agents opened the page they just made with the link tools and got no hint of the right one
function better(a, link) {
  const file = String(link).trim().replace(/^file:\/\/(?:localhost)?/i, "").replace(/[?#].*$/, "");
  for (const p of [file, file.replace(/^[\\/]+/, "")]) {
    let spot;
    try {
      spot = seek(a, p);
    } catch {
      continue;
    }
    if (!spot.inside || !fs.statSync(spot.full, { throwIfNoEntry: false })?.isFile()) continue;
    return /\.html?$/i.test(p) && ready() ? ` ${spot.show} is a page in your folder, so open it with view_page and page set to ${spot.show}.` : ` ${spot.show} is a file in your folder, so read it with read_file.`;
  }
  return "";
}

function browse(url) {
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : ["xdg-open", [url]];
  spawn(cmd, args, { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
}

const marks = { nbsp: " ", lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };

function decode(text) {
  return text.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
    if (e[0] !== "#") return marks[e.toLowerCase()] ?? m;
    const hex = /x/i.test(e[1]);
    const n = parseInt(e.slice(hex ? 2 : 1), hex ? 16 : 10);
    return n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });
}

function page(data, kind) {
  const name = /charset=["']?([\w-]+)/i.exec(kind)?.[1] || /<meta[^>]+charset=["']?([\w-]+)/i.exec(data.toString("latin1", 0, 2000))?.[1];
  try {
    return new TextDecoder(name).decode(data);
  } catch {
    return data.toString("utf8");
  }
}

function drop(html, open, close) {
  let out = "";
  let at = 0;
  for (;;) {
    open.lastIndex = at;
    const from = open.exec(html)?.index;
    if (from === undefined) break;
    close.lastIndex = from;
    if (!close.exec(html)) break;
    out += `${html.slice(at, from)} `;
    at = close.lastIndex;
  }
  return out + html.slice(at);
}

export function readable(html) {
  const title = decode(/<title[^<>]*>([^<]*)<\/title>/i.exec(html)?.[1].trim() || "");
  for (const t of ["script", "style", "noscript", "svg", "template", "head"]) html = drop(html, new RegExp(`<${t}\\b`, "gi"), new RegExp(`</${t}>`, "gi"));
  const text = decode(drop(html, /<!--/g, /-->/g)
    .replace(/<li\b[^<>]*>/gi, "\n- ")
    .replace(/<(br|hr|\/?(p|div|h\d|tr|ul|ol|section|article|header|footer|main|nav|pre|blockquote|table))\b[^<>]*>/gi, "\n")
    .replace(/<[^<>]+>/g, " "))
    .replace(/[ \t\f\r\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return title ? `${title}\n\n${text}` : text;
}

// search
export const SEARCH = process.env.MUN_SEARCH_URL || "https://html.duckduckgo.com/html/";

export function results(html) {
  const out = [];
  for (const part of html.split(/(?=<div[^>]+class="[^"]*\bresult\b)/).slice(1)) {
    if (/^<div[^>]*result--ad/.test(part)) continue;
    const a = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(part);
    if (!a) continue;
    let link = decode(a[1]);
    const real = /[?&]uddg=([^&]+)/.exec(link);
    if (real) link = decodeURIComponent(real[1]);
    if (link.startsWith("//")) link = "https:" + link;
    const snip = /class="result__snippet"[^>]*>([\s\S]*?)<\/(a|div)>/.exec(part);
    out.push({ title: decode(a[2].replace(/<[^>]+>/g, "")).trim(), link, text: snip ? decode(snip[1].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim() : "" });
    if (out.length === 8) break;
  }
  return out;
}

function onScreen({ front, open, terms }) {
  const rest = open.filter((x) => x !== front);
  return [
    `The user sees it live in mun. You can't see pictures, so this is what's on it in words.`,
    front ? `Window in front: ${front}` : "No window is in front.",
    rest.length && `Other windows: ${rest.join(", ")}`,
    ...terms.map((t) => `The terminal shows:\n${t}`),
  ].filter(Boolean).join("\n");
}

const held = (spot) => (docs.held(spot.full) ? [`${spot.show} looks open in another program, and there it doesn't have this change yet. Tell the user to close it there and open it again, since saving it there would undo this change.`] : []);

async function editDoc(agent, input, ctx, spot, data) {
  const kind = docs.kindOf(spot.full);
  const clean = (s) => (ctx.help ? small.unfold(s) : s).replace(/\r\n?/g, "\n");
  const [old, now] = [clean(input.old), clean(input.new)];
  if (!old) throw new Error("old is empty. Copy the exact text to replace from what read_file gives for this file.");
  if (old === now) throw new Error("old and new are the same, so nothing changed.");
  const got = await docs.change(spot.full, data, old, now, input.all, picture(agent, spot, ctx));
  if (now.includes(gone) && env.has(got.was)) throw new Error(`${spot.show} has the real value where you see [key hidden]. Pick old from a part without it, and leave it out of new.`);
  if (!got.hits) throw new Error(ctx.help && (await docs.made(data)) ? small.again(ctx.help, spot, got.was, `Couldn't find old in ${spot.show}.`, near(got.was, old, true), now) : `Couldn't find old in ${spot.show}. ${near(got.was, old, spot.inside)}`);
  if (!got.data) throw new Error(`old appears ${got.hits} times in ${spot.show}. Add nearby text so it appears once, or set all to true.`);
  if (!data.equals(grab(spot))) throw new Error(`${spot.show} changed while mun was editing it, so nothing was written. Read it again first.`);
  ctx.help?.seen.add(spot.full);
  const done = track(agent, "edit_file", spot.show, spot.full, spot.show);
  put(spot, got.data);
  seen.edited(agent, spot.full, data, got.data);
  const change = done();
  const places = `${got.hits} place${got.hits === 1 ? "" : "s"}`;
  return { output: [`Changed ${places} in ${spot.show}, ${kind === "Excel" ? "an" : "a"} ${kind} file.`, ...got.notes, ...held(spot)].join(" "), label: spot.show, note: `edit · ${places}`, files: true, change };
}

export async function runTool(agent, name, input, ctx) {
  if (!needed[name]) throw new Error(`There is no tool called ${name}.`);
  if (!input || typeof input !== "object") throw new Error("The tool input was not valid JSON.");
  for (const k of needed[name]) if (typeof input[k] !== "string") throw new Error(`${name} needs '${k}' as text.`);
  if (typeof input.path === "string" && !box.on()) input = { ...input, path: wall.temp(agent, input.path) };
  const repos = roots(agent);
  const every = repos.length > 1 && !String(input.path || "").trim();
  // a command in a box can reach every folder of its agent
  const sweepAll = () => [...new Set(repos.map((r) => swept(r.folder)))].join("");

  if (name === "list_files" && every) {
    const lists = repos.map((r) => {
      const out = [];
      walk(real(r.folder), "", 3, out, !ctx.local, undefined, Math.round(3000 / repos.length));
      if (out.cut) out.push(`(${r.name}:${out.cut}/ and more aren't listed here. Give a path to list one folder.)`);
      return `${r.name}:\n${shelve(out) || "(empty)"}`;
    });
    return { output: lists.join("\n\n"), label: repos.map((r) => r.name).join(", ") };
  }

  if (name === "list_files") {
    const spot = seek(agent, input.path);
    if (!kept(agent, spot)) await gate(ctx, spot, input.reason, "list", "list this folder");
    still(spot);
    const out = [];
    walk(spot.full, "", 3, out, !ctx.local, undefined, 3000);
    if (out.cut) out.push(`(${out.cut}/ and more aren't listed here. Give a path to list one folder.)`);
    return { output: shelve(out) || "(empty)", label: spot.show };
  }

  if (name === "read_file") {
    const spot = attached(agent, seek(agent, input.path));
    if (!kept(agent, spot)) await gate(ctx, spot, input.reason, "read", "read this file");
    if (ctx.help && spot.inside) lost(agent, spot);
    const data = grab(spot);
    const text = docs.isDoc(spot.full) ? await docs.text(spot.full, data) : textOf(spot, data);
    seen.saw(agent, spot.full, data);
    ctx.help?.seen.add(spot.full);
    return { output: ctx.local ? cut(text) : part(text, Number(input.from), Number(input.to), ctx.help ? LITTLE : LIMIT), label: spot.show };
  }

  if (name === "search_files") {
    if (!input.query.trim()) throw new Error("search_files needs some text to look for.");
    if (input.query.length > 1000) throw new Error("Keep the query under 1,000 characters.");
    const spots = every ? repos.map((r) => seek(agent, `${r.name}:`)) : [seek(agent, input.path)];
    if (!spots.every((s) => s.inside)) throw new Error("search_files only looks in your own folder. Use run_command to search anywhere else.");
    let { all: n, text } = await search(spots, input.query.trim(), ctx);
    if (!n && !every && spots[0].rel !== ".") {
      const more = await search([seek(agent, spots[0].root?.name ? `${spots[0].root.name}:` : ".")], input.query.trim(), ctx);
      if (more.all) text = `Nothing in ${spots[0].show.replaceAll(path.sep, "/")} has that, but these do:\n${more.text}`;
    }
    return { output: text, label: input.query, note: `${n} line${n === 1 ? "" : "s"}` };
  }

  if (name === "write_file") {
    const spot = seek(agent, input.path);
    const kind = docs.kindOf(spot.full);
    const next = docs.newer(spot.full);
    if (next) throw new Error(`mun makes ${next} files, so name it ${path.basename(spot.full).replace(/\.\w+$/, next)}.`);
    if (!kind && small.packed.test(spot.full)) throw new Error(ctx.help ? small.fake(spot.show, "") : `write_file only writes text, so ${path.basename(spot.full)} would come out broken. To copy or rename a file, use run_command.`);
    if (!temp(agent, spot)) await gate(ctx, spot, input.reason, "write", "write this file", true);
    const had = fs.existsSync(spot.full);
    if (had && fs.statSync(spot.full).isDirectory()) throw new Error("That path is a folder. Add the file's name to the end of it.");
    // asked to rename a photo, a model wrote one line of text over it
    const old = had && kind && isZip(grab(spot)) ? grab(spot) : null;
    if (old && !(await docs.made(old))) throw new Error(`${spot.show} wasn't made in mun, or something else changed it since, and writing would lose how it looks. Change its words with edit_file, or write to a new name.`);
    if (had && !old && !input.content.includes("\0") && binary(grab(spot))) throw new Error(`${spot.show} isn't text, and writing would replace all of it. To copy or rename a file, use run_command.`);
    unbroken(spot, input.content);
    const clash = had && seen.clash(agent, spot.full, spot.show, grab(spot));
    if (clash) throw new Error(clash);
    const was = had ? (kind ? await readDoc(spot) : before(spot)) : null;
    if (kind && input.content.includes(gone) && env.has(was || "")) throw new Error(`Some values in ${spot.show} are hidden from you, so writing [key hidden] would lose them. Use edit_file on just the lines you want to change.`);
    if (ctx.help) {
      const stop = (!kind && small.fake(spot.show, input.content)) || small.byHand(ctx.help, spot.show) || small.blind(ctx.help, spot, was);
      if (stop) throw new Error(stop);
      input = { ...input, content: small.unfold(input.content, spot.show) };
      if (was?.trim() && was.trim() === input.content.trim()) throw new Error(`${spot.show} already says exactly this, so nothing changed.`);
      ctx.help.seen.add(spot.full);
    }
    const doc = kind && (await docs.make(spot.full, input.content, picture(agent, spot, ctx), old));
    if (old && !old.equals(grab(spot))) throw new Error(`${spot.show} changed while mun was writing it, so nothing was written. Read it again first.`);
    // plain line ends turned every line of a Windows file into a change
    const crlf = !doc && !!was?.includes("\r\n") && !/(?<!\r)\n/.test(was) && /(?<!\r)\n/.test(input.content);
    if (crlf) input = { ...input, content: input.content.replace(/\r?\n/g, "\r\n") };
    const data = doc ? doc.data : input.content;
    const done = track(agent, "write_file", spot.show, spot.full, spot.show);
    put(spot, data);
    seen.saw(agent, spot.full, data);
    const change = done();
    if (doc) return { output: [`${had ? "Replaced" : "Created"} ${spot.show}, ${kind === "Excel" ? "an" : "a"} ${kind} file (${doc.about}).`, ...doc.notes, ...held(spot)].join(" "), label: spot.show, note: `${had ? "edit" : "new"} · ${doc.about.split(":")[0]}`, files: true, change };
    const n = input.content.split("\n").length - (input.content.endsWith("\n") ? 1 : 0);
    const lines = `${n} line${n === 1 ? "" : "s"}`;
    return { output: `${had ? "Replaced" : "Created"} ${spot.show} (${lines}).${crlf ? " It keeps its Windows line ends." : ""}${ctx.help && was ? small.dropped(spot.show, was, input.content) : ""}`, label: spot.show, note: `${had ? "edit" : "new"} · ${lines}`, files: true, change, edit: { full: spot.full, show: spot.show, rel: spot.rel, repo: spot.root, was, now: input.content } };
  }

  if (name === "edit_file" && ctx.help && wide(agent, input.path)) return everywhere(agent, input, ctx);

  if (name === "edit_file") {
    const spot = seek(agent, input.path);
    if (!temp(agent, spot)) await gate(ctx, spot, input.reason, "write", "edit this file");
    if (ctx.help && spot.inside) lost(agent, spot);
    const data = grab(spot);
    if (docs.kindOf(spot.full) && isZip(data)) return editDoc(agent, input, ctx, spot, data);
    const { text, back } = open(data);
    if (!back) throw new Error(`Some of ${spot.show} isn't text, and edit_file would break that part. Change it with a command instead.`);
    const full = ctx.help && !input.old && spot.inside ? small.whole(spot.show, text, small.unfold(input.new, spot.show)) : null;
    if (full !== null) {
      const clash = seen.clash(agent, spot.full, spot.show, data);
      if (clash) throw new Error(clash);
      input = { ...input, old: text, new: full };
    }
    if (!input.old && (text || !ctx.help)) throw new Error(ctx.help && spot.inside ? small.again(ctx.help, spot, text, "old is empty, so nothing changed.") : "old is empty. Copy the exact text to replace from the file.");
    if ((full ?? input.old + input.new).includes(gone) && env.has(text)) throw new Error(`${spot.show} has the real value where you see [key hidden]. Pick old from a part without it, and leave it out of new.`);
    const crlf = text.includes("\r\n") && !/(?<!\r)\n/.test(text);
    if (ctx.help) input = { ...input, ...small.unnumber(text, input.old, input.new) };
    if (ctx.help && !text.includes(input.old)) input = { ...input, old: small.unfold(input.old) };
    if (ctx.help) input = { ...input, new: small.unfold(input.new, spot.show) };
    const like = ctx.help && !text.includes(input.old) && small.loose(text.replace(/\r\n/g, "\n"), input.old, input.new);
    if (like) input = { ...input, old: like.old, new: like.now };
    const twin = input.old === input.new;
    if (twin && ctx.help && spot.inside) throw new Error(small.again(ctx.help, spot, text, "old and new are the same, so nothing changed."));
    if (twin) throw new Error("old and new are the same, so nothing changed.");
    let [old, now] = [input.old, input.new].map((s) => (crlf ? s.replace(/\r?\n/g, "\r\n") : s));
    const hits = text.split(old).length - 1;
    if (!hits) throw new Error(ctx.help && spot.inside ? small.again(ctx.help, spot, text, `Couldn't find old in ${spot.show}.`, near(text, old, true), now) : `Couldn't find old in ${spot.show}. ${near(text, old, spot.inside)}`);
    if (hits > 1 && !input.all) throw new Error(`old appears ${hits} times in ${spot.show}. Add nearby lines so it appears once, or set all to true.`);
    if (ctx.help && hits === 1 && !crlf) ({ old, now } = small.overlap(text, old, now));
    ctx.help?.seen.add(spot.full);
    const after = input.all ? text.split(old).join(now) : text.replace(old, () => now);
    const next = back(after);
    const done = track(agent, "edit_file", spot.show, spot.full, spot.show);
    put(spot, next);
    seen.edited(agent, spot.full, data, next);
    const change = done();
    const line = text.slice(0, text.indexOf(old)).split("\n").length;
    const word = ctx.help && spot.inside && small.swapped(ctx.help, input.old, input.new);
    const more = word ? small.rest(ctx.help, word, await search([seek(agent, spot.root?.name ? `${spot.root.name}:` : ".")], word[0], ctx)) : "";
    return { output: `Changed ${hits > 1 ? `${hits} places in ${spot.show}` : `1 place in ${spot.show}, line ${line}`}.${ctx.help && hits === 1 ? small.around(after, text.indexOf(old), now.length) : ""}${more}`, label: spot.show, note: `edit · ${hits > 1 ? `${hits} places` : "1 place"}`, files: true, change, edit: { full: spot.full, show: spot.show, rel: spot.rel, repo: spot.root, was: text, now: after } };
  }

  if (name === "delete_file") {
    const spot = linkAt(agent, input.path);
    if (spot.inside && spot.rel === ".") throw new Error("You can't delete your own folder.");
    if (!temp(agent, spot)) await gate(ctx, spot, input.reason, "delete", "delete this");
    still(spot);
    const done = track(agent, "delete_file", spot.show, spot.full, spot.show);
    into(spot, (p) => (fs.lstatSync(p).isDirectory() ? fs.rmdirSync(p) : fs.unlinkSync(p)));
    done();
    return { output: `Deleted ${spot.show}.`, label: spot.show, files: true };
  }

  if (name === "move_file") {
    const list = moves(agent, input);
    const aimed = aim(agent, input.path);
    const here = aimed.pre + path.dirname(aimed.rest);
    const now = (moved) => {
      const left = filesIn(agent, here).slice(0, 60);
      return left.length ? ` ${here === "." ? "Your top folder" : seek(agent, here).show} still has: ${left.join(", ")}.${!moved || left.some((f) => path.extname(f).toLowerCase() === path.extname(input.path).toLowerCase()) ? "" : " Leave those there unless the user asked for them too."}` : "";
    };
    if (!list.length) throw new Error(`No file fits ${input.path}.${now()}`);
    for (const { from, to } of list) {
      if (!from.inside || !to.inside) throw new Error("move_file only moves files in your own folder. Use run_command for anything else.");
      const stat = fs.lstatSync(from.full, { throwIfNoEntry: false });
      if (!stat) throw new Error(`There is no ${from.show}${fs.existsSync(to.full) ? `, because it's already at ${to.show}. Go on with the next one` : " in your folder"}.${now()}`);
      if (!stat.isFile() || stat.size > MOVED) throw new Error(`${from.show} is ${stat.isFile() ? "too big for move_file" : "not a file, and move_file only moves files"}. Use run_command for it.`);
      if (fs.existsSync(to.full)) throw new Error(`There already is a ${to.show}, so nothing was moved.`);
      await gate(ctx, from, input.reason, "delete", "move this");
      await gate(ctx, to, input.reason, "write", "move a file here");
    }
    const to = list.length === 1 ? list[0].to.show : path.dirname(list[0].to.show);
    const label = `${list.length === 1 ? list[0].from.show : `${list.length} files`} to ${to}`;
    const done = trackAll(agent, "move_file", label, list.flatMap((m) => [m.from, m.to]));
    try {
      for (const { from, to } of list) {
        const { mode } = fs.lstatSync(from.full);
        put(to, grab(from));
        into(to, (p) => fs.chmodSync(p, mode));
        if (env.brought(from.full)) env.watch([to.full]);
        into(from, (p) => fs.unlinkSync(p));
      }
    } finally {
      done();
    }
    return { output: `Moved ${list.map((m) => m.from.show).join(", ")} to ${to}.${now(true)}`, label, files: true };
  }

  if (name === "computer") {
    if (!box.on() || !agent.screen) throw new Error("This agent has no screen. The user can turn it on in the agent's settings once boxes are on.");
    const text = ctx.sees === false;
    const { seen, waited } = await box.act(agent, input, ctx.signal, ctx.stuck, text ? box.read : box.look);
    sweepAll();
    const image = text ? null : seen;
    const quiet = ["screenshot", "look"].includes(input.action);
    if (waited) return { output: `The user took control of your screen and has handed it back, so ${quiet ? "here is" : "your action was skipped. Here is"} the screen now.${text ? `\n${onScreen(seen)}` : ""}`, label: "after the user", image };
    const what = input.action === "type" ? `type "${String(input.text || "").slice(0, 40)}"` : input.action === "key" ? `key ${input.text}` : ["screenshot", "look", "wait"].includes(input.action) ? input.action : `${input.action.replace("_", " ")} ${Math.round(input.x || 0)},${Math.round(input.y || 0)}`;
    const open = text && input.action === "type" && !/\n$/.test(input.text || "") ? " You didn't press Return." : "";
    if (text) return { output: `${quiet ? "Your screen is on." : `Done: ${what}.${open}`} ${onScreen(seen)}`, label: what };
    return { output: `Done: ${what}. The screenshot follows, scaled to 1024x640; give x and y on the 1280x800 screen.`, label: what, image };
  }

  if (name === "run_command") {
    const at = inRepo(agent, input.repo);
    const repo = at.spot;
    const boxed = box.on() && (!agent.full || input.where === "box");
    let early = false;
    if (boxed && !["ready", "building"].includes(box.info().status)) {
      if (agent.full) await box.ready();
      else early = await Promise.race([box.ready().then(() => false, () => true), new Promise((r) => setTimeout(r, 4000, true))]);
    }
    let command = input.command;
    let quick = null;
    let saw = false;
    if (!boxed || early) {
      if (!agent.full) await wall.ready();
      quick = !agent.full && !ctx.rule && (await reads.safe(at, command, { bins: paths.get(agent.id), shut: ctx.shut, stops: ctx.stops }));
      const res = await ctx.ask({ kind: "command", ...(early && { act: box.EARLY }), target: command, repo, reason: input.reason, detail: early ? "run this command on this computer while its box sets up" : "run this command", ...(quick && { reads: true }) });
      saw = ctx.saw === true;
      if (res !== "allow") throw new Error("The user denied this command.");
      if (early) early = box.info().status !== "ready";
      command = ctx.edited ?? command;
    }
    const inBox = boxed && !early && !quick;
    const most = longest(input.minutes);
    // a slow disk can hold the first look, and what another agent writes meanwhile isn't this command's
    const from = Date.now();
    const done = quick ? () => [] : await watch(agent);
    const over = quick ? () => {} : seen.job(agent, from);
    const label = repo ? `${repo}: ${command}` : command;
    let output;
    let files;
    try {
      output = inBox ? (await box.run(at, command, { signal: ctx.signal, timeout: most, show: ctx.show })) + sweepAll() : quick ? await peek(at, quick, ctx) : agent.full ? await run(command, at.folder, ctx.signal, true, agent.id, most, agent.id, null, ctx.show) : await walled(at, { ...input, command, most, saw }, ctx, sweepAll);
    } finally {
      files = await done(label);
      over(files);
    }
    const head = inBox ? "[box]" : `[host${early ? ", the box is still setting up" : ""}]`;
    const changed = command === input.command ? "" : `[The user changed your command, so this ran instead: ${command}]\n`;
    const slow = output.startsWith("stopped after") && most < MOST * 60000 ? `\n[mun] If it needs longer, run it again with minutes set, up to ${MOST}.` : "";
    return { output: `${head}\n${changed}${output}${slow}`, label, note: output.split("\n")[0], files: !quick, wide: files.wide };
  }

  if (name === "open_url") {
    if (!input.urls?.length) throw new Error("open_url needs 'urls', a list of links.");
    const urls = [].concat(input.urls).map((u) => {
      const url = URL.canParse(u) && new URL(u);
      if (!/^https?:$/.test(url?.protocol)) throw new Error(`${u} is not an http or https URL.${better(agent, u)}`);
      return url;
    });
    const hosts = [...new Set(urls.map((u) => u.host))].join(", ");
    const res = await ctx.ask({ kind: "open", target: hosts, reason: input.reason, detail: urls.map((u) => u.href).join("\n") });
    if (res !== "allow") throw new Error("The user denied opening these links.");
    for (const url of urls) browse(url.href);
    return { output: `Opened ${urls.length} link${urls.length === 1 ? "" : "s"} in the user's browser.`, label: hosts };
  }

  if (name === "web_search") {
    const host = new URL(SEARCH).host;
    const res = await ctx.ask({ kind: "web", target: host, reason: `Search the web for "${input.query}"`, detail: SEARCH });
    if (res !== "allow") throw new Error(`The user denied access to ${host}.`);
    const reply = await fetch(SEARCH, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "Mozilla/5.0 mun" }, body: new URLSearchParams({ q: input.query }), signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20000)]) });
    if (!reply.ok) throw new Error(`The search failed with HTTP ${reply.status}.`);
    const page = await whole(reply, big);
    if (reply.status === 202 || /anomaly-modal|challenge-form/.test(page)) throw new Error(`${host} is turning searches away for now. Try again in a while, or open a page you know with fetch_url.`);
    const list = results(page);
    const output = list.length ? list.map((r, i) => `${i + 1}. ${r.title}\n${r.link}${r.text ? `\n${r.text}` : ""}`).join("\n\n") : "No results.";
    return { output, label: input.query, note: `${list.length} result${list.length === 1 ? "" : "s"}` };
  }

  if (name === "fetch_url") {
    let url;
    try {
      url = new URL(input.url);
    } catch {
      throw new Error(`That is not a valid URL.${better(agent, input.url)}`);
    }
    if (!/^https?:$/.test(url.protocol)) throw new Error(`Only http and https URLs work.${better(agent, input.url)}`);
    const res = await ctx.ask({ kind: "web", target: url.host, reason: input.reason, detail: url.href });
    if (res !== "allow") throw new Error(`The user denied access to ${url.host}.`);
    const reply = await fetch(url, { redirect: "manual", signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20000)]) });
    if (reply.status >= 300 && reply.status < 400) {
      const to = reply.headers.get("location") || "";
      return { output: `Redirected (${reply.status}) to ${URL.canParse(to, url) ? new URL(to, url).href : to}. Fetch that URL if you still need it.`, label: url.host, note: `${reply.status}` };
    }
    const kind = reply.headers.get("content-type") || "";
    const data = await all(reply, big);
    if (data.subarray(0, 8000).includes(0) || data.subarray(0, 5).equals(Buffer.from("%PDF-"))) return { output: `HTTP ${reply.status}\nThis is ${kind.split(";")[0] || "a file"}, ${data.length.toLocaleString("en-US")} bytes, not text.`, label: url.href, note: `${reply.status}` };
    let body = page(data, kind);
    if (!input.raw && /html/i.test(kind)) body = readable(body);
    if (input.max > 0 && body.length > input.max) body = `${body.slice(0, input.max)}\n[cut, ${body.length - input.max} more characters]`;
    return { output: `HTTP ${reply.status}\n${cut(body)}`, label: url.href, note: `${reply.status}` };
  }

  if (name === "view_page") return view(agent, input, ctx);

  if (name === "use_site") return use(agent, input, ctx);

  if (name === "send_message") {
    const sent = ctx.message(input.to, input.text, input.files);
    return { output: sent.text, label: `to ${input.to}` };
  }
}
