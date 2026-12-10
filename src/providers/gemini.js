import { GoogleGenAI } from "@google/genai";
import crypto from "node:crypto";

const noThoughts = new Set();

export function gemini(secret, baseURL) {
  const ai = new GoogleGenAI({ apiKey: secret, httpOptions: baseURL ? { baseUrl: baseURL } : undefined });

  async function step({ model, system, history, tools, signal, on }) {
    const config = {
      systemInstruction: system,
      tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.params })) }],
      abortSignal: signal,
    };
    if (!noThoughts.has(model)) config.thinkingConfig = { includeThoughts: true };

    const parts = [];
    let usage = {};
    let last = null;
    try {
      const stream = await ai.models.generateContentStream({ model, contents: history, config });
      for await (const chunk of stream) {
        if (chunk.usageMetadata) usage = chunk.usageMetadata;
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
        return step({ model, system, history, tools, signal, on });
      }
      throw err;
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
      stop: calls.length ? "tool_use" : "end_turn",
      usage: { input: usage.promptTokenCount || 0, output: (usage.candidatesTokenCount || 0) + (usage.thoughtsTokenCount || 0) },
    };
  }

  function addUser(history, text) {
    const last = history.at(-1);
    if (last?.role === "user") last.parts.push({ text });
    else history.push({ role: "user", parts: [{ text }] });
  }

  function addResults(history, results) {
    history.push({
      role: "user",
      parts: results.map((r) => ({ functionResponse: { id: r.id, name: r.name, response: r.isError ? { error: r.output } : { output: r.output } } })),
    });
  }

  async function models() {
    const list = [];
    const pager = await ai.models.list();
    for await (const m of pager) {
      if (!m.supportedActions || m.supportedActions.includes("generateContent")) list.push(m.name.replace(/^models\//, ""));
    }
    return list;
  }

  return { step, addUser, addResults, models };
}
