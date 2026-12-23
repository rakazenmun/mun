const kinds = { iVBOR: "image/png", "/9j/": "image/jpeg", R0lG: "image/gif", UklG: "image/webp" };
const guess = (data) => kinds[Object.keys(kinds).find((k) => data.startsWith(k))] || "image/png";
const flat = (v) => (typeof v === "string" ? v : JSON.stringify(v ?? ""));

function input(v) {
  if (typeof v !== "string") return v || {};
  try {
    return JSON.parse(v || "{}");
  } catch {
    return {};
  }
}

function inline(url, name) {
  const [head, data] = url.split(",");
  return { type: head.slice(5).split(";")[0], name, data };
}

function read(m) {
  const out = { mine: ["assistant", "model"].includes(m.role) || ["function_call", "reasoning"].includes(m.type), text: [], images: [], calls: [], results: [] };
  const say = (s) => s?.trim() && out.text.push(s);
  const block = (b) => {
    const { functionCall: f, functionResponse: a, inlineData: d } = b;
    if (b.thought) return;
    if (f) out.calls.push({ id: f.id, name: f.name, input: f.args || {} });
    else if (a) out.results.push({ id: a.id, output: flat(a.response.error ?? a.response.output), isError: "error" in a.response });
    else if (d) out.images.push({ type: d.mimeType, data: d.data });
    else if (b.type === "tool_use") out.calls.push({ id: b.id, name: b.name, input: b.input });
    else if (b.type === "function_call") out.calls.push({ id: b.call_id, name: b.name, input: input(b.arguments) });
    else if (b.type === "tool_result") out.results.push({ id: b.tool_use_id, output: flat(b.content), isError: !!b.is_error });
    else if (b.type === "function_call_output") out.results.push({ id: b.call_id, output: flat(b.output), isError: false });
    else if (b.source) out.images.push({ type: b.source.media_type, data: b.source.data });
    else if (b.type === "image_url") out.images.push(inline(b.image_url.url));
    else if (b.type === "input_image") out.images.push(inline(b.image_url));
    else if (b.type === "input_file") out.images.push(inline(b.file_data, b.filename));
    else say(b.text || b.refusal);
  };

  if (m.role === "tool") {
    for (const x of m.results || [{ id: m.tool_call_id, output: m.content }]) out.results.push({ id: x.id, output: flat(x.output), isError: !!x.isError });
    return out;
  }
  if (m.type === "reasoning") return out;
  if (typeof m.content === "string") say(m.content);
  else for (const b of m.content || m.parts || [m]) block(b);
  for (const c of m.calls || []) out.calls.push({ ...c });
  for (const c of m.tool_calls || []) out.calls.push({ id: c.id, name: c.function.name, input: input(c.function.arguments) });
  for (const x of m.images || []) out.images.push(typeof x === "string" ? { type: guess(x), data: x } : x);
  return out;
}

export function convert(history, api) {
  const out = [];
  let me = null;
  let open = [];
  let n = 0;

  const close = () => {
    if (open.length) api.addResults(out, open.map((c) => ({ id: c.to, name: c.name, output: "Stopped before this ran.", isError: true, ...c.got })));
    open = [];
  };
  const flush = () => {
    if (!me) return;
    open = me.calls.map((c) => ({ ...c, to: `call_${++n}` }));
    if (me.text.length || open.length) api.addReply(out, me.text.join("\n"), open.map((c) => ({ id: c.to, name: c.name, input: c.input })));
    me = null;
  };

  for (const x of history.map(read)) {
    if (x.mine) {
      if (!me) close();
      me ||= { text: [], calls: [] };
      me.text.push(...x.text);
      me.calls.push(...x.calls);
      continue;
    }
    flush();
    for (const { id, ...got } of x.results) {
      const c = open.find((c) => !c.got && (!id || !c.id || c.id === id));
      if (c) c.got = got;
    }
    if (!x.text.length && !x.images.length) continue;
    close();
    api.addUser(out, x.text.join("\n"), x.images);
  }
  flush();
  close();
  return out;
}

export function adopt(r, api) {
  if (!api.own || r.history.every(api.own)) return false;
  const full = convert(r.history, api);
  const marks = r.marks.map((x) => {
    const old = r.history.slice(0, x.at);
    if (x.last) old[x.at - 1] = x.last;
    const now = convert(old, api);
    const last = now.at(-1);
    return { ...x, at: now.length, last: JSON.stringify(last) === JSON.stringify(full[now.length - 1]) ? null : last };
  });
  r.history = full;
  r.marks = marks;
  return true;
}
