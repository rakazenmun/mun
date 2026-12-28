import * as store from "./store.js";

const picks = [
  { name: "Qwen Coder", tag: "qwen2.5-coder:7b", size: 4.7e9, note: "Writes code" },
  { name: "Qwen", tag: "qwen3:8b", size: 5.2e9, note: "General work" },
  { name: "Qwen Abliterated", tag: "huihui_ai/qwen3-abliterated:8b", size: 5.2e9, note: "Qwen with its refusals removed" },
  { name: "Qwen Small", tag: "qwen3.5:4b", size: 3.3e9, note: "Reads images. Runs the router" },
  { name: "DeepSeek R1", tag: "deepseek-r1:8b", size: 5.2e9, note: "Thinks step by step before it answers" },
];

const gone = { Granite: "granite4:3b", "Gemma 3": "gemma3:4b" };

export const list = () => store.settings().models || picks;
export const small = () => (list().find((m) => m.name === "Qwen Small") || picks.find((m) => m.name === "Qwen Small")).tag;
export const called = (tag) => list().find((m) => m.tag === tag)?.name || tag;
export const old = gone.Granite;

// a changed tag saves the whole list, so an old save still has the models mun dropped
export function boot() {
  const own = store.settings().models;
  if (!own) return;
  store.setSettings({ models: [...own.filter((m) => gone[m.name] !== m.tag), ...picks.filter((p) => !own.some((m) => m.name === p.name))] });
}
