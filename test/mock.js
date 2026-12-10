import http from "node:http";

export function mockServer() {
  const seen = [];
  const queue = { anthropic: [], openai: [], gemini: [] };

  const sse = (res, events) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const e of events) res.write((e.type && !e.candidates ? `event: ${e.type}\n` : "") + `data: ${JSON.stringify(e)}\n\n`);
    res.end();
  };

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : null;
      seen.push({ url: req.url, headers: req.headers, body });
      if (req.url.includes(":streamGenerateContent")) return sse(res, queue.gemini.shift());
      if (req.url.startsWith("/v1/models")) {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ data: [{ id: "claude-test", type: "model", display_name: "t", created_at: "2026-01-01T00:00:00Z" }], has_more: false, first_id: "claude-test", last_id: "claude-test" }));
      }
      if (req.url.startsWith("/v1/messages")) {
        const next = queue.anthropic.shift();
        if (next.fail) {
          res.writeHead(400, { "content-type": "application/json" });
          return res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: next.fail } }));
        }
        return sse(res, anthropicEvents(next));
      }
      if (req.url.startsWith("/oa/responses")) {
        const next = queue.openai.shift();
        if (next.fail) {
          res.writeHead(400, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: { message: next.fail, type: "invalid_request_error" } }));
        }
        return sse(res, next);
      }
      res.writeHead(404);
      res.end();
    });
  });

  return new Promise((done) => server.listen(0, "127.0.0.1", () => done({ server, seen, queue, url: `http://127.0.0.1:${server.address().port}` })));
}

function anthropicEvents(blocks) {
  const out = [{ type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-test", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 0 } } }];
  blocks.forEach((b, index) => {
    if (b.thinking) {
      out.push({ type: "content_block_start", index, content_block: { type: "thinking", thinking: "", signature: "" } });
      out.push({ type: "content_block_delta", index, delta: { type: "thinking_delta", thinking: b.thinking } });
      out.push({ type: "content_block_delta", index, delta: { type: "signature_delta", signature: "sig" } });
    } else if (b.text) {
      out.push({ type: "content_block_start", index, content_block: { type: "text", text: "" } });
      out.push({ type: "content_block_delta", index, delta: { type: "text_delta", text: b.text } });
    } else {
      out.push({ type: "content_block_start", index, content_block: { type: "tool_use", id: "toolu_" + index + Math.random().toString(36).slice(2, 6), name: b.tool, input: {} } });
      out.push({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } });
    }
    out.push({ type: "content_block_stop", index });
  });
  out.push({ type: "message_delta", delta: { stop_reason: blocks.some((b) => b.tool) ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
  out.push({ type: "message_stop" });
  return out;
}
