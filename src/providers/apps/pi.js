import fs from "node:fs";
import path from "node:path";
import * as clis from "../../clis.js";
import { Child, answer, aside, begin, mistake } from "./child.js";
import { app } from "./session.js";
import { offer } from "./tools.js";

const ID = "pi";
const bare = ["--mode", "rpc", "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-context-files", "--no-themes", "--no-approve", "--offline"];
const plans = new Map();

// pi loads this file itself, so it can't sit inside mun's packed app
const bridge = `import fs from "node:fs";
import http from "node:http";

const { url, headers, tools } = JSON.parse(fs.readFileSync(process.env.MUN_PI_TOOLS, "utf8"));

function call(name, input, signal) {
  return new Promise((done, fail) => {
    const req = http.request(url, { method: "POST", headers: { ...headers, "content-type": "application/json" }, signal }, (res) => {
      let text = "";
      res.setEncoding("utf8").on("data", (d) => (text += d)).on("error", fail).on("end", () => {
        try {
          done(JSON.parse(text).result);
        } catch {
          fail(new Error("mun closed."));
        }
      });
    });
    req.on("error", fail);
    req.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } }));
  });
}

export default function (pi) {
  for (const t of tools) {
    pi.registerTool({
      name: t.name,
      label: t.name,
      description: t.description,
      parameters: t.params,
      async execute(id, input, signal) {
        const { content, isError } = await call(t.name, input, signal);
        if (isError) throw new Error(content[0].text);
        return { content, details: {} };
      },
    });
  }
}
`;

class Pi extends Child {
  maker = "custom";
  priced = true;

  async start(resume) {
    const { url, headers, token } = await offer(this);
    const back = resume && fs.existsSync(resume) ? resume : null;
    if (!back) this.last = null;
    const args = [
      ...bare,
      "--system-prompt", this.put("system.md", this.system),
      "--thinking", this.think || "medium",
      ...(this.names ? ["--extension", this.put("mun.mjs", bridge), "--tools", this.names] : ["--no-tools"]),
      ...(this.model === "default" ? [] : ["--model", this.model]),
      ...(back ? ["--session", back] : this.names ? ["--session-dir", path.join(this.dir, "sessions")] : ["--no-session"]),
    ];
    this.launch(args, { MUN_PI_TOOLS: this.put("tools.json", JSON.stringify({ url, headers, tools: this.tools })) }, token);
    const { model, sessionFile } = await this.call({ type: "get_state" });
    if (!model) throw clis.trouble(ID, "signedout");
    this.used = model.id;
    this.sid = sessionFile;
    this.free = await covered(model.provider);
    await this.call({ type: "set_steering_mode", mode: "all" });
  }

  got(m) {
    if (m.type === "response") this.answered(m.id, !m.success && mistake(ID, m.error), m.data);
    else if (m.type === "message_update") {
      const e = m.assistantMessageEvent;
      if (/_start$/.test(e.type)) this.stop();
      if (e.type === "thinking_delta") this.hear("thinking", e.delta);
      if (e.type === "text_delta") this.hear("text", e.delta);
    } else if (m.type === "message_end" && m.message.role === "assistant") {
      this.pay(m.message.usage);
      this.wrong = m.message.stopReason === "error" ? m.message.errorMessage || "No answer came back." : null;
    } else if (m.type === "compaction_end") this.pay(m.result?.usage);
    else if (m.type === "tool_execution_end" && !m.isError && !this.tools.some((t) => t.name === m.toolName)) this.ban(m.toolName);
    else if (m.type === "agent_settled") this.finish(this.wrong && !this.halting ? mistake(ID, this.wrong) : null);
  }

  pay(u) {
    if (!u) return;
    const [cached, written] = [u.cacheRead || 0, u.cacheWrite || 0];
    this.spend({ input: (u.input || 0) + cached + written, cached, written, output: u.output || 0, cost: this.free ? 0 : u.cost?.total || 0 });
  }

  // talk
  body(text, images) {
    return { message: text, images: images.filter((i) => i.type.startsWith("image/")).map((i) => ({ type: "image", data: i.data, mimeType: i.type })) };
  }

  async say(text, images) {
    this.spoil();
    this.wrong = null;
    await this.call({ type: "prompt", ...this.body(text, images) });
  }

  steer(text, images) {
    return this.call({ type: "steer", ...this.body(text, images) });
  }

  async interrupt() {
    await this.call({ type: "clear_queue" });
    await this.call({ type: "abort" });
  }
}

// a plan someone signed in with costs nothing per message
async function covered(provider) {
  if (!plans.has(provider)) {
    const { out } = await clis.capture(ID, ["auth", "check", "--provider", provider, "--json", "--no-refresh"], { ms: 20000 });
    plans.set(provider, /"authType":\s*"oauth"/.test(out));
  }
  return plans.get(provider);
}

async function models() {
  const child = clis.run(ID, [...bare, "--no-session"]);
  try {
    return await new Promise((done, fail) => {
      child.on("error", fail);
      child.on("close", () => fail(clis.trouble(ID, "closed", child.tail.trim().split("\n").at(-1).slice(0, 300))));
      clis.lines(child.stdout, (m) => m.command === "get_available_models" && done(m.data?.models.map((x) => `${x.provider}/${x.id}`) || []));
      child.stdin.write(`${JSON.stringify({ type: "get_available_models" })}\n`);
    });
  } finally {
    child.stdin.end();
    setTimeout(() => clis.kill(child), 3000).unref();
  }
}

clis.checker(ID, async () => {
  const version = await clis.version(ID, [0, 85, 0]);
  plans.clear();
  if (!(await models()).length) throw clis.trouble(ID, "signedout");
  return { version, plan: false };
});

const make = (args) => new Pi(ID, args);

export const pi = () => app(ID, ID, {
  open: (id, args, fresh) => begin(make(args), !fresh && args.history),
  ask: (id, { model, system, text }) => aside(make, { model, system }, (s) => answer(s, text)),
  models: async () => ["default", ...(await models())],
});
