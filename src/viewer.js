import { AsyncLocalStorage } from "node:async_hooks";

const all = new AsyncLocalStorage();

export const within = (v, fn) => all.run(v, fn);
export const viewer = () => all.getStore() || {};
