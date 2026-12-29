import crypto from "node:crypto";

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\$]/g, "\\$&");
const back = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" };
const plain = (s) => s.replace(/\\(?:u([0-9a-f]{4})|([\s\S]))/gi, (m, hex, c) => (hex ? String.fromCharCode(parseInt(hex, 16)) : back[c] ?? c));

// the values of a call whose json is broken, usually by real line breaks or bare quotes inside a file's text
export function fields(text, keys) {
  const key = `["']?(${keys.map(esc).join("|")})["']?\\s*:\\s*`;
  const first = new RegExp(`^[\\s{,]*${key}`);
  const next = new RegExp(`^"\\s*(?:,\\s*["']?(?:${keys.map(esc).join("|")})["']?\\s*:|\\}|$)`);
  const out = {};
  let rest = text;
  for (;;) {
    const m = first.exec(rest);
    if (!m) break;
    rest = rest.slice(m[0].length);
    if (rest[0] !== '"') {
      const v = /^(?:true|false|null|-?\d+(?:\.\d+)?|\[[^\]]*\])/.exec(rest);
      if (!v) return null;
      try {
        out[m[1]] = JSON.parse(v[0]);
      } catch {
        return null;
      }
      rest = rest.slice(v[0].length);
      continue;
    }
    let end = 0;
    let last = -1;
    for (let i = 1; i < rest.length; i++) {
      if (rest[i] === "\\") i++;
      else if (rest[i] === '"' && next.test(rest.slice(i, i + 200))) {
        const close = /^"\s*\}/.test(rest.slice(i, i + 200));
        if (!close) {
          end = i;
          break;
        }
        last = i;
      }
    }
    end ||= last;
    if (end < 1) return null;
    out[m[1]] = plain(rest.slice(1, end));
    rest = rest.slice(end + 1);
  }
  return Object.keys(out).length ? out : null;
}

const typed = (v, p) => {
  if (!p || p.type === "string") return v;
  try {
    return JSON.parse(v.trim());
  } catch {
    return p.type === "boolean" ? v.trim().toLowerCase() === "true" : v;
  }
};

// qwen writes calls as tags, and ollama throws the whole answer out when one closes in the wrong order
function tags(text, tools) {
  const out = [];
  for (const [, name, body] of text.matchAll(/<function=["']?([\w-]+)["']?\s*>([\s\S]*?)(?=<function=|<\/tool_call>|$)/g)) {
    const tool = tools.find((t) => t.name === name);
    if (!tool) continue;
    const props = tool.params?.properties || {};
    const spots = [...body.matchAll(/<parameter=["']?([\w-]+)["']?\s*>/g)].filter((m) => m[1] in props);
    const input = {};
    spots.forEach((m, i) => {
      const part = body.slice(m.index + m[0].length, spots[i + 1]?.index).replace(/\r?\n?(?:<\/(?:parameter|function)>\s*)+$/, "");
      input[m[1]] = typed(part.replace(/^\r?\n/, ""), props[m[1]]);
    });
    if ((tool.params?.required || []).every((k) => k === "reason" || input[k] !== undefined)) out.push({ id: "call_" + crypto.randomBytes(4).toString("hex"), name, input });
  }
  return out;
}

export function mend(text, tools) {
  if (/<function=/.test(text)) return tags(String(text), tools);
  const out = [];
  const parts = String(text).split(/<\/?tool_call>/).filter((p) => p.includes("{"));
  for (const p of parts) {
    const name = /["']?name["']?\s*:\s*["']([\w-]+)["']/.exec(p);
    const tool = name && tools.find((t) => t.name === name[1]);
    if (!tool) continue;
    const args = /["']?(?:arguments|parameters)["']?\s*:\s*\{/.exec(p);
    const keys = Object.keys(tool.params?.properties || {});
    const input = args && keys.length ? fields(p.slice(args.index + args[0].length), keys) : null;
    if (input && (tool.params.required || []).every((k) => k === "reason" || input[k] !== undefined)) out.push({ id: "call_" + crypto.randomBytes(4).toString("hex"), name: tool.name, input });
  }
  return out;
}
