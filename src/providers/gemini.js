import crypto from "node:crypto";

const noThoughts = new Set();

const skip = "skip_thought_signature_validator";

function sign(m) {
  const i = m.parts.findIndex((p) => p.functionCall);
  if (i < 0 || m.parts[i].thoughtSignature) return m;
  return { ...m, parts: m.parts.with(i, { ...m.parts[i], thoughtSignature: skip }) };
}

export function gemini(secret, baseURL) {
  let made;
  const connect = async () => (made ||= new (await import("@google/genai")).GoogleGenAI({ apiKey: secret, httpOptions: baseURL ? { baseUrl: baseURL } : undefined }));

  async function step(args) {
    const { model, system, history, tools, signal, on, think = "medium" } = args;
    const config = {
      systemInstruction: system,
      tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.params })) }],
      abortSignal: signal,
    };
    if (!noThoughts.has(model)) config.thinkingConfig = { includeThoughts: think !== "off", ...level(model, think) };

    const ai = await connect();
    const parts = [];
    let usage = {};
    let last = null;
    let whole = "";
    try {
      const stream = await ai.models.generateContentStream({ model, contents: /gemini-2\./.test(model) ? history : history.map(sign), config });
      for await (const chunk of stream) {
        if (chunk.usageMetadata) usage = chunk.usageMetadata;
        whole = chunk.candidates?.[0]?.finishReason || whole;
        for (const p of chunk.candidates?.[0]?.content?.parts || []) {
          if (p.functionCall) {
            on("break");
            parts.push(p);
            last = null;
          } else if (typeof p.text === "string") {
            const kind = p.thought ? "thinking" : "text";
            if (last !== kind) on("break");
            on(kind, p.text);
            const prev = parts.at(-1);
            if (prev && last === kind && !prev.functionCall && !prev.thoughtSignature) {
              prev.text += p.text;
              if (p.thoughtSignature) prev.thoughtSignature = p.thoughtSignature;
            } else parts.push({ ...p });
            last = kind;
          } else if (p.thoughtSignature) {
            parts.push(p);
          }
        }
      }
    } catch (err) {
      // models without thinking reject includeThoughts
      if (config.thinkingConfig && !parts.length && /think/i.test(err.message || "")) {
        noThoughts.add(model);
        return step(args);
      }
      if (!whole) throw err;
    }

    history.push({ role: "model", parts: parts.length ? parts : [{ text: "" }] });
    const calls = parts
      .filter((p) => p.functionCall)
      .map((p) => {
        if (!p.functionCall.id) p.functionCall.id = "call_" + crypto.randomBytes(4).toString("hex");
        return { id: p.functionCall.id, name: p.functionCall.name, input: p.functionCall.args || {} };
      });
    return {
      calls,
      stop: calls.length ? "tool_use" : whole === "MAX_TOKENS" ? "length" : "end_turn",
      usage: { input: usage.promptTokenCount || 0, cached: usage.cachedContentTokenCount || 0, output: (usage.candidatesTokenCount || 0) + (usage.thoughtsTokenCount || 0) },
    };
  }

  function level(model, think) {
    if (/gemini-2\./.test(model)) return { thinkingBudget: { off: 0, low: 1024, medium: 8192, high: -1 }[think] };
    return { thinkingLevel: think === "off" ? "low" : think };
  }

  function addUser(history, text, images = []) {
    const parts = [...images.map((i) => ({ inlineData: { mimeType: i.type, data: i.data } })), { text }];
    const last = history.at(-1);
    if (last?.role === "user") last.parts.push(...parts);
    else history.push({ role: "user", parts });
  }

  function addResults(history, results) {
    history.push({
      role: "user",
      parts: results.map((r) => ({ functionResponse: { id: r.id, name: r.name, response: r.isError ? { error: r.output } : { output: r.output } } })),
    });
  }

  function addReply(history, text, calls) {
    history.push({ role: "model", parts: [...(text ? [{ text }] : []), ...calls.map((c) => ({ functionCall: { id: c.id, name: c.name, args: c.input } }))] });
  }

  async function ask({ model, system, text, max = 16, schema, signal }) {
    const config = { systemInstruction: system, maxOutputTokens: max, thinkingConfig: { thinkingBudget: 0 }, abortSignal: signal };
    if (schema) Object.assign(config, { responseMimeType: "application/json", responseJsonSchema: schema });
    const ai = await connect();
    let res;
    try {
      res = await ai.models.generateContent({ model, contents: text, config });
    } catch (err) {
      if (!/think/i.test(err.message || "")) throw err;
      res = await ai.models.generateContent({ model, contents: text, config: { ...config, maxOutputTokens: max + 400, thinkingConfig: { thinkingBudget: 128 } } });
    }
    const u = res.usageMetadata || {};
    return { text: res.text || "", usage: { input: u.promptTokenCount || 0, output: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) } };
  }

  async function models() {
    const list = [];
    const ai = await connect();
    const pager = await ai.models.list();
    for await (const m of pager) {
      if (!m.supportedActions || m.supportedActions.includes("generateContent")) list.push(m.name.replace(/^models\//, ""));
    }
    return list;
  }

  return { step, ask, addUser, addResults, addReply, own: (m) => !!m.parts, models };
}
