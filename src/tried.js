// what bench/exam.js found, the same jobs 3 times over. node bench/exam.js --out exam-out --card --save writes this file
export const on = { mun: "0.3.0", at: "2026-12-30" };
export const tried = {
  "lfm3:1.7b": { size: 1100000000, sees: false, think: "off", mem: 1500000000, secs: {tools: 16, coding: 56, router: 5, chat: 9}, good: [], score: {tools: [20, 24], coding: [13, 16], router: [5, 8], chat: [13, 16]} },
  "qwen3.5:0.8b": { size: 1300000000, sees: true, think: "off", mem: 900000000, secs: {tools: 40, coding: 361, router: 9, chat: 16}, good: [], score: {tools: [6, 12], coding: [2, 8], router: [2, 8], chat: [3, 8]} },
  "llama3.2:3b": { size: 2000000000, sees: false, think: "off", mem: 3500000000, secs: {tools: 44, coding: 69, router: 7, chat: 13}, good: [], score: {tools: [7, 12], coding: [1, 8], router: [2, 8], chat: [5, 8]} },
  "granite4:3b": { size: 2100000000, sees: false, think: "off", mem: 3200000000, secs: {tools: 44, coding: 132, router: 14, chat: 15}, good: [], score: {tools: [12, 15], coding: [0, 3], router: [1, 8], chat: [13, 16]} },
  "granite4.2:3b": { size: 2200000000, sees: false, think: "off", mem: 3800000000, secs: {tools: 96, coding: 148, router: 10, chat: 36}, good: ["coding"], score: {tools: [21, 24], coding: [24, 24], router: [5, 8], chat: [3, 8]} },
  "qwen3.5:2b": { size: 2700000000, sees: true, think: "off", mem: 3300000000, secs: {tools: 42, coding: 43, router: 4, chat: 12}, good: [], score: {tools: [8, 12], coding: [6, 9], router: [4, 8], chat: [4, 8]} },
  "nemotron-3-nano:4b": { size: 2800000000, sees: false, think: "off", mem: 3400000000, secs: {tools: 74, coding: 157, router: 17, chat: 33}, good: [], score: {tools: [7, 12], coding: [2, 8], router: [13, 16], chat: [4, 8]} },
  "ministral-3:3b": { size: 3000000000, sees: true, think: "off", mem: 3800000000, secs: {tools: 28, coding: 98, router: 9, chat: 9}, good: ["chat"], score: {tools: [18, 24], coding: [4, 8], router: [12, 16], chat: [22, 24]} },
  "qwen3.5:4b": { size: 3300000000, sees: true, think: "off", thinks: {coding: "medium"}, mem: 4200000000, secs: {tools: 42, coding: 169, router: 13, chat: 29}, good: ["tools", "coding", "router", "chat"], score: {tools: [35, 36], coding: [23, 24], router: [22, 24], chat: [23, 24]} },
  "gemma3:4b": { size: 3400000000, sees: true, think: "off", mem: 3100000000, secs: {tools: 43, coding: 161, router: 8, chat: 17}, good: [], score: {tools: [11, 15], coding: [0, 3], router: [13, 16], chat: [3, 8]} },
  "qwen2.5-coder:7b": { size: 4700000000, sees: false, think: "off", mem: 5600000000, secs: {tools: 47, coding: 235, router: 20, chat: 12}, good: [], score: {tools: [18, 24], coding: [0, 3], router: [13, 16], chat: [13, 16]} },
  "qwen3:8b": { size: 5200000000, sees: false, think: "off", thinks: {coding: "medium"}, mem: 8000000000, secs: {tools: 58, coding: 629, router: 20, chat: 15}, good: ["tools", "coding", "chat"], score: {tools: [36, 36], coding: [23, 24], router: [12, 16], chat: [23, 24]} },
};
