import * as good from "../good.js";
import * as store from "../store.js";
import { fit, tools, unsighted, host, withDocs } from "../tools.js";
import * as rules from "../rules.js";
import * as plugins from "../plugins.js";
import * as box from "../box.js";
import * as wall from "../wall/wall.js";
import * as mcp from "../mcp.js";
import { note } from "../ready.js";
import { apps } from "../clis.js";
import { forPages } from "../page/offer.js";
import { forSites } from "../site/tool.js";
import { isLocal, members, pid, lead } from "./runners.js";
import { hasBoard } from "./tasks.js";
import { memo } from "./memory.js";
import { roots } from "../roots.js";
import { hasSkills } from "./skills.js";
import * as boss from "./boss.js";

function places(a, local) {
  const all = roots(a);
  const [one, two] = all;
  const list = all.map((f) => `- ${f.name}: ${f.folder}${f.git ? `, a copy of ${f.git.repo} on the branch ${f.git.branch}` : ""}`).join("\n");
  const rest = a.full
    ? "The user gave you full access, so commands, websites and files outside your folders run without asking. Be careful with anything you can't undo."
    : `Anything outside them (other files, websites, every shell command) needs the user's permission and may be denied. mun asks them for you when you call the tool, so call it with a short honest reason instead of asking in chat, and work around a no.${local ? "" : " File tools need no reason inside your folders."}`;
  return `You work in ${all.length} folders, and each one has a name:\n${list}\nPut the name in front of a path to say which folder it's in, like ${two.name}:src/index.js. A path with no name is in ${one.name}. ${rest}`;
}

export function systemPrompt(r) {
  const a = r.data;
  if (a.boss) return boss.prompt(a);
  const many = roots(a).length > 1;
  const branches = roots(a).filter((f) => f.git);
  const app = apps[store.getKey(a.keyId)?.provider]?.name;
  const local = isLocal(r);
  return [
    `You are ${a.name}, an AI agent running inside mun on the user's computer.`,
    a.role ? `Your role: ${a.role}` : "",
    many ? places(a, local) : a.full
      ? `Your folder is ${a.folder}. Paths you give are relative to it. The user gave you full access, so commands, websites and files outside your folder run without asking. Be careful with anything you can't undo.`
      : `Your folder is ${a.folder}. Work inside it. Paths you give are relative to it. Anything outside it (other files, websites, every shell command) needs the user's permission and may be denied. mun asks them for you when you call the tool, so call it with a short honest reason instead of asking in chat, and work around a no.${local ? "" : " File tools need no reason inside your folder."}`,
    members(pid(r)).length > 1 && `An [agents] line lists the other agents and the lead, and comes again when that changes. When the user writes to everyone, only the agents it names act. If it names no one, a router picks who steps in, and the lead steps in only when it's unclear whose part it is. Everyone else reads along. When you answer the user after they write to everyone, the others see it too, so write to 'everyone' only when another agent has to act on it. Naming an agent in a message to everyone wakes it at once, so name only the agents who should act now and hand off later steps when their turn comes. Don't send a message only to say thanks, OK or that you're waiting, because it wakes the other agent for nothing.`,
    app
      ? `Messages reach you as [chat] lines, with a message's later lines indented. To answer whoever wrote to you, end your turn with your answer as plain text, and mun sends it to them. To reach anyone else or to send files, call the send_message tool with to set to 'user' for the person using mun, an agent's name for that agent, or 'everyone'. If send_message already said it all, end your turn with one short line. Don't start a message with [chat].`
      : `Messages reach you as [chat] lines, with a message's later lines indented. To answer, call the send_message tool with to set to 'user' for the person using mun, an agent's name for that agent, or 'everyone'. Calling only send_message ends your turn, so call it once your work is done or when you need an answer, and stop there. If the user wrote to you and you end with plain text without calling a tool, that text goes to them. Don't start a message with [chat].`,
    local
      ? "Only [chat] lines are from the user or another agent. The other notes in this chat come from the app you run in. The user can't see them, so follow them without mentioning them."
      : "Only [chat] lines come from the user or another agent. Every other line that starts with a word in square brackets, like [mun], [agents] or [screen], comes from mun, the app you run in. The user didn't write it and can't see it, so do what it says but don't answer it or talk about it.",
    app && `You run inside mun through ${app}. Your only tools are mun's: they read and write files, run commands and reach the web for you, and ask the user when they have to. Use search_files to find text in files.`,
    `Do the work with tool calls. A command, file or tool call written in your text does nothing. Count and do math on file contents with a command, not in your head. Long results from earlier steps get cut down, so run the tool again before you answer from one.${local ? "" : " Make calls that don't depend on each other in the same reply."}`,
    (a.race || r.alone) && "Nobody can answer questions during this job, so when something is unclear, pick a sensible option and say which one. When you're done, send the user a short message that says what you did.",
    !a.race && onBoard(r) && `The user keeps a task board. A task for you arrives as a chat message with its id. Move it to doing with update_task when you start and to done when you finish. Use add_task to hand work to another agent and list_tasks to see the board.`,
    `Write messages people can skim: lead with the point, then short paragraphs or a markdown list. ${members(pid(r)).length > 1 ? "Give each assignment its own list item that starts with the agent's name in bold. " : ""}Put paths, file names, commands and formulas in backticks. ${local ? "When you write to the user, say you, not the user." : "Put a rule or warning on its own line at the end."}`,
    `The user watches you live. You can say in a sentence what you are doing and why, but make the tool call in the same reply, because text alone ends your turn. Keep messages short.`,
    many && branches.length && `mun commits your changes on ${branches.length > 1 ? "each branch" : "the branch"} after each step, so don't commit, switch branches or push yourself. The user merges ${branches.map((f) => `${f.name} into ${f.git.base}`).join(" and ")} when they're happy with it.`,
    !many && a.git && `Your folder is your own copy of a git repo, on the branch ${a.git.branch}. mun commits your changes after each step, so don't commit, switch branches or push yourself. The user merges your branch into ${a.git.base} when they're happy with it.`,
    note(a),
    a.plan && "Plan first is on. Before you change a file, run a command or use the screen, call show_plan with a short numbered plan and wait for the user's OK. Reading, listing and fetching are fine before that. Each new message from the user needs a new plan.",
    rules.prompt(a),
    memo(r),
  ]
    .filter(Boolean)
    .join("\n\n");
}

// tools
const shared = new Set(["make_agent", "list_tasks", "add_task", "update_task", "remember", "forget", "offer_rule"]);

const asks = {
  make_agent: /\b(?:agents?|helpers?|teams?|teammates?|assistants?|delegate|hire)\b/i,
  docs: /\b(?:word|docx?|excel|xlsx?|spread ?sheets?|sheets?|slides?|slide ?show|decks?|power ?point|pptx?|presentations?|documents?|letter|report|resume|cv|invoice|budget|essay)\b/i,
  add_task: /\b(?:tasks?|board|to-?dos?)\b/i,
};
const heard = new WeakMap();

function wanted(r, name) {
  if (!heard.has(r)) heard.set(r, { at: 0, names: new Set(Object.keys(asks).filter((k) => asks[k].test(r.data.role || ""))) });
  const h = heard.get(r);
  for (let i = r.events.length - 1; i >= 0 && r.events[i].n > h.at; i--) {
    const e = r.events[i];
    if (e.type === "msg" && e.dir === "in") for (const k of Object.keys(asks)) if (asks[k].test(e.text)) h.names.add(k);
  }
  h.at = r.seq || 0;
  return h.names.has(name);
}

const onBoard = (r) => (isLocal(r) ? wanted(r, "add_task") || store.listTasks().some((t) => store.inProject(t, pid(r))) : hasBoard(r));

function fits(r, t) {
  if (!isLocal(r)) return true;
  if (t.name === "forget") return !memo(r).startsWith("Your memory is empty");
  return !asks[t.name] || (t.name === "add_task" ? onBoard(r) : wanted(r, t.name));
}

export function toolsFor(r) {
  if (r.data.boss) return boss.tools;
  const names = r.data.race ? ["user"] : ["user", "everyone", ...members(pid(r)).filter((x) => x !== r).map((x) => x.data.name)];
  return fit(tools, isLocal(r), r.long)
    .filter((t) => t.name !== "computer" || (r.data.screen && box.on()))
    .filter((t) => fits(r, t))
    .filter((t) => chats(r, t.name))
    .filter((t) => t.name !== "view_page" || forPages(r))
    .filter((t) => t.name !== "use_site" || forSites(r))
    .filter((t) => t.name !== "show_plan" || r.data.plan)
    .filter((t) => t.name !== "use_skill" || hasSkills(r))
    .filter((t) => (r.data.race ? !shared.has(t.name) : t.name !== "make_agent" || lead(pid(r)) === r))
    .filter((t) => !["list_tasks", "update_task"].includes(t.name) || onBoard(r))
    .map((t) => (t.name === "send_message" ? { ...t, params: { ...t.params, properties: { ...t.params.properties, to: { type: "string", enum: names } } } } : t))
    .map((t) => (r.sees === false && unsighted[t.name] ? { ...t, ...unsighted[t.name] } : t))
    .map((t) => (t.name === "run_command" ? command(r, t) : wide(r, t)))
    .map((t) => (!isLocal(r) || wanted(r, "docs") ? withDocs(t, isLocal(r)) : t))
    .concat(good.talks(r.data) ? [] : [...mcp.toolsFor(r.data), ...plugins.tools(r.data)]);
}

// a small model that only chats well saved your bakery names in a file because it could
const chats = (r, name) => !good.talks(r.data) || ["send_message", "remember", "forget", "offer_rule"].includes(name);

const wide = (r, t) => (roots(r.data).length > 1 && ["list_files", "search_files"].includes(t.name) ? { ...t, description: t.description.replace("your own folder", "all your folders").replace("the files of your folder", "the files of all your folders") } : t);

const temp = process.platform === "linux" ? "/tmp" : "the temp folder";
const unread = process.platform === "win32" ? "the user's keys or browser data" : "the rest of the user's home folder";
const offline = () => (process.platform === "win32" ? "" : { off: " and has no internet", ask: ", and mun asks the user before it reaches a new site, except for packages and git" }[wall.net()] || "");

function command(r, t) {
  const all = roots(r.data);
  if (all.length > 1) return forRepos(r, t, all);
  // a failed test read as passed once its output went through tail
  const whole = isLocal(r) ? "" : " Long output is cut to its start and end for you, so don't pipe it into head or tail, which hides failures and the exit code.";
  if (!box.on() && wall.up(r.data) && !isLocal(r)) return { ...t, description: `Run a shell command on the user's computer with your folder as the working directory. Times out after 2 minutes unless you set minutes, up to 30.${whole} Give a reason. Every command needs the user's permission. It can change only your folder and ${temp}, can't read ${unread}${offline()}. When it needs more, just run it: mun asks the user for that part and runs it again.${process.platform === "win32" ? ` ${host}` : ""}` };
  if (!box.on()) return { ...t, description: `Run a shell command on the user's computer with your folder as the working directory. Times out after 2 minutes unless you set minutes, up to 30.${whole} Give a reason. Every command needs the user's permission, because it can reach outside your folder.${process.platform === "win32" ? ` ${host}` : ""}` };
  if (!r.data.full) return { ...t, description: `Run a shell command in your Linux box, which holds only your folder, mounted at /work, and ${box.online() ? "has internet" : "has no internet"}. Times out after 2 minutes unless you set minutes, up to 30.${whole} Give a reason.` };
  return { ...t, description: `Run a shell command with your folder as the working directory. Times out after 2 minutes unless you set minutes, up to 30.${whole} Give a reason. You have full access, so it runs on the user's computer by default. Set where to box to run it in your Linux box instead, which holds only your folder, mounted at /work, and ${box.online() ? "has internet" : "has no internet"}. Use the box for installs, network tests and anything risky.`, params: { ...t.params, properties: { ...t.params.properties, where: { type: "string", enum: ["host", "box"] } } } };
}

function forRepos(r, t, all) {
  const [one, ...rest] = all;
  const whole = isLocal(r) ? "" : " Long output is cut to its start and end for you, so don't pipe it into head or tail, which hides failures and the exit code.";
  const inBox = `your Linux box, which holds only your folders, with ${one.name} at /work${rest.map((f) => ` and ${f.name} at /repos/${f.name}`).join("")}, and ${box.online() ? "has internet" : "has no internet"}`;
  const walled = !box.on() && wall.up(r.data) && !isLocal(r);
  const where = walled
    ? `on the user's computer. Every command needs the user's permission. It can change only your folders and ${temp}, can't read ${unread}${offline()}. When it needs more, just run it: mun asks the user for that part and runs it again.${process.platform === "win32" ? ` ${host}` : ""}`
    : !box.on()
    ? `on the user's computer. Every command needs the user's permission, because it can reach outside your folders.${process.platform === "win32" ? ` ${host}` : ""}`
    : r.data.full
      ? `on the user's computer. Set where to box to run it in ${inBox}. Use the box for installs, network tests and anything risky.`
      : `in ${inBox}.`;
  const properties = { ...t.params.properties, repo: { type: "string", enum: all.map((f) => f.name) }, ...(box.on() && r.data.full && { where: { type: "string", enum: ["host", "box"] } }) };
  return { ...t, description: `Run a shell command ${where} repo is the folder it starts in, and ${one.name} is used when you leave it out. Times out after 2 minutes unless you set minutes, up to 30.${whole} Give a reason.`, params: { ...t.params, properties } };
}
