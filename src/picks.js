import * as store from "./store.js";

const picks = [
  { name: "Qwen", tag: "qwen3:8b", size: 5.2e9, note: "General work" },
  { name: "Qwen Abliterated", tag: "huihui_ai/qwen3-abliterated:8b", size: 5.2e9, note: "Qwen with its refusals removed" },
  { name: "Qwen Small", tag: "qwen3.5:4b", size: 3.3e9, note: "Reads images. Runs the router" },
  { name: "Granite 4.2", tag: "granite4.2:3b", size: 2.2e9, note: "Small coder" },
  { name: "Ministral", tag: "ministral-3:3b", size: 3e9, note: "Quick chat" },
];

const gone = { Granite: "granite4:3b", "Gemma 3": "gemma3:4b", "DeepSeek R1": "deepseek-r1:8b", "Qwen Coder": "qwen2.5-coder:7b" };

export const list = () => store.settings().models || picks;
export const small = () => (list().find((m) => m.name === "Qwen Small") || picks.find((m) => m.name === "Qwen Small")).tag;
export const called = (tag) => list().find((m) => m.tag === tag)?.name || Object.keys(gone).find((n) => gone[n] === tag) || tag;
export const old = gone.Granite;
export const left = (tag) => Object.values(gone).includes(tag);
// left off the list, Developer Mode still shows them
export const off = () => Object.entries(gone).filter(([, tag]) => !list().some((m) => m.tag === tag)).map(([name, tag]) => ({ name, tag }));

// a changed tag saves the whole list, so an old save still has the models mun dropped
export function boot() {
  const own = store.settings().models;
  if (!own) return;
  store.setSettings({ models: [...own.filter((m) => gone[m.name] !== m.tag), ...picks.filter((p) => !own.some((m) => m.name === p.name))] });
}
