import { askLine, canEdit, each, guideNotes, isOdd, theirs, unhide, wallNotes } from "../../web/asks.js";
import { cut, spaced, width } from "./text.js";

const SOON = 500;
const words = { once: "Allowed once.", always: "Allowed always.", deny: "Denied.", off: "Turned off for this project." };
const plans = { once: "Go ahead.", deny: "Not yet." };

const flagOf = (r) => ({ command: r.test ? "" : { "no walls": "all", internet: "web" }[r.act] || "commands", web: "web", server: ["reach", "internet"].includes(r.act) ? "web" : "all", guide: "notes" })[r.kind] ?? (r.kind === "path" && !r.git ? (["list", "read"].includes(r.act) ? "read" : "write") : "all");

export const verdict = (r, a) => (r.kind === "plan" ? plans[a.choice] : a.choice === "off" && r.guide?.own ? "Turned off." : words[a.choice]);

function facts(r) {
  const more = {
    web: r.detail,
    open: r.detail,
    mcp: r.detail,
    server: r.target,
    text: r.detail,
    command: r.target,
    path: r.target,
    rule: r.target,
    press: r.detail || r.target,
    signin: [r.target, r.detail].filter(Boolean).join("\n"),
    plan: r.detail,
    helper: r.reason,
    guide: r.guide?.lines ? r.guide.lines.map((l) => (l.t === "gap" ? "..." : `${l.t} ${l.text}`)).join("\n") : r.detail,
  };
  return more[r.kind] ?? [r.target, r.detail].filter(Boolean).join("\n");
}

const notes = (r) => [
  ...wallNotes(r),
  r.test && "This runs the code it just wrote.",
  r.test && r.detail,
  r.rule && `Your rule: ${r.rule}`,
  r.kind === "text" && "Local models can copy a tool call from a page or file they read. Check that you expected this one.",
  r.mine && "You're signed in there, so what it sends only shows in mun. Open mun to allow it.",
  r.git && "Git can run code from these files the next time you use it in this folder.",
  r.kind === "helper" && "The helper uses the same key and model.",
  ...(r.guide ? guideNotes(r) : []),
].filter(Boolean);

export function keysOf(r) {
  if (r.kind === "plan") return { y: ["once", "go ahead"], n: ["deny", "not yet"] };
  if (r.guide) return { y: ["once", "allow"], n: ["deny", "don't use"], o: ["off", r.guide.own ? "turn off" : "turn off here"] };
  if (r.act === "setup") return { y: ["once", "allow"], n: ["deny", "deny"] };
  if (r.mine) return { n: ["deny", "deny"] };
  if (r.kind === "signin") return { y: ["once", "sign in"], n: ["deny", "not now"] };
  const edit = canEdit(r) && !isOdd(r.target) && !r.target.includes("\n");
  return { y: ["once", "allow once"], ...(!r.rule && !each(r) && { a: ["always", "allow always"] }), ...(edit && { e: ["edit", "change it"] }), n: ["deny", "deny"] };
}

export function showAsk(s, raw) {
  const r = unhide(raw);
  s.print();
  s.head(`? ${r.agent} ${askLine(r)}`, (x) => s.bold(s.yellow(x)));
  const count = s.block(spaced(facts(r)), "  | ");
  if (r.reason && r.kind !== "helper") s.block(`Reason: ${r.reason}`, "  ", s.dim);
  for (const n of notes(r)) s.block(n, "  ", s.yellow);
  return count;
}

export function noFlag(r) {
  if (r.rule) return "Denied. One of your rules says to ask you first.";
  if (theirs(r)) return "Denied. Only you can allow this, in mun.";
  const flag = flagOf(r);
  return flag ? `Denied. Add --allow ${flag} to allow this.` : "Denied.";
}

export function asker(s, keyboard, answer) {
  let now = null;

  const line = ({ text, at }) => {
    const room = s.cols() - 20;
    const left = text.slice(0, at);
    while (width(left.join("")) > room - 8) left.shift();
    return cut(`${left.join("")}\u258f${text.slice(at).join("")}`, room);
  };

  const draw = () => {
    if (now.edit) return s.bottom(`Change it: ${line(now.edit)}`, s.bold);
    if (now.why !== undefined) return s.bottom(`${now.r.kind === "plan" ? "What should change?" : "Why not?"} Press Enter to skip. ${now.why.slice(-(s.cols() - 50))}`, s.bold);
    s.bottom(Object.entries(now.keys).map(([k, [, text]]) => `${k} ${text}`).join("   "), s.bold);
  };

  const send = (choice, why) => {
    const { r } = now;
    const mine = now;
    now.sent = true;
    s.bottom("");
    answer(r, choice, why, choice === "deny" ? undefined : now.command)?.then((err) => {
      if (!err || now !== mine) return;
      s.block(err, "  ", s.yellow);
      now.sent = false;
      draw();
    });
  };

  const type = (key) => {
    const e = now.edit;
    const move = { "\x1b[D": e.at - 1, "\x1b[C": e.at + 1, "\x1b[H": 0, "\x1b[F": e.text.length, "\x01": 0, "\x05": e.text.length }[key];
    if (move !== undefined) e.at = Math.max(0, Math.min(e.text.length, move));
    else if (key === "\x7f" || key === "\b") {
      if (e.at) e.text.splice(--e.at, 1);
    } else if (key[0] !== "\x1b") {
      const [add, ...more] = key.split(/[\r\n]/);
      const text = [...add.replace(/\p{Cc}/gu, "")];
      e.text.splice(e.at, 0, ...text);
      e.at += text.length;
      if (more.length) return changed(e.text.join(""));
    }
    draw();
  };

  const changed = (text) => {
    const was = now.command ?? now.r.target;
    Object.assign(now, { edit: null, at: Date.now() });
    if (text.trim() && text !== was) {
      now.command = text === now.r.target ? undefined : text;
      s.block(`Changed to: ${spaced(unhide({ target: text }).target)}`, "  ");
    }
    draw();
  };

  keyboard.on((key) => {
    if (!now || now.sent) return;
    if (now.edit) return type(key);
    if (now.why !== undefined) {
      if (key === "\x7f" || key === "\b") now.why = [...now.why].slice(0, -1).join("");
      else if (key[0] !== "\x1b") now.why = (now.why + key.replace(/[\r\n]+/g, " ").replace(/\p{Cc}/gu, "")).slice(0, 500);
      return /[\r\n]$/.test(key) ? send("deny", now.why.trim()) : draw();
    }
    const pick = now.keys[key.toLowerCase()];
    if (!pick || Date.now() - now.at < SOON) return;
    if (pick[0] === "edit") {
      const text = [...(now.command ?? now.r.target)];
      now.edit = { text, at: text.length };
      return draw();
    }
    if (pick[0] !== "deny" || now.r.guide) return send(pick[0]);
    now.why = "";
    draw();
  });

  return {
    open(r) {
      const lines = showAsk(s, r);
      if (lines > s.rows() - 6) s.print(s.yellow(`This is ${lines} lines long. Scroll up to read all of it.`));
      now = { r, keys: keysOf(r), at: Date.now() };
      draw();
    },
    id: () => now?.r.id,
    mine: () => !!now?.sent,
    close() {
      now = null;
      s.bottom("");
    },
  };
}
