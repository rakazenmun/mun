import * as files from "./files.js";
import { getAgentData } from "./store.js";
import { send } from "./bus.js";

const what = {
  "keys.json": "your API keys",
  "agents.json": "your agents",
  "settings.json": "your settings",
  "projects.json": "your projects",
  "chat.json": "the project chats",
  "tasks.json": "your tasks",
  "templates.json": "your templates",
  "schedules.json": "your schedules",
  "triggers.json": "your triggers",
  "rules.json": "what your agents may do without asking",
  "plain.json": "your rules",
  "plugins.json": "your plugins",
  "mcp.json": "your MCP servers",
  "mcp-auth.json": "your MCP sign-ins",
  "chatgpt.json": "your ChatGPT sign-in",
  "github.json": "your GitHub sign-in",
  "hosts.json": "your GitLab and Gitea sign-ins",
  "trackers.json": "your issue tracker sign-ins",
  "bridge.json": "your Telegram and Discord bots",
  "devices.json": "your signed in devices",
  "debates.json": "your debates",
  "races.json": "your races",
  "goals.json": "your test loops",
};
const own = {
  "history.json": (name) => `what ${name} remembers of its chat`,
  "memory.json": (name) => `${name}'s notes`,
  "inbox.json": (name) => `messages ${name} hadn't read yet`,
  "undo/changes.json": (name) => `what you can undo for ${name}`,
};

function said({ file, aside, copy }) {
  const [, id, rest] = /^agents\/(\w+)\/(.+)$/.exec(file) || [];
  const thing = id ? getAgentData(id) && own[rest]?.(getAgentData(id).name) : what[file];
  if (!thing) return [];
  if (copy) return [`The file with ${thing} was damaged. mun had a copy and put it back.`];
  return [`The file with ${thing} was damaged, and mun has no copy of it.${aside ? ` What's left is in ${files.short(aside)}.` : ""}`];
}

export function view() {
  const t = files.trouble();
  return { stuck: t && (t.over ? t.text : `mun can't save right now. ${t.text} Keep mun open and it saves once it can.`), hurt: files.damaged().flatMap(said) };
}

const tell = () => send({ op: "saves", saves: view() });

export function calm() {
  files.heal();
  tell();
}

export const boot = () => files.onNews(tell);
