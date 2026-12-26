import { line } from "../trigger.js";
import { title } from "./words.js";

const all = new Map();
export const added = () => [...all.values()];
export const drop = (id) => all.delete(id);

const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const some = (x, most) => String(x ?? "").slice(0, most);

function shape(link) {
  const [head, tail, more] = String(link || "").split("{key}");
  if (!/^https?:\/\/[\w.-]+(:\d+)?\/[^\s?#{}]*$/.test(head) || tail === undefined || more !== undefined || !/^[^\s{}]*$/.test(tail)) throw new Error("An issue link needs an address and one {key}, like https://tracker.example.com/t/{key}.");
  return new RegExp(`^(?:https?://)?${esc(head.replace(/^https?:\/\//, ""))}([\\w-][\\w.-]{0,59})${esc(tail)}(?:[/?#]\\S*)?$`, "i");
}

const WAIT = Number(process.env.MUN_ISSUE_MS) || 30000;
const late = () => new Promise((done, fail) => setTimeout(fail, WAIT, new Error("It took too long to answer. Try again.")).unref());

export function add(def, taken) {
  const { id, name = id, link, read, closes = "" } = def || {};
  if (!/^[a-z0-9-]{1,40}$/.test(id || "")) throw new Error("An issue source id must be lowercase letters, numbers and dashes.");
  const same = (x) => x.id === id || x.name.toLowerCase() === String(name).trim().toLowerCase();
  if ([...taken, ...all.values()].some(same)) throw new Error(`mun already has issues from ${line(name)}.`);
  if (typeof read !== "function") throw new Error(`Issue source ${id} needs a read function.`);
  const fits = shape(link);
  const source = {
    id, title,
    name: line(name).trim().slice(0, 40),
    find: (text) => {
      const key = fits.exec(String(text ?? "").trim())?.[1];
      return key ? { key } : null;
    },
    async read({ key }) {
      const url = link.replace("{key}", key);
      let i;
      try {
        i = await Promise.race([Promise.resolve().then(() => read(key)), late()]);
      } catch (err) {
        throw new Error(`${source.name}: ${line(String(err?.message || err))}`);
      }
      if (!i?.title) throw new Error(`${source.name} didn't send back an issue for ${key}.`);
      const talk = [].concat(i.comments || []).slice(-100).map((c) => ({ by: line(c?.by || "someone"), text: some(c?.text, 20000) }));
      return {
        key, ...(/^\d+$/.test(key) && { tag: `${source.name} ${key}` }), place: new URL(url).host, url,
        title: some(i.title, 1000), by: line(some(i.by || "someone", 200)), body: some(i.body, 200000), closed: !!i.closed,
        comments: [].concat(i.comments || []).length, talk, code: null,
      };
    },
    closes: ({ key }) => line(closes).replace("{key}", key),
  };
  all.set(id, source);
  return source;
}
