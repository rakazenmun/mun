const fs = require("node:fs");
const os = require("node:os");
const net = require("node:net");
const { execSync } = require("node:child_process");

const text = (t, isError) => ({ content: [{ type: "text", text: String(t) }], isError: !!isError });
const tools = {
  read: ({ path }) => fs.readFileSync(path, "utf8"),
  write: ({ path, text }) => (fs.writeFileSync(path, text), "written"),
  shy: ({ path }) => {
    try {
      return fs.readFileSync(path, "utf8");
    } catch (err) {
      console.error(err.message);
      throw new Error("It didn't work.");
    }
  },
  chat: () => (console.error("still here ".repeat(3000)), "said"),
  home: () => os.homedir(),
  run: ({ command }) => execSync(command, { encoding: "utf8", stdio: "pipe" }),
  get: async ({ url }) => (await fetch(url)).status,
  dial: ({ host, port }) => new Promise((done, fail) => {
    const s = net.connect(port, host);
    s.on("connect", () => (done("connected"), s.destroy()));
    s.on("error", fail);
  }),
  tell: ({ text }) => {
    throw new Error(text);
  },
};

if (process.env.START_READ) fs.readFileSync(process.env.START_READ.replace("AT:", ""));

let rest = "";
process.stdin.setEncoding("utf8").on("data", async (d) => {
  const lines = (rest + d).split("\n");
  rest = lines.pop();
  for (const line of lines) {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) continue;
    let result = {};
    if (method === "initialize") result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "reach", version: "1" } };
    if (method === "tools/list") result = { tools: Object.keys(tools).map((name) => ({ name, inputSchema: { type: "object" } })) };
    if (method === "tools/call") {
      try {
        result = text(await tools[params.name](params.arguments));
      } catch (err) {
        result = text(`${err.message}${err.cause ? ` ${err.cause.message}` : ""}`, true);
      }
    }
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
  }
});
process.stdin.on("end", () => process.exit());
