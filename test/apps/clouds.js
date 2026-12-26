import http from "node:http";
import zlib from "node:zlib";

// fake anthropic and openai endpoints for the real apps, no account needed

const open = { gzip: zlib.gunzipSync, zstd: zlib.zstdDecompressSync, br: zlib.brotliDecompressSync };

export function clouds() {
  const seen = [];
  const steps = [];
  let n = 0;
  let names = [];
  // each app puts its own prefix on mun's tools
  const full = (tool) => names.find((x) => new RegExp(`^(mcp__mun__|mun[-_])?${tool}$`).test(x)) || tool;
  const server = http.createServer((req, res) => {
    const parts = [];
    req.on("data", (d) => parts.push(d));
    req.on("end", () => {
      const raw = Buffer.concat(parts);
      const text = String(open[req.headers["content-encoding"]]?.(raw) || raw);
      const body = text.startsWith("{") ? JSON.parse(text) : {};
      const a = /^\/v1\/messages(\?|$)/.test(req.url);
      if (req.method !== "POST" || !(a || req.url.endsWith("/responses"))) return res.writeHead(404, { "content-type": "application/json" }).end("{}");
      names = (body.tools || []).flatMap((t) => t.tools || t).map((t) => t.name);
      seen.push({ body, text });
      const step = steps.shift() || [{ text: "Done." }];
      n++;
      if (step.fail) return res.writeHead(step.fail, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "error", message: step[0].text } }));
      res.writeHead(200, { "content-type": "text/event-stream" });
      const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      (a ? anthropic : openai)(step, ev);
      res.end();
    });
  });

  function anthropic(step, ev) {
    ev("message_start", { message: { id: `msg_${n}`, type: "message", role: "assistant", model: "claude-sonnet-5-6", content: [], stop_reason: null, usage: { input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 1 } } });
    step.forEach((b, index) => {
      const [content_block, delta] = b.think
        ? [{ type: "thinking", thinking: "", signature: "" }, { type: "thinking_delta", thinking: b.think }]
        : b.text
          ? [{ type: "text", text: "" }, { type: "text_delta", text: b.text }]
          : [{ type: "tool_use", id: `toolu_${n}_${index}`, name: full(b.tool), input: {} }, { type: "input_json_delta", partial_json: JSON.stringify(b.input) }];
      ev("content_block_start", { index, content_block });
      ev("content_block_delta", { index, delta });
      if (b.think) ev("content_block_delta", { index, delta: { type: "signature_delta", signature: "c2ln" } });
      ev("content_block_stop", { index });
    });
    ev("message_delta", { delta: { stop_reason: step.some((b) => b.tool) ? "tool_use" : "end_turn" }, usage: { output_tokens: 20 } });
    ev("message_stop", {});
  }

  function openai(step, ev) {
    ev("response.created", { response: { id: `resp_${n}` } });
    const output = step.map((b, i) => b.think
      ? { type: "reasoning", id: `rs_${n}_${i}`, summary: [{ type: "summary_text", text: b.think }], encrypted_content: "x" }
      : b.text
        ? { type: "message", id: `msg_${n}_${i}`, role: "assistant", content: [{ type: "output_text", text: b.text }] }
        : { type: "function_call", id: `fc_${n}_${i}`, call_id: `call_${n}_${i}`, name: b.tool, arguments: JSON.stringify(b.input) });
    output.forEach((item, output_index) => {
      ev("response.output_item.added", { output_index, item: { ...item, ...(item.summary && { summary: [] }), ...(item.content && { content: [] }) } });
      if (item.summary) {
        ev("response.reasoning_summary_part.added", { item_id: item.id, output_index, summary_index: 0 });
        ev("response.reasoning_summary_text.delta", { item_id: item.id, output_index, summary_index: 0, delta: item.summary[0].text });
      }
      if (item.content) ev("response.output_text.delta", { item_id: item.id, output_index, delta: item.content[0].text });
      ev("response.output_item.done", { output_index, item });
    });
    ev("response.completed", { response: { id: `resp_${n}`, output, usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 900 }, output_tokens: 20, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 1020 } } });
  }

  return new Promise((done) => server.listen(0, "127.0.0.1", () => done({ url: `http://127.0.0.1:${server.address().port}`, seen, steps, close: () => (server.closeAllConnections(), server.close()) })));
}
