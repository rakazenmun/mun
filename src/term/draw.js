import { asker, noFlag, showAsk, verdict } from "./ask.js";
import { when } from "../../web/left.js";
import { money, span, width, wrap, safe } from "./text.js";

const TAIL = { run_command: 5, test: 12, setup: 5, check: 40 };
const signs = { add: "+", edit: "~", gone: "-" };
const states = { working: "is working", waiting: "is waiting", testing: "is waiting for the test", checking: "is waiting for the check", limit: "is waiting for its limit to reset", paused: "is paused in the app" };

const filled = (text) => text.split("\n").filter((l) => l.trim());
const tail = (text, n) => {
  const lines = filled(text);
  return [...(lines.length > n ? ["..."] : []), ...lines.slice(-n)].join("\n");
};

const nameOf = (name) => (/^[\w.-]+$/.test(name) ? name : `"${name}"`);

export function drawer(s, { keyboard, answer } = {}) {
  const ask = keyboard && asker(s, keyboard, answer);
  const held = [];
  const asks = new Map();
  let state = null;
  let row = "";
  let kind = "";
  let last = "";

  const lead = "  ";
  const look = (k) => (k === "thinking" ? s.dim : (x) => x);

  const idle = () => {
    if (row) return s.bottom(row, look(kind));
    s.bottom(state && states[state.status] ? `${state.agent} ${states[state.status]}${state.until ? ` (${when(state.until)})` : ""}  ${span(Date.now() - state.since)}` : "", s.dim);
  };

  const flush = () => {
    if (row) s.print({ raw: lead + look(kind)({ raw: row }).raw });
    row = "";
  };

  const gap = (now) => {
    flush();
    if (last && (last !== now || now !== "tool")) s.print();
    last = now;
  };

  const line = (x) => {
    if (x.kind !== kind || last !== x.kind) gap(x.kind);
    kind = x.kind;
    const rows = wrap(row + safe(x.text).replaceAll("\n", " "), s.cols() - width(lead) - 1);
    row = rows.pop();
    for (const r of rows) s.print({ raw: lead + look(kind)({ raw: r }).raw });
    if (!x.end) return;
    if (row) flush();
    else s.print();
  };

  const tool = (x) => {
    if (x.status === "running") return (state = { agent: x.agent, status: "working", since: Date.now() });
    gap("tool");
    const bad = x.status === "failed" || (x.name === "run_command" && /^exit code (?!0$)/.test(x.note));
    const name = x.name === "check" ? `check ${x.try} of ${x.most} by` : x.name === "test" ? `test${x.try ? ` ${x.try} of ${x.most}` : ""}` : x.name.replaceAll("_", " ");
    const end = x.status === "done" ? x.note : x.note || x.status;
    s.item((bad ? s.red : x.status === "denied" ? s.yellow : s.green)("*"), `${name} ${x.label}${end ? `  ${end}` : ""}`);
    const said = x.status === "denied" ? "" : TAIL[x.name] ? tail(x.output.replace(/^\[(host|box)[^\n]*\]\n[^\n]*\n?/, ""), TAIL[x.name]) : x.status === "failed" ? filled(x.output)[0] : "";
    if (said) s.block(said, "      ", s.dim);
  };

  const show = {
    start(x) {
      s.head(`${x.agent} works in ${x.folder} with ${x.model} (${x.key})`, s.bold);
      if (x.branch) s.head(`Its branch is ${x.branch}.`);
      if (x.issue) s.head(`${x.issue.called}: ${x.issue.title}, by ${x.issue.by}${x.issue.closed ? " (closed)" : ""}`);
      last = "start";
    },
    line,
    said(x) {
      gap("said");
      s.block(x.text, x.from === "user" ? "> " : `${x.from} > `, s.bold);
      for (const f of x.files || []) s.block(`File: ${f}`, lead);
    },
    text: (x) => (gap("text"), s.block(x.text, lead)),
    thinking: () => {},
    message(x) {
      if (x.to !== "user") return gap("tool"), s.block(`${x.agent} to ${x.to}: ${x.text}`, lead);
      if (!x.again) {
        gap("text");
        s.block(x.text, lead);
      }
      for (const f of x.files || []) s.block(`File: ${f}`, lead);
    },
    tool,
    note: (x) => (gap("tool"), s.block(x.text, lead, s.dim)),
    error: (x) => (gap("tool"), s.block(x.text, lead, s.red)),
    ask(x) {
      flush();
      last = "ask";
      asks.set(x.id, x);
      if (x.alone || !ask) return showAsk(s, x);
      ask.open(x);
    },
    answer(x) {
      const r = asks.get(x.id);
      if (!r) return;
      if (!ask || r.alone) return s.print({ raw: lead + (x.choice === "deny" ? s.yellow(noFlag(r)) : s.green("Allowed.")).raw });
      const mine = ask.mine();
      ask.close();
      const said = `${mine ? "" : "Answered somewhere else: "}${verdict(r, x)}${x.why ? ` ${x.why}` : ""}`;
      s.block(said, lead, x.choice === "deny" || x.choice === "off" ? s.yellow : s.green);
      if (x.command) s.block(`This runs instead: ${x.command}`, lead);
    },
    status(x) {
      if (state?.status !== x.status || state?.agent !== x.agent) state = { ...x, since: Date.now() };
      state.until = x.until;
    },
    beat() {},
    end(x) {
      flush();
      state = null;
      s.bottom("");
      if (x.state === "refused") return;
      s.print();
      if (x.state === "waiting") return s.head(x.why, s.yellow);
      const how = { done: s.green("Done"), stopped: s.yellow("Stopped"), failed: s.red("Didn't finish"), "test failed": s.red("Done, but the test didn't pass"), "check failed": s.red("Done, but the check isn't happy") }[x.state];
      s.print(s.t`${how} after ${span(x.ms)}. ${money(x.spent)}.`);
      if (x.why && x.state !== "stopped") s.head(x.why, s.red);
      if (x.test?.passed) s.head(`${x.test.command} passed on try ${x.test.tries}.`);
      if (x.test?.edits) s.head(x.test.edits, s.yellow);
      if (x.check?.passed && x.check.rounds) s.head(`${x.check.model} read the change and found no${x.check.rounds > 1 ? " more" : ""} problems.`);
      const n = x.files.length;
      s.print(n ? `${n} file${n === 1 ? "" : "s"} changed` : "No files changed.");
      for (const f of x.files.slice(0, 30)) s.item(signs[f.how], `${f.path}${f.plus === undefined ? "" : `  +${f.plus} -${f.minus}`}`);
      if (n > 30) s.print(`  and ${n - 30} more`);
      if (n && !x.test && x.hint) s.head(`No test ran. Next time add --test "${x.hint}" and it keeps going until that passes.`, s.dim);
      if (x.denied && !ask) s.print(s.yellow(`${x.denied} ask${x.denied === 1 ? " was" : "s were"} denied because nobody was there to answer.`));
      if (x.agent && n) s.head(x.git ? `To see it, run mun diff ${nameOf(x.agent)}. To add it to ${x.git.base}, run mun merge ${nameOf(x.agent)}.` : `To put the files back, run mun undo ${nameOf(x.agent)}.`, s.dim);
      else if (x.agent) return;
      else if (x.git) s.head(`The work is on the branch ${x.git.branch}. To add it to ${x.git.base}, run git merge ${x.git.branch}`);
      else if (n) s.print(s.dim("To put the files back, run mun undo."));
    },
  };

  const next = () => {
    while (held.length && !ask?.id()) one(held.shift());
  };

  function one(x) {
    if (ask?.id() && !(x.type === "answer" && x.id === ask.id())) return held.push(x);
    show[x.type]?.(x);
    if (!ask?.id()) idle();
  }

  const timer = s.live && setInterval(() => !ask?.id() && idle(), 1000);

  return {
    on(x) {
      one(x);
      next();
    },
    say(text) {
      s.print(s.yellow(text));
    },
    stop() {
      ask?.close();
      asks.clear();
      s.print(s.yellow("Stopping. Press Ctrl+C again to quit right away."));
    },
    end: () => (clearInterval(timer), s.close()),
  };
}
