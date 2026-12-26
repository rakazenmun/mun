import * as store from "./store.js";
import { cleaner } from "./bus.js";
import * as keep from "./old/keep.js";
import { matcher } from "./old/keep.js";

const MOST = 40;
const breathe = () => new Promise((r) => setImmediate(r));

const snip = (text, m) => {
  const t = text.slice(0, 200000).replace(/\s+/g, " ").trim();
  const low = t.toLowerCase();
  const at = low.length === t.length ? Math.max(0, Math.min(...m.list.map((w) => low.indexOf(w)).filter((i) => i >= 0), t.length)) : 0;
  const from = at > 60 ? Math.max(0, t.lastIndexOf(" ", at - 40)) : 0;
  return `${from ? "…" : ""}${t.slice(from, from + 220).trim()}${t.length > from + 220 ? "…" : ""}`;
};

async function mine(m) {
  const out = [];
  const log = store.chatLog();
  let since = performance.now();
  for (let i = log.length - 1; i >= 0 && out.length < MOST; i--) {
    const x = log[i];
    if (performance.now() - since > 12) {
      await breathe();
      since = performance.now();
    }
    if (!x || !store.getProject(x.project || "main")) continue;
    const text = [x.text, ...(x.files || []).map((f) => f.name)].join(" ");
    if (!m.hit(m.flat(text))) continue;
    out.push({ kind: "chat", id: x.id, project: x.project || "main", from: x.from, to: x.to, at: x.at, text: snip(text, m) });
  }
  return out;
}

async function theirs(m) {
  const clean = cleaner();
  const out = [];
  for (const { c, hits } of await keep.find(m, MOST)) {
    const base = { kind: "old", id: c.id, app: c.app, title: clean(c.title), folder: clean(c.folder) };
    let all = [];
    if (hits.length) try {
      all = keep.some(c.id, hits);
    } catch {
      continue;
    }
    const good = hits.flatMap((n, i) => {
      const r = all[i];
      const text = r && clean(r.k ? `${r.k} ${r.t}` : r.t);
      return text && m.hit(m.flat(text)) ? [{ ...base, n, from: r.r, at: r.at || c.end, text: snip(text, m) }] : [];
    });
    if (!good.length && m.hit(m.flat(`${base.title} ${base.folder}`))) good.push({ ...base, n: 0, from: "", at: c.end, text: base.title });
    out.push(...good);
    await breathe();
  }
  return out;
}

export async function search(q) {
  const m = matcher(cleaner()(String(q || "").slice(0, 200)).replaceAll("[key hidden]", "\0"));
  if (!m.list.length) return { hits: [], more: false };
  const all = [...(await mine(m)), ...(await theirs(m))].sort((a, b) => b.at - a.at);
  return { hits: all.slice(0, MOST), more: all.length > MOST };
}
