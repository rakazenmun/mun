import * as store from "./store.js";

const all = () => store.load("trackers.json", {});

export const get = (at) => (Object.hasOwn(all(), at) ? all()[at] : null);
export const keep = (at, entry) => store.save("trackers.json", { ...all(), [at]: entry });
export const find = (test) => Object.keys(all()).find(test);

export function drop(at) {
  const { [at]: gone, ...rest } = all();
  store.save("trackers.json", rest);
}
