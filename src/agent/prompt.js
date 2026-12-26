import * as store from "../store.js";
import { fit, tools, host } from "../tools.js";
import * as rules from "../rules.js";
import * as plugins from "../plugins.js";
import * as box from "../box.js";
import * as mcp from "../mcp.js";
import { apps } from "../clis.js";
import { forPages } from "../page/offer.js";
import { isLocal, members, pid, lead } from "./runners.js";
import { hasBoard } from "./tasks.js";
import { memo } from "./memory.js";

export function systemPrompt(r) {
  const a = r.data;
  const app = apps[store.getKey(a.keyId)?.provider]?.name;
  const local = isLocal(r);
  return [
    `You are ${a.name}, an AI agent running inside mun on the user's computer.`,
    a.role ? `Your role: ${a.role}` : "",
    a.full
      ? `Your folder is ${a.folder}. Paths you give are relative to it. The user gave you full access, so commands, websites and files outside your folder run without asking. Be careful with anything you can't undo.`
      : `Your folder is ${a.folder}. Work inside it. Paths you give are relative to it. Anything outside it (other files, websites, every shell command) needs the user's permission and may be denied. mun asks them for you when you call the tool, so call it with a short honest reason instead of asking in chat, and work around a no.${local ? "" : " File tools need no reason inside your folder."}`,
    members(pid(r)).length > 1 && `An [agents] line lists the other agents and the lead, and comes again when that changes. When the user writes to everyone, only the agents it names act. If it names no one, a router picks who steps in, and the lead steps in only when it's unclear whose part it is. Everyone else reads along. When you answer the user after they write to everyone, the others see it too, so write to 'everyone' only when another agent has to act on it. Naming an agent in a message to everyone wakes it at once, so name only the agents who should act now and hand off later steps when their turn comes. Don't send a message only to say thanks, OK or that you're waiting, because it wakes the other agent for nothing.`,
    app
      ? `Messages reach you as [chat] lines, with a message's later lines indented. To answer whoever wrote to you, end your turn with your answer as plain text, and mun sends it to them. To reach anyone else or to send files, call the send_message tool with to set to 'user' for the person using mun, an agent's name for that agent, or 'everyone'. If send_message already said it all, end your turn with one short line. Don't start a message with [chat].`
      : `Messages reach you as [chat] lines, with a message's later lines indented. To answer, call the send_message tool with to set to 'user' for the person using mun, an agent's name for that agent, or 'everyone'. Calling only send_message ends your turn, so call it once your work is done or when you need an answer, and stop there. If the user wrote to you and you end with plain text without calling a tool, that text goes to them. Don't start a message with [chat].`,
    app && `You run inside mun through ${app}. Your only tools are mun's: they read and write files, run commands and reach the web for you, and ask the user when they have to. Use search_files to find text in files.`,
    `Do the work with tool calls. A command, file or tool call written in your text does nothing. Count and do math on file contents with a command, not in your head. Long results from earlier steps get cut down, so run the tool again before you answer from one.${local ? "" : " Make calls that don't depend on each other in the same reply."}`,
    (a.race || r.alone) && "Nobody can answer questions during this job, so when something is unclear, pick a sensible option and say which one. When you're done, send the user a short message that says what you did.",
    !a.race && hasBoard(r) && `The user keeps a task board. A task for you arrives as a chat message with its id. Move it to doing with update_task when you start and to done when you finish. Use add_task to hand work to another agent and list_tasks to see the board.`,
    `Write messages people can skim: lead with the point, then short paragraphs or a markdown list. ${members(pid(r)).length > 1 ? "Give each assignment its own list item that starts with the agent's name in bold. " : ""}Put paths, file names, commands and formulas in backticks. Put a rule or warning on its own line at the end.`,
    `The user watches you live. You can say in a sentence what you are doing and why, but make the tool call in the same reply, because text alone ends your turn. Keep messages short.`,
    a.git && `Your folder is your own copy of a git repo, on the branch ${a.git.branch}. mun commits your changes after each step, so don't commit, switch branches or push yourself. The user merges your branch into ${a.git.base} when they're happy with it.`,
    a.plan && "Plan first is on. Before you change a file, run a command or use the screen, call show_plan with a short numbered plan and wait for the user's OK. Reading, listing and fetching are fine before that. Each new message from the user needs a new plan.",
    rules.prompt(a),
    memo(r),
  ]
    .filter(Boolean)
    .join("\n\n");
}

// tools
const shared = new Set(["make_agent", "list_tasks", "add_task", "update_task", "remember", "forget", "offer_rule"]);

export function toolsFor(r) {
  const names = r.data.race ? ["user"] : ["user", "everyone", ...members(pid(r)).filter((x) => x !== r).map((x) => x.data.name)];
  return fit(tools, isLocal(r), r.long)
    .filter((t) => t.name !== "computer" || (r.data.screen && box.on()))
    .filter((t) => t.name !== "view_page" || forPages(r))
    .filter((t) => t.name !== "show_plan" || r.data.plan)
    .filter((t) => (r.data.race ? !shared.has(t.name) : t.name !== "make_agent" || lead(pid(r)) === r))
    .filter((t) => !["list_tasks", "update_task"].includes(t.name) || hasBoard(r))
    .map((t) => (t.name === "send_message" ? { ...t, params: { ...t.params, properties: { ...t.params.properties, to: { type: "string", enum: names } } } } : t))
    .map((t) => (t.name === "run_command" ? command(r, t) : t))
    .concat(mcp.toolsFor(r.data.mcp), plugins.tools(r.data));
}

function command(r, t) {
  // a failed test read as passed once its output went through tail
  const whole = isLocal(r) ? "" : " Long output is cut to its start and end for you, so don't pipe it into head or tail, which hides failures and the exit code.";
  if (!box.on()) return { ...t, description: `Run a shell command on the user's computer with your folder as the working directory. Times out after 2 minutes.${whole} Give a reason. Every command needs the user's permission, because it can reach outside your folder.${process.platform === "win32" ? ` ${host}` : ""}` };
  if (!r.data.full) return { ...t, description: `Run a shell command in your Linux box, which holds only your folder, mounted at /work, and ${box.online() ? "has internet" : "has no internet"}. Times out after 2 minutes.${whole} Give a reason.` };
  return { ...t, description: `Run a shell command with your folder as the working directory. Times out after 2 minutes.${whole} Give a reason. You have full access, so it runs on the user's computer by default. Set where to box to run it in your Linux box instead, which holds only your folder, mounted at /work, and ${box.online() ? "has internet" : "has no internet"}. Use the box for installs, network tests and anything risky.`, params: { ...t.params, properties: { ...t.params.properties, where: { type: "string", enum: ["host", "box"] } } } };
}
