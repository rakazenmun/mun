import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import * as store from "./store.js";
import { send } from "./bus.js";

let servers = store.load("mcp.json", []);
const live = new Map();

export function words(line) {
  return (String(line).match(/"[^"]*"|'[^']*'|\S+/g) || []).map((w) => w.replace(/^(["'])(.*)\1$/, "$2"));
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

export function list() {
  return servers.map((s) => {
    const l = live.get(s.id) || {};
    return { id: s.id, name: s.name, command: s.command, url: s.url, env: Object.keys(s.env || {}), headers: Object.keys(s.headers || {}), status: l.status || "off", error: l.error || "", tools: (l.tools || []).map((t) => t.name) };
  });
}

function changed() {
  send({ op: "mcp", servers: list() });
}

export async function connect(s) {
  await live.get(s.id)?.client?.close().catch(() => {});
  live.set(s.id, { status: "starting" });
  changed();
  const client = new Client({ name: "mun", version: "0.1.0" });
  try {
    if (s.url) await client.connect(new StreamableHTTPClientTransport(new URL(s.url), { requestInit: { headers: s.headers || {} } }));
    else {
      const [command, ...args] = words(s.command);
      const env = getDefaultEnvironment();
      if (process.platform === "darwin") env.PATH = `${env.PATH}:/opt/homebrew/bin:/usr/local/bin`;
      await client.connect(new StdioClientTransport({ command, args, env: { ...env, ...s.env }, stderr: "ignore" }));
    }
    const { tools } = await client.listTools();
    live.set(s.id, { status: "on", client, tools });
  } catch (err) {
    client.close().catch(() => {});
    live.set(s.id, { status: "error", error: err.code === "ENOENT" ? `Couldn't find ${words(s.command)[0]}. Check that it's installed and on your PATH.` : err.message });
  }
  changed();
}

export function boot() {
  for (const s of servers) connect(s);
}

export async function add(input) {
  const name = String(input.name || "").trim();
  const where = String(input.where || "").trim();
  if (!slug(name)) throw new Error("Give the server a name.");
  if (servers.some((s) => slug(s.name) === slug(name))) throw new Error(`There is already a server called ${name}.`);
  if (!where) throw new Error("Give a command or a URL.");
  const env = Object.fromEntries(String(input.env || "").split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const at = l.indexOf("=");
    if (at < 1) throw new Error(`Write each setting as NAME=value. "${l}" has no =.`);
    return [l.slice(0, at).trim(), l.slice(at + 1).trim()];
  }));
  const headers = Object.fromEntries(String(input.headers || "").split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const at = l.indexOf(":");
    if (at < 1) throw new Error(`Write each header as Name: value. "${l}" has no colon.`);
    return [l.slice(0, at).trim(), l.slice(at + 1).trim()];
  }));
  const s = { id: store.newId(), name, env, headers, ...(/^https?:\/\//.test(where) ? { url: where } : { command: where }) };
  servers = [...servers, s];
  store.save("mcp.json", servers);
  await connect(s);
  return list();
}

export function remove(id) {
  live.get(id)?.client?.close().catch(() => {});
  live.delete(id);
  servers = servers.filter((s) => s.id !== id);
  store.save("mcp.json", servers);
  changed();
  return list();
}

export function retry(id) {
  const s = servers.find((s) => s.id === id);
  if (!s) throw new Error("That server is gone.");
  return connect(s).then(list);
}

export function toolsFor(ids = []) {
  const out = [];
  for (const s of servers.filter((s) => ids.includes(s.id))) {
    for (const t of live.get(s.id)?.tools || []) {
      out.push({ name: `mcp_${slug(s.name)}_${t.name}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64), description: `${t.description || t.name} (from the ${s.name} MCP server)`, params: { type: "object", properties: {}, ...t.inputSchema }, mcp: { id: s.id, server: s.name, tool: t.name } });
    }
  }
  return out;
}

export async function call(id, tool, args, signal) {
  const l = live.get(id);
  if (l?.status !== "on") throw new Error("That MCP server isn't connected. The user can reconnect it in Settings.");
  const res = await l.client.callTool({ name: tool, arguments: args || {} }, undefined, { signal });
  const text = (res.content || []).map((c) => (c.type === "text" ? c.text : c.type === "resource" ? c.resource?.text || c.resource?.uri : `[${c.type}]`)).join("\n") || JSON.stringify(res.structuredContent ?? "");
  if (res.isError) throw new Error(text || "The tool failed.");
  return text;
}
