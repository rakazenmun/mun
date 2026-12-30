import crypto from "node:crypto";
import * as store from "./store.js";
import * as agents from "./agent.js";
import * as broker from "./broker.js";
import { bus, send, clean } from "./bus.js";
import { each, unhide, guideNotes, askLine, wallNotes, seen } from "../web/asks.js";

const tgApi = () => process.env.MUN_TELEGRAM_API || "https://api.telegram.org";
const dcApi = () => process.env.MUN_DISCORD_API || "https://discord.com/api/v10";
const wait = () => Number(process.env.MUN_BRIDGE_WAIT ?? 25);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let conf = store.load("bridge.json", {});
const live = {};
const lines = { telegram: [], discord: [] };
const busy = {};
const MOST = 200;
const asks = new Map();
const TRIES = 5;
// link previews would fetch a link before you answer
const QUIET = 4;

function keep() {
  store.save("bridge.json", conf);
  send({ op: "bridge", bridge: view() });
}

export function view() {
  const out = {};
  for (const kind of ["telegram", "discord"]) {
    const c = conf[kind];
    if (!c) continue;
    out[kind] = { bot: c.bot || "", owner: c.ownerName || "", paired: !!c.owner, code: c.owner ? "" : c.code || "", locked: !c.owner && !!c.locked, error: c.error || "" };
  }
  return out;
}

// words
const unseen = "That ask got cut off here, so you can only allow it in mun.";
const inside = "You're signed in on that site, so you can only allow that one in mun.";
const words = { once: "Allowed once", always: "Allowed always", deny: "Denied" };
const guided = { once: "Allowed", deny: "Not used", off: "Turned off" };
const said = (req, choice) => (req?.kind === "plan" ? (choice === "deny" ? "Not yet" : "Go ahead") : (req?.guide ? guided : words)[choice]);

function askText(req) {
  const r = unhide(req);
  if (r.kind === "plan") return `${r.agent} has a plan and waits for you:\n\n${r.detail}\n\nReply to this message with go ahead or not yet. You can say what to change after not yet.`;
  if (r.guide) return `${r.agent} ${askLine(r)}${r.guide.own ? "" : ` in ${r.guide.at}`}.${guideNotes(r).map((l) => ` ${l}`).join("")}\n\n${r.detail}\n\nReply to this message with allow or deny.`;
  const what = {
    web: `wants to reach ${r.target}${r.detail ? `:\n${r.detail}` : ""}`,
    command: r.test ? `has a copy${r.repo ? ` of ${r.repo}` : ""} ready to test:\n${r.target}${r.detail ? `\n\n${r.detail}` : ""}` : `${askLine(r)}:\n${r.target}\n\n${wallNotes(r).join("\n\n")}`,
    mcp: `wants to use ${r.target}:\n${r.detail}`,
    text: `wrote a ${r.target} call in its text:\n${r.detail}`,
    rule: `wants to ${r.detail}:\n${r.target}`,
    helper: `wants to make a helper called ${r.detail}`,
    boss: `${askLine(r)}${r.detail ? `:\n${r.detail}` : ""}`,
    git: `wants to change git's own files:\n${r.target}\nGit can run code from these the next time you use it in this folder.`,
    press: r.mine ? `${askLine(r)}. You're signed in there, so what it sends only shows in mun.` : `${askLine(r)}${r.detail ? `:\n${r.detail}` : ""}`,
    signin: `${askLine(r)}. ${r.detail ? `\n${r.detail}\n` : ""}You sign in inside mun, so open it after you allow this. Never send a password here.`,
    open: `wants to open in your browser:\n${r.detail}`,
  }[r.git ? "git" : r.kind] || (r.command ? `${askLine(r)}:\n${r.target}\n\n${wallNotes(r)[0]}\nCommand: ${r.command}` : "") || `wants to ${r.detail || "use"} outside its folder:\n${r.target}`;
  return `${r.agent} ${what}${r.reason ? `\n\nReason: ${r.reason}` : ""}${r.rule ? `\n\nYour rule: ask first. ${r.rule}` : ""}\n\n${r.mine ? "Open mun to allow it, or reply to this message with deny." : `Reply to this message with allow${r.rule || each(r) ? "" : ", always"} or deny.`} You can say why after deny.`;
}

const room = { telegram: 4000, discord: 1990 };
const more = "This got cut off. Open mun to see all of it.";
const partial = (r, kind) => r.kind !== "plan" && (r.mine || clean(askText(r)).length > room[kind]);

function fit(text, max, last) {
  const t = clean(text);
  if (t.length <= max) return t;
  const end = `\n\n${last || `This got cut off. Open mun to see all of it.${t.slice(t.lastIndexOf("\n\n"))}`}`;
  return t.slice(0, max - end.length) + end;
}

const asked = (r, kind) => fit(askText(r), room[kind], partial(r, kind) && "This got cut off, so you can only deny it here. Open mun to see all of it.\n\nReply to this message with deny. You can say why after deny.");

function choiceOf(text) {
  const t = text.trim().toLowerCase().replace(/[.!]$/, "");
  if (/^(allow|allow once|once|yes|y|ok|go ahead|go)$/.test(t)) return "once";
  if (/^(always|allow always)$/.test(t)) return "always";
  if (/^(deny|no|n|not yet|stop it)$/.test(t)) return "deny";
  return null;
}

function whyOf(text) {
  return text.match(/^(?:(?:deny|not yet)(?:\s*[,:;.!]\s*|\s+(?:[-–—]\s+)?)|no(?:\s*[,:;.!]\s*|\s+[-–—]\s+))(\S[\s\S]*)$/i)?.[1] || "";
}

function help() {
  return "Write a message and the router picks who gets it. Start with @Name to send it to one agent.\n\n/agents lists the agents\n/stop stops every agent\n\nWhen an agent asks for something, reply to its ask with allow, always or deny. You can say why after deny.";
}

async function refOf(kind, to) {
  if (to === undefined) return undefined;
  const find = () => [...asks.entries()].find(([, a]) => a[kind] === to)?.[0];
  for (let i = 0; i < 50 && busy[kind] && !find(); i++) await sleep(100);
  return find() || "";
}

function agentList() {
  const p = store.current();
  const list = agents.all().filter((a) => (a.project || "main") === p);
  if (!list.length) return "No agents in this project yet.";
  return list.map((a) => `${a.name}: ${a.paused ? "paused" : a.status}${a.last ? ` · ${a.last.slice(0, 80)}` : ""}`).join("\n");
}

export function handle(text, ref, kind) {
  const body = String(text || "").trim();
  if (!body) return null;
  const why = choiceOf(body) ? "" : whyOf(body);
  const choice = choiceOf(body) || (why && (ref || (/^deny/i.test(body) && broker.list().length)) ? "deny" : null);
  if (choice && ref === undefined && broker.list().length) return "Reply to the ask itself to answer it.";
  if (/^(allow|always|deny)/i.test(body) && choice && ref === "") return "That message isn't a waiting ask.";
  if (choice && ref) {
    const req = broker.list().find((r) => r.id === ref);
    if (!req) return "That ask already ended.";
    if (req.kind === "plan" && choice === "always") return "Plans take go ahead or not yet.";
    if (choice !== "deny" && partial(req, kind)) return req.mine ? inside : unseen;
    if ((req.guide || each(req)) && choice === "always") return "This takes allow or deny.";
    if (req.rule && choice === "always") return "Your rule says to ask each time, so this takes allow or deny.";
    broker.answer(req.id, choice, why, undefined, true);
    return `${said(req, choice)}: ${req.agent}.${why ? " It got your reason." : ""}`;
  }
  if (/^\/(start|help)\b/.test(body)) return help();
  if (/^\/agents\b/.test(body)) return agentList();
  if (/^\/stop\b/.test(body)) {
    agents.every(store.current(), "stop");
    return "Stopped every agent in this project.";
  }
  const p = store.current();
  const names = agents.all().filter((a) => (a.project || "main") === p).map((a) => a.name);
  const at = body.startsWith("@");
  const rest = at ? body.slice(1) : body;
  const after = (n) => rest.toLowerCase().startsWith(n.toLowerCase()) && rest.slice(n.length).match(at ? /^[:,]?\s+([\s\S]+)$/ : /^:\s+([\s\S]+)$/)?.[1];
  const to = [...names, "everyone"].sort((a, b) => b.length - a.length).find(after);
  if (at && !to) return `No agent called ${rest.split(/[:,]?\s/)[0]}. ${names.length ? `Try ${names.join(", ")}.` : ""}`.trim();
  const msg = agents.post({ from: "user", to: to || "everyone", text: to ? after(to) : body, hop: 0, typed: true, project: p });
  if (!msg) return "No agents in this project yet.";
  return null;
}

const lost = (text) => Object.assign(new Error(text), { lost: true });

// telegram
async function tg(c, method, body) {
  if (/^(sendMessage|editMessageText)$/.test(method)) body = { ...body, link_preview_options: { is_disabled: true } };
  const res = await fetch(`${tgApi()}/bot${c.token}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(method === "getUpdates" ? wait() * 1000 + 15000 : 30000) }).catch(() => {
    throw lost("Can't reach Telegram. Check your internet.");
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 429) {
    await sleep((data.parameters?.retry_after || 1) * 1000);
    return tg(c, method, body);
  }
  if (!data.ok) throw (res.status < 500 && !res.ok ? Error : lost)(res.status === 401 || res.status === 404 ? "Telegram turned down that bot token." : res.status === 409 ? "Another program is using this bot. Stop it there, or make a new bot for mun with @BotFather." : data.description || `Telegram answered ${res.status}.`);
  return data.result;
}

const telegram = {
  async start(c) {
    const me = await tg(c, "getMe");
    c.bot = me.username ? "@" + me.username : me.first_name;
  },
  async loop(c, run) {
    let offset = 0;
    while (run.on) {
      const list = await tg(c, "getUpdates", { offset, timeout: wait(), allowed_updates: ["message", "callback_query"] }).catch((err) => {
        if (run.on) note("telegram", err.message);
        return null;
      });
      if (!list) {
        await sleep(wait() ? 5000 : 50);
        continue;
      }
      if (c.error) note("telegram", "");
      if (!wait() && !list.length) await sleep(20);
      for (const u of list) {
        offset = u.update_id + 1;
        await this.take(c, u).catch(() => {});
      }
    }
  },
  async take(c, u) {
    if (u.callback_query) {
      const q = u.callback_query;
      if (String(q.from.id) !== c.owner) return tg(c, "answerCallbackQuery", { callback_query_id: q.id });
      const [id, choice] = String(q.data).split(":");
      const req = broker.list().find((r) => r.id === id);
      if (req && choice !== "deny" && partial(req, "telegram")) return tg(c, "answerCallbackQuery", { callback_query_id: q.id, text: req.mine ? inside : unseen });
      const ok = !(req?.kind === "plan" && choice === "always") && broker.answer(id, choice, "", undefined, true);
      return tg(c, "answerCallbackQuery", { callback_query_id: q.id, text: ok ? said(req, choice) : "That ask already ended." });
    }
    const m = u.message;
    if (!m?.text) return;
    if (!c.owner) {
      if (m.chat?.type !== "private") return;
      const guess = m.text.trim().replace(/^\/start\s*/, "");
      if (!guess || c.locked) return;
      if (guess !== c.code) {
        c.misses = (c.misses || 0) + 1;
        if (c.misses >= TRIES) {
          c.locked = true;
          delete c.code;
        }
        return keep();
      }
      Object.assign(c, { owner: String(m.from.id), chat: m.chat.id, ownerName: m.from.username ? "@" + m.from.username : m.from.first_name || "you" });
      delete c.code;
      delete c.misses;
      keep();
      return tg(c, "sendMessage", { chat_id: c.chat, text: `Paired with mun. ${help()}` });
    }
    if (String(m.from.id) !== c.owner) return;
    const to = m.reply_to_message?.message_id;
    const ref = await refOf("telegram", to);
    const out = handle(m.text, ref, "telegram");
    if (out) await this.say(c, out);
  },
  async say(c, text, req) {
    const body = { chat_id: c.chat, text: req ? asked(req, "telegram") : fit(text, room.telegram, more) };
    if (req) body.reply_markup = { inline_keyboard: [partial(req, "telegram") ? [{ text: "Deny", callback_data: `${req.id}:deny` }] : req.kind === "plan" ? [{ text: "Go Ahead", callback_data: `${req.id}:once` }, { text: "Not Yet", callback_data: `${req.id}:deny` }] : [{ text: "Allow Once", callback_data: `${req.id}:once` }, ...(req.rule || req.guide || each(req) ? [] : [{ text: "Always", callback_data: `${req.id}:always` }]), { text: "Deny", callback_data: `${req.id}:deny` }]] };
    const sent = await tg(c, "sendMessage", body);
    return sent.message_id;
  },
  async ended(c, id, text) {
    await tg(c, "editMessageText", { chat_id: c.chat, message_id: id, text: fit(text, room.telegram) });
  },
};

// discord
async function dc(c, method, url, body) {
  const res = await fetch(dcApi() + url, { method, headers: { authorization: `Bot ${c.token}`, "content-type": "application/json", "user-agent": "DiscordBot (https://github.com/rakazenmun/mun, 1)" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) }).catch(() => {
    throw lost("Can't reach Discord. Check your internet.");
  });
  if (res.status === 429) {
    const data = await res.json().catch(() => ({}));
    await sleep((data.retry_after || 1) * 1000);
    return dc(c, method, url, body);
  }
  if (res.status === 401) throw new Error("Discord turned down that bot token.");
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw (res.status < 500 ? Error : lost)(res.status === 403 || data.code === 50007 ? "The bot can't message you. Share a server with it and allow DMs from server members." : data.message || `Discord answered ${res.status}.`);
  }
  return res.status === 204 ? {} : res.json();
}

const discord = {
  async start(c) {
    const me = await dc(c, "GET", "/users/@me");
    c.bot = me.username;
    const user = await dc(c, "GET", `/users/${c.owner}`).catch(() => null);
    if (!user) throw new Error("Discord can't find that user ID.");
    c.ownerName = user.global_name || user.username;
    const ch = await dc(c, "POST", "/users/@me/channels", { recipient_id: c.owner });
    c.chat = ch.id;
    const top = await dc(c, "GET", `/channels/${c.chat}/messages?limit=1`);
    c.after = top[0]?.id || "0";
    if (!c.greeted) {
      await this.say(c, `mun is connected. ${help()}`);
      c.greeted = true;
    }
  },
  async loop(c, run) {
    while (run.on) {
      const list = await dc(c, "GET", `/channels/${c.chat}/messages?after=${c.after}&limit=50`).catch((err) => {
        if (run.on) note("discord", err.message);
        return null;
      });
      if (list && c.error) note("discord", "");
      for (const m of (list || []).sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1))) {
        c.after = m.id;
        if (m.author?.id !== c.owner) continue;
        const to = m.message_reference?.message_id;
        const ref = await refOf("discord", to);
        const out = handle(m.content, ref, "discord");
        if (out) await this.say(c, out).catch(() => {});
      }
      await sleep(wait() ? 3000 : 20);
    }
  },
  async say(c, text, req) {
    const sent = await dc(c, "POST", `/channels/${c.chat}/messages`, { content: req ? asked(req, "discord") : fit(text, room.discord, more), allowed_mentions: { parse: [] }, flags: QUIET });
    return sent.id;
  },
  async ended(c, id, text) {
    await dc(c, "PATCH", `/channels/${c.chat}/messages/${id}`, { content: fit(text, room.discord), flags: QUIET });
  },
};

const drivers = { telegram, discord };

function note(kind, error) {
  if (conf[kind] && conf[kind].error !== error) {
    conf[kind].error = error;
    keep();
  }
}

function halt(kind) {
  if (live[kind]) live[kind].on = false;
  delete live[kind];
}

async function run(kind) {
  halt(kind);
  const c = conf[kind];
  if (!c) return;
  const r = { on: true };
  live[kind] = r;
  try {
    await drivers[kind].start(c);
    c.error = "";
    keep();
  } catch (err) {
    note(kind, err.message);
    throw err;
  }
  drain(kind);
  drivers[kind].loop(c, r).catch((err) => note(kind, err.message));
}

export async function connect(kind, input) {
  if (!drivers[kind]) throw new Error("Pick Telegram or Discord.");
  const token = String(input.token || "").trim();
  if (!token) throw new Error("Paste the bot token.");
  const c = { token };
  if (kind === "telegram") c.code = String(crypto.randomInt(100000, 1000000));
  if (kind === "discord") {
    c.owner = String(input.owner || "").trim();
    if (!/^\d{15,22}$/.test(c.owner)) throw new Error("Paste your Discord user ID. It's a long number.");
  }
  conf[kind] = c;
  lines[kind].length = 0;
  try {
    await run(kind);
  } catch (err) {
    delete conf[kind];
    halt(kind);
    store.save("bridge.json", conf);
    throw err;
  }
  return view();
}

export function disconnect(kind) {
  halt(kind);
  lines[kind].length = 0;
  delete conf[kind];
  keep();
  return view();
}

async function deliver(kind, p) {
  const c = conf[kind];
  const d = drivers[kind];
  if (p.op === "chat") {
    const where = store.listProjects().length > 1 ? ` (${store.getProject(p.msg.project)?.name || p.msg.project})` : "";
    return d.say(c, `${p.msg.from}${where}: ${p.msg.text}`);
  }
  if (p.op === "request") {
    if (!broker.list().some((r) => r.id === p.request.id)) return;
    const id = await d.say(c, askText(p.request), p.request);
    (asks.get(p.request.id) || asks.set(p.request.id, { req: p.request }).get(p.request.id))[kind] = id;
  }
  const a = p.op === "answered" && asks.get(p.id);
  if (a?.[kind]) await d.ended(c, a[kind], `${askText(a.req).replace(/\n\nReply [^\n]+$/, "")}\n\n${said(a.req, p.choice)}.${p.command ? ` You changed it, so this runs instead:\n${seen(p.command)}` : ""}${p.why ? ` Reason: ${p.why}` : ""}`);
}

async function drain(kind) {
  if (busy[kind]) return;
  busy[kind] = true;
  const line = lines[kind];
  while (line.length && live[kind]) {
    const p = line[0];
    try {
      await deliver(kind, p);
    } catch (err) {
      if (err.lost) {
        await sleep(wait() ? 5000 : 50);
        continue;
      }
    }
    if (line[0] === p) line.shift();
  }
  busy[kind] = false;
}

function out(p) {
  const mine = p.op === "chat" ? ["user", "everyone"].includes(p.msg.to) && p.msg.from !== "user" : ["request", "answered"].includes(p.op);
  if (!mine) return;
  for (const kind of Object.keys(live)) {
    if (!conf[kind]?.owner || !conf[kind].chat) continue;
    const line = lines[kind];
    line.push(p);
    if (line.length > MOST) line.splice(Math.max(1, line.findIndex((x, i) => i && x.op === "chat")), 1);
    drain(kind);
  }
  if (asks.size > 200) asks.delete(asks.keys().next().value);
}

export function boot() {
  bus.on("out", (p) => out(p));
  const again = (kind) => run(kind).catch(() => conf[kind] && setTimeout(() => again(kind), 30000).unref());
  for (const kind of Object.keys(conf)) again(kind);
}

export function shutdown() {
  for (const kind of Object.keys(live)) halt(kind);
}
