import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const long = "x".repeat(70);
const names = ["get.item", "get_item", `${long}_a`, `${long}_b`, "last"];
const server = new Server({ name: "many", version: "1.0.0" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async ({ params }) => {
  const at = Number(params?.cursor || 0);
  if (process.env.ENDLESS && at) return { tools: [], nextCursor: String(at + 1) };
  return { tools: names.slice(at, at + 2).map((name) => ({ name, inputSchema: { type: "object" } })), ...(at + 2 < names.length && { nextCursor: String(at + 2) }) };
});
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => ({ content: [{ type: "text", text: params.name }] }));
await new Promise((r) => setTimeout(r, Number(process.env.DELAY) || 0));
await server.connect(new StdioServerTransport());
