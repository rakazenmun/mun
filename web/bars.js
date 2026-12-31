import { $ } from "./text.js";
import { main } from "./draw.js";

const all = { "--head": ".head.sticky", "--write": ".composer" };
const set = (name, el) => document.body.style.setProperty(name, `${el ? el.offsetHeight : 0}px`);
const eye = new ResizeObserver(() => Object.entries(all).forEach(([name, sel]) => set(name, $(sel, main))));

// how tall the title and the message box are right now, for what has to stay clear of them
export function measure() {
  eye.disconnect();
  for (const [name, sel] of Object.entries(all)) {
    const el = $(sel, main);
    set(name, el);
    if (el) eye.observe(el);
  }
}
