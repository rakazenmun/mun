import { askLine, guideNotes, unhide } from "../../web/asks.js";
import { spaced } from "./text.js";

const SOON = 500;
const words = { once: "Allowed once.", always: "Allowed always.", deny: "Denied.", off: "Turned off for this project." };
const plans = { once: "Go ahead.", deny: "Not yet." };

const flagOf = (r) => ({ command: r.test ? "" : "commands", web: "web", guide: "notes" })[r.kind] ?? (r.kind === "path" && !r.git ? (["list", "read"].includes(r.act) ? "read" : "write") : "all");

export const verdict = (r, a) => (r.kind === "plan" ? plans[a.choice] : a.choice === "off" && r.guide?.own ? "Turned off." : words[a.choice]);

function facts(r) {
  const more = {
    web: r.detail,
    open: r.detail,
    mcp: r.detail,
    text: r.detail,
    command: r.target,
    path: r.target,
    rule: r.target,
    plan: r.detail,
    helper: r.reason,
    guide: r.guide?.lines ? r.guide.lines.map((l) => (l.t === "gap" ? "..." : `${l.t} ${l.text}`)).join("\n") : r.detail,
  };
  return more[r.kind] ?? [r.target, r.detail].filter(Boolean).join("\n");
}

const notes = (r) => [
  r.act && r.kind === "command" && "Its box is still setting up, so this runs on this computer, not in the box.",
  r.kind === "command" && !r.act && !r.test && "It runs with your access, so it can reach outside the folder.",
  r.test && "This runs the code it just wrote.",
  r.test && r.detail,
  r.again && "You always allow this, but what it runs in package.json changed since then.",
  r.rule && `Your rule: ${r.rule}`,
  r.kind === "text" && "Local models can copy a tool call from a page or file they read. Check that you expected this one.",
  r.git && "Git can run code from these files the next time you use it in this folder.",
  r.kind === "helper" && "The helper uses the same key and model.",
  ...(r.guide ? guideNotes(r) : []),
].filter(Boolean);

function keysOf(r) {
  if (r.kind === "plan") return { y: ["once", "go ahead"], n: ["deny", "not yet"] };
  if (r.guide) return { y: ["once", "allow"], n: ["deny", "don't use"], o: ["off", r.guide.own ? "turn off" : "turn off here"] };
  if (r.act === "setup") return { y: ["once", "allow"], n: ["deny", "deny"] };
  return { y: ["once", "allow once"], ...(!r.rule && { a: ["always", "allow always"] }), n: ["deny", "deny"] };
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
  const flag = flagOf(r);
  return flag ? `Denied. Add --allow ${flag} to allow this.` : "Denied.";
}

export function asker(s, keyboard, answer) {
  let now = null;

  const draw = () => {
    if (now.why !== undefined) return s.bottom(`${now.r.kind === "plan" ? "What should change?" : "Why not?"} Press Enter to skip. ${now.why.slice(-(s.cols() - 50))}`, s.bold);
    s.bottom(Object.entries(now.keys).map(([k, [, text]]) => `${k} ${text}`).join("   "), s.bold);
  };

  const send = (choice, why) => {
    const { r } = now;
    now.sent = true;
    s.bottom("");
    answer(r, choice, why);
  };

  keyboard.on((key) => {
    if (!now || now.sent) return;
    if (now.why !== undefined) {
      if (key === "\x7f" || key === "\b") now.why = [...now.why].slice(0, -1).join("");
      else if (key[0] !== "\x1b") now.why = (now.why + key.replace(/[\r\n]+/g, " ").replace(/\p{Cc}/gu, "")).slice(0, 500);
      return /[\r\n]$/.test(key) ? send("deny", now.why.trim()) : draw();
    }
    const pick = now.keys[key.toLowerCase()];
    if (!pick || Date.now() - now.at < SOON) return;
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
