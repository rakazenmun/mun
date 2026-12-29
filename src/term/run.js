import { call, follow, leave, quit, reach } from "./door.js";
import { drawer } from "./draw.js";
import { keyboard, typed } from "./keyboard.js";
import { screen } from "./screen.js";
import { costLine, filesLine, headline, rowsOf, some, span, when } from "../../web/catchup.js";
import { json, safe } from "./text.js";

export const codes = { done: 0, failed: 1, refused: 1, "test failed": 3, "check failed": 3, waiting: 4, stopped: 130 };

export async function piped() {
  let text = "";
  for await (const d of process.stdin.setEncoding("utf8")) text += d;
  return text;
}

export async function run(words, o, version) {
  const text = words.length === 1 && words[0] === "-" ? await piped() : words.join(" ");
  if (!text.trim()) throw Object.assign(new Error('Say what to do, like mun run "fix the failing test".'), { usage: true });
  const { stdout } = process;
  const live = !!stdout.isTTY && !o.json && process.env.TERM !== "dumb";
  const stdin = live && words[0] !== "-" && !o["no-ask"] && !process.env.CI && typed();
  const watch = !!stdin?.isTTY;
  const s = screen(stdout, { live, color: live && !process.env.NO_COLOR });
  const keys = watch ? keyboard(stdin) : null;
  let door = null;
  let id = "";
  let stops = 0;
  let left = false;

  const answer = (r, choice, why, command) => call(door, "POST", `/api/requests/${r.id}`, { choice, why, command }).then(() => "", (err) => err.message);
  const ui = o.json ? { on: (x) => !["line", "status", "beat"].includes(x.type) && stdout.write(`${json(x)}\n`), say: () => {}, end: () => {} } : drawer(s, { keyboard: keys, answer });

  const stop = () => {
    if (++stops > 1 || !id || left) return quit(door, 130);
    ui.say("Stopping. Press Ctrl+C again to quit right away.");
    call(door, "POST", `/api/term/${id}/stop`).catch(() => {});
  };
  keys?.on((key) => key === "\x03" && stop());
  stdout.on("error", () => quit(door, 1));

  door = await reach(version);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, stop);

  const body = {
    folder: process.cwd(),
    job: text,
    link: words.length === 1,
    model: o.model,
    key: o.key,
    test: o.test,
    tries: o.tries,
    check: o.check,
    rounds: o.rounds,
    budget: o.budget,
    allow: o.allow,
    commands: o["allow-command"],
    go: o.continue,
    old: o.old,
    branch: o.branch,
    watch,
    lines: live,
    path: process.env.PATH,
  };
  const on = (x) => {
    if (x.type === "start") id = x.id;
    ui.on(x);
  };
  let end;
  for (let n = 0; ; n++) {
    end = await follow(door, body, on).catch((err) => {
      if (id || door.busy || n > 20) throw err;
    });
    if (end || id || door.busy || n > 20) break;
    await new Promise((done) => setTimeout(done, 500));
    door = await reach(version);
  }
  ui.end();
  if (!end) {
    end = { type: "end", state: "failed", why: "mun closed before the job was done. If the app closed, open it to see how far it got." };
    if (o.json) stdout.write(`${json(end)}\n`);
    else console.error(safe(end.why));
  } else if (end.state === "refused" && !o.json) console.error(safe(end.why));
  left = true;
  await new Promise((done) => stdout.write("", done));
  return leave(door, codes[end.state], (t) => !o.json && ui.say(t));
}

export async function models(version) {
  const s = screen(process.stdout, { live: false });
  const door = await reach(version);
  const { keys } = await call(door, "GET", "/api/term/models");
  const some = keys.filter((k) => k.models.length || k.why);
  for (const k of some) {
    s.print(k.key);
    for (const l of k.left) s.print(`  ${l}`);
    for (const m of k.models) s.print(`  ${m}`);
    if (k.why) s.print(`  ${k.why}`);
  }
  if (!some.length) s.print("No models yet. Add a key in the app, set ANTHROPIC_API_KEY, OPENAI_API_KEY or GEMINI_API_KEY, or start Ollama with a model in it.");
  return leave(door, 0, () => {});
}

export async function undo(version) {
  const s = screen(process.stdout, { live: false });
  const door = await reach(version);
  const { files, skipped } = await call(door, "POST", "/api/term/undo", { folder: process.cwd() });
  if (files.length) s.print(`Put back ${files.length} file${files.length === 1 ? "" : "s"}.`);
  for (const f of files) s.print(`  ${f}`);
  for (const f of skipped) s.print(`Couldn't put back ${f}.`);
  return leave(door, skipped.length ? 1 : 0, () => {});
}

const MOST = 12;

export async function news(version, o) {
  const s = screen(process.stdout, { live: !!process.stdout.isTTY && !o.json && process.env.TERM !== "dumb", color: !!process.stdout.isTTY && !process.env.NO_COLOR });
  const door = await reach(version);
  const { live, ...catchup } = await call(door, "POST", "/api/news");
  const { rows, busy, helped, files } = rowsOf(catchup, live);
  const cost = rows.length ? costLine(catchup.cost) : "";
  const leaves = () => leave(door, 0, () => {});
  if (o.json) {
    s.print({ raw: json({ from: catchup.from, to: catchup.to, cost: catchup.cost, busy, helped, rows: rows.map(({ name, project, group, text, more, files, extra, at }) => ({ agent: name, project, group, text, more, files, extra, at })) }) });
    return leaves();
  }
  if (!rows.length) {
    s.print(`Nothing new since ${when(catchup.from)}.${busy.length ? ` ${some(busy)} ${busy.length > 1 ? "are" : "is"} still working.` : ""}`);
    return leaves();
  }
  const colors = { needs: s.yellow, stuck: s.red, done: s.green, wrote: (x) => x };
  const place = (r) => (live.projects.length > 1 ? ` (${live.projects.find((p) => p.id === r.project)?.name})` : "");
  s.head(span(catchup), s.dim);
  s.head(`${headline(rows)} ${cost}`.trim());
  s.print();
  for (const r of rows.slice(0, MOST)) {
    s.item(colors[r.group]("*"), `${r.name}${place(r)} ${r.text}`);
    if (r.more) s.block(r.more, "    ", s.dim);
    if (r.files?.length) s.block(filesLine(r), "    ", s.dim);
  }
  if (rows.length > MOST) s.print(`  and ${rows.length - MOST} more. mun news --json has them all.`);
  if (helped.length) s.print(`  ${some(helped)} helped${files ? ` and changed ${files} file${files === 1 ? "" : "s"}` : ""}.`);
  if (busy.length) s.print(`  ${some(busy)} ${busy.length > 1 ? "are" : "is"} still working.`);
  return leaves();
}
