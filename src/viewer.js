import { AsyncLocalStorage } from "node:async_hooks";

const all = new AsyncLocalStorage();

// what a request starts goes on after it, and isn't that page asking anymore
export async function within(v, fn) {
  try {
    return await all.run(v, fn);
  } finally {
    v.over = true;
  }
}

export function viewer() {
  const v = all.getStore();
  return v && !v.over ? v : {};
}
