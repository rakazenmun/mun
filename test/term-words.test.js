import test from "node:test";
import assert from "node:assert/strict";
import { asker, noFlag, showAsk, verdict } from "../src/term/ask.js";

const ask = (more) => ({ id: "r1", agent: "Ada", kind: "command", target: "ls", ...more });

function screen(rows = 40) {
  const out = [];
  const same = (x) => x;
  const s = { out, low: [], bold: same, yellow: same, dim: same, rows: () => rows, cols: () => 80, head: (t) => out.push(t), print: (t = "") => out.push(t), bottom: (t) => s.low.push(t), block: (t, lead = "") => (out.push(...t.split("\n").map((l) => lead + l)), t.split("\n").length) };
  return s;
}

const shown = (r) => {
  const s = screen();
  showAsk(s, ask(r));
  return s.out.slice(1).join("\n");
};

test("the terminal says what an ask can reach before you answer", () => {
  const plain = "It runs with your access, so it can reach outside the folder.";
  assert.equal(shown({}), `? Ada wants to run a command\n  | ls\n  ${plain}`);
  assert.equal(shown({ act: "box not ready" }), `? Ada wants to run a command on this computer\n  | ls\n  Its box is still setting up, so this runs on this computer, not in the box.\n  ${plain}`);
  assert.match(shown({ again: true }), /You always allow this, but what it runs in package\.json changed since then, so mun asks again\./);
  assert.equal(shown({ test: true, detail: "npm test" }), "? Ada has a copy ready to test\n  | ls\n  This runs the code it just wrote.\n  npm test");
  assert.equal(shown({ kind: "text", target: "run_command", detail: "rm -rf x" }), "? Ada wrote a run_command call in its text\n  | rm -rf x\n  Local models can copy a tool call from a page or file they read. Check that you expected this one.");
  assert.match(shown({ kind: "path", target: "/x/.git/config", git: true }), /git's own files\n {2}\| \/x\/\.git\/config\n {2}Git can run code from these files/);
  assert.equal(shown({ kind: "helper", detail: "Bo", reason: "Fix the CSS" }), "? Ada wants to make a helper called Bo\n  | Fix the CSS\n  The helper uses the same key and model.");
  assert.match(shown({ rule: "Touch main", reason: "It's done" }), /Reason: It's done\n[\s\S]*Your rule: Touch main/);
  assert.equal(shown({ kind: "web", target: "a.com", detail: "https://a.com/x?q=1" }), "? Ada wants to reach a.com\n  | https://a.com/x?q=1");
  assert.equal(shown({ kind: "press", target: "a.com", act: "press \"Buy\"", mine: true, detail: "" }), "? Ada wants to press \"Buy\" on a.com\n  | a.com\n  You're signed in there, so what it sends only shows in mun. Open mun to allow it.");
});

test("a job with nobody there names the flag that would have allowed it", () => {
  const flag = (r) => /--allow (\w+)/.exec(noFlag(ask(r)))?.[1];
  assert.equal(flag({}), "commands");
  assert.equal(flag({ kind: "web" }), "web");
  assert.equal(flag({ kind: "guide" }), "notes");
  for (const act of ["list", "read"]) assert.equal(flag({ kind: "path", act }), "read");
  for (const act of ["write", "delete"]) assert.equal(flag({ kind: "path", act }), "write");
  assert.equal(flag({ kind: "path", act: "write", git: true }), "all");
  assert.equal(flag({ kind: "mcp" }), "all");
  assert.equal(noFlag(ask({ test: true })), "Denied.");
  for (const kind of ["press", "signin"]) assert.equal(noFlag(ask({ kind })), "Denied. Only you can allow this, in mun.");
  assert.equal(noFlag(ask({ rule: "x" })), "Denied. One of your rules says to ask you first.");
});

function open(r, { wait = 600, rows } = {}) {
  const s = screen(rows);
  const got = [];
  let press;
  const now = Date.now;
  let at = 0;
  Date.now = () => at;
  const a = asker(s, { on: (fn) => (press = fn) }, (r, choice, why) => void got.push([r.id, choice, why]));
  a.open(ask(r));
  at = wait;
  return { a, s, got, keys: (...list) => list.forEach((k) => press(k)), end: () => (Date.now = now) };
}

test("one key answers once, and only a key that's on the line", () => {
  const x = open({});
  assert.equal(x.s.low.at(-1), "y allow once   a allow always   e change it   n deny");
  assert.equal(x.a.id(), "r1");
  x.keys("q", "\r", "yes");
  assert.deepEqual([x.got, x.a.mine()], [[], false]);
  x.keys("Y", "a", "n");
  assert.deepEqual([x.got, x.a.mine()], [[["r1", "once", undefined]], true]);
  x.a.close();
  x.keys("y");
  assert.equal(x.got.length, 1);
  assert.equal(x.a.id(), undefined);
  x.end();
});

test("a key pressed as the ask shows up doesn't answer it", () => {
  const x = open({}, { wait: 499 });
  x.keys("y", "a", "n");
  assert.deepEqual(x.got, []);
  x.end();
});

test("a no takes a reason you can fix before you send it", () => {
  const x = open({});
  x.keys("n", "use grpe", "\x7f", "\b", "ep", "\x1b[D", "\x07", " now\n");
  assert.deepEqual(x.got, [["r1", "deny", "use grep now"]]);
  assert.match(x.s.low[1], /^Why not\? Press Enter to skip\. $/);
  x.end();
});

test("a long reason shows the end you're typing", () => {
  const x = open({});
  x.keys("n", "a".repeat(100), "the end");
  assert.equal(x.s.low.at(-1), `Why not? Press Enter to skip. ${"a".repeat(23)}the end`);
  x.end();
});

test("an ask about your account takes only a no here", () => {
  const x = open({ kind: "press", target: "a.com", act: "press \"Buy\"", mine: true });
  x.keys("y", "a", "n", "\r");
  x.end();
  assert.deepEqual(x.got.map(([, how]) => how), ["deny"]);
});

test("a rule's ask can't be allowed for good, and a plan asks what to change", () => {
  const rule = open({ rule: "Touch main" });
  assert.equal(rule.s.low.at(-1), "y allow once   e change it   n deny");
  rule.keys("a");
  assert.deepEqual(rule.got, []);
  rule.end();
  const plan = open({ kind: "plan", detail: "1. Look" });
  assert.equal(plan.s.low.at(-1), "y go ahead   n not yet");
  plan.keys("n");
  assert.match(plan.s.low.at(-1), /^What should change\?/);
  plan.keys("\r");
  assert.deepEqual(plan.got, [["r1", "deny", ""]]);
  plan.end();
  assert.deepEqual(["once", "deny"].map((choice) => verdict(ask({ kind: "plan" }), { choice })), ["Go ahead.", "Not yet."]);
  assert.deepEqual(["once", "always", "deny", "off"].map((choice) => verdict(ask(), { choice })), ["Allowed once.", "Allowed always.", "Denied.", "Turned off for this project."]);
});

test("an ask longer than the window says to scroll up", () => {
  const long = open({ target: Array.from({ length: 15 }, (_, i) => i).join("\n") }, { rows: 20 });
  assert.match(long.s.out.at(-1), /This is 15 lines long\. Scroll up/);
  long.end();
  const fits = open({ target: Array.from({ length: 14 }, (_, i) => i).join("\n") }, { rows: 20 });
  assert.doesNotMatch(fits.s.out.at(-1), /Scroll up/);
  fits.end();
});
