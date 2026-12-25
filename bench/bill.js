// splits the tokens of a run by what they were and prices them the way anthropic caches a chat
const PRICE = [2, 0.1, 10];

const plain = (v) => (typeof v === "string" ? v : JSON.stringify(v));

function kind(name) {
  return { list_files: "lists", read_file: "files", search_files: "search", run_command: "commands" }[name] || "other";
}

export function split(body) {
  const names = new Map();
  const out = [["tools", plain(body.tools || [])], ["system", plain(body.system || "")]];
  for (const m of body.messages) {
    if (m.role === "tool") {
      out.push([kind(m.tool_name), m.content]);
      continue;
    }
    for (const c of m.tool_calls || []) out.push(["calls", c.function.name + plain(c.function.arguments)]);
    for (const b of typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content) {
      if (b.type === "tool_use") names.set(b.id, b.name);
      const part = b.type === "tool_use" ? "calls" : b.type === "tool_result" ? kind(names.get(b.tool_use_id)) : m.role === "assistant" ? "words" : "chat";
      out.push([part, b.type === "tool_use" ? b.name + plain(b.input) : plain(b.type === "tool_result" ? b.content : b.text || b.thinking || "")]);
    }
  }
  return out;
}

export function bill(calls, price = PRICE) {
  const total = { input: 0, cached: 0, written: 0, output: 0, cost: 0, parts: {}, first: 0 };
  let kept = [];
  for (const c of calls) {
    const bits = split(c.body);
    const chars = bits.reduce((n, [, s]) => n + s.length, 0);
    const rate = c.input / chars;
    let same = 0;
    while (same < bits.length && kept[same] === bits[same][1]) same++;
    const cached = Math.round(bits.slice(0, same).reduce((n, [, s]) => n + s.length, 0) * rate);
    kept = bits.map(([, s]) => s);
    total.first ||= c.input;
    total.input += c.input;
    total.cached += cached;
    total.written += c.input - cached;
    total.output += c.output;
    for (const [k, s] of bits) total.parts[k] = (total.parts[k] || 0) + s.length * rate;
  }
  for (const k of Object.keys(total.parts)) total.parts[k] = Math.round(total.parts[k]);
  total.cost = (total.cached * price[1] + total.written * price[0] * 1.25 + total.output * price[2]) / 1e6;
  return total;
}
