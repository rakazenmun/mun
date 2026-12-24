import crypto from "node:crypto";

const sleep = (ms, signal) =>
  new Promise((done, fail) => {
    if (signal?.aborted) return fail(new Error("Stopped."));
    const t = setTimeout(done, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      fail(new Error("Stopped."));
    }, { once: true });
  });

const tokens = (s) => Math.ceil(String(s).length / 4);

function lastChat(history) {
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m.role !== "user") continue;
    const lines = m.content.split("\n").filter((l) => l.startsWith("[chat] "));
    if (!lines.length) continue;
    const hit = /^\[chat\] (.+?) to (.+?): ([\s\S]*)$/.exec(lines.at(-1));
    if (hit) return { from: hit[1], to: hit[2], text: hit[3] };
  }
  return { from: "user", to: "you", text: "" };
}

function others(history) {
  const line = [...history].reverse().find((m) => m.role === "user" && m.content.includes("[agents]"));
  const hit = /Other agents you can message: (.+)\./.exec(line?.content || "");
  return hit ? hit[1].split(", ").map((x) => x.replace(/ \(.*$/, "")) : [];
}

function plan(history) {
  const { from, to, text } = lastChat(history);
  const back = to === "everyone" ? "everyone" : from;
  const low = text.toLowerCase();
  const url = /https?:\/\/\S+/.exec(text)?.[0];
  const pal = from === "user" && others(history).find((n) => low.includes(n.toLowerCase()));
  if (pal) return { say: `I'll pass this to ${pal}.`, call: ["send_message", { to: pal, text: `The user asked: ${text}` }] };
  if (/^(never|ask me|don't ask)\b/.test(low)) {
    const how = low.startsWith("never") ? "never" : low.startsWith("ask") ? "ask" : "go";
    const command = /`(.+?)`/.exec(text)?.[1];
    const rule = text.replace(/^(never|ask me( first)? before|don't ask( me)? before) /i, "");
    return { say: "I'll offer that as a rule.", call: ["offer_rule", { how, rule: rule[0].toUpperCase() + rule.slice(1), ...(command && { kind: "command", target: command }) }] };
  }
  if (url) return { say: `I'll open ${url}.`, call: ["fetch_url", { url, reason: "The message has a link." }] };
  if (/\b(screen|click)\b/.test(low)) return { say: "I'll click the middle of my screen.", call: ["computer", { action: "click", x: 640, y: 400 }] };
  if (/\b(run|command)\b/.test(low)) return { say: "I'll run a small command.", call: ["run_command", { command: "echo hello from mun", reason: "The message asked for a command." }] };
  if (/\b(write|create|make|save)\b/.test(low)) return { say: "I'll write notes.md in my folder.", call: ["write_file", { path: "notes.md", content: `# Notes\n\n${text}\n` }] };
  if (/\b(delete|remove)\b/.test(low)) return { say: "I'll delete notes.md.", call: ["delete_file", { path: "notes.md" }] };
  if (/\b(read|open)\b/.test(low)) return { say: "I'll read notes.md.", call: ["read_file", { path: "notes.md" }] };
  if (/\b(list|folder|files)\b/.test(low)) return { say: "I'll look at my folder.", call: ["list_files", { path: "." }] };
  if (/\btasks?\b/.test(low)) return { say: "I'll check the task board.", call: ["list_tasks", {}] };
  return { call: ["send_message", { to: from === "user" ? back : "user", text: from === "user" ? `Test reply to "${text.slice(0, 200)}". This is mun's free test model, so nothing was billed.` : `${from} wrote to me: "${text.slice(0, 200)}"` }] };
}

export function test() {
  async function step({ system, history, signal, on }) {
    const last = history.at(-1);
    const thoughts = last.role === "tool" ? ["Looking at the result. ", "Telling them how it went."] : ["Reading the message. ", "Picking what to do next. ", "A free test model is answering, so this costs nothing."];
    let out = "";
    for (const t of thoughts) {
      await sleep(120, signal);
      on("thinking", t);
      out += t;
    }
    on("break");
    let p;
    if (last.role === "tool") {
      const r = last.results[0];
      const { from, to } = lastChat(history);
      p = { call: ["send_message", { to: to === "everyone" ? "everyone" : from, text: r.name === "offer_rule" && !r.isError ? "There's a card for that above. It's not a rule until you add it." : r.isError ? `That didn't work: ${r.output.slice(0, 300)}` : `Done. ${r.name} gave back:\n\n\`\`\`\n${r.output.slice(0, 300)}\n\`\`\`` }] };
    } else p = plan(history);
    if (p.say) {
      await sleep(80, signal);
      on("text", p.say);
      out += p.say;
    }
    const call = { id: "call_" + crypto.randomBytes(4).toString("hex"), name: p.call[0], input: p.call[1] };
    history.push({ role: "assistant", text: p.say || "", calls: [call] });
    return { calls: [call], stop: "tool_use", usage: { input: tokens(system + JSON.stringify(history)), output: tokens(out + JSON.stringify(call.input)) } };
  }

  function addUser(history, text) {
    if (text.startsWith("[screen]")) return;
    const last = history.at(-1);
    if (last?.role === "user") last.content += "\n" + text;
    else history.push({ role: "user", content: text });
  }

  function addResults(history, results) {
    history.push({ role: "tool", results: results.map((r) => ({ name: r.name, output: String(r.output), isError: !!r.isError })) });
  }

  function addReply(history, text, calls) {
    history.push({ role: "assistant", text, calls });
  }

  function own(m) {
    if (m.role === "tool") return !!m.results;
    if (m.role === "assistant") return !!m.calls;
    return m.role === "user" && typeof m.content === "string" && !m.images;
  }

  async function ask({ text }) {
    const names = [...text.matchAll(/^- (.+?): /gm)].map((m) => m[1]);
    const newest = text.split("Newest message").at(-1).toLowerCase();
    return { text: JSON.stringify({ agents: names.map((name) => ({ name, step_in: newest.includes(name.toLowerCase()), reason: newest.includes(name.toLowerCase()) ? "It was named." : "It wasn't named." })) }), usage: { input: tokens(text), output: 20 } };
  }

  return { step, ask, addUser, addResults, addReply, own, models: async () => ["mun-test"] };
}
