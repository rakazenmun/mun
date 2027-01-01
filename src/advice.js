import * as store from "./store.js";
import * as picks from "./picks.js";
import * as good from "./good.js";
import { computer } from "./computer.js";
import { info as local, look } from "./local.js";
import { provider } from "./providers/index.js";
import { need } from "./providers/ollama.js";

const GB = 1e9;
const gb = (n) => `${(n / GB).toFixed(1)} GB`;
const SLACK = 2e9;

const rate = (s) => {
  const all = Object.values(s.score);
  return all.reduce((t, [n]) => t + n, 0) / Math.max(1, all.reduce((t, [, of]) => t + of, 0));
};

// why a model won't work here, the worst first
export function trouble(m, c, cap, got) {
  const most = Math.min(c.spare, cap);
  if (m.mem > c.spare) return `Needs about ${gb(m.mem)} of memory. This computer has about ${gb(c.spare)} for a model with your other programs open.`;
  if (m.mem > most) return `Needs about ${gb(m.mem)} of memory, more than your ${cap / 1e9} GB memory cap.`;
  const room = m.size + (local().installed || local().status === "outside" ? 0 : local().size) + SLACK;
  if (!got && c.disk && room > c.disk) return `Needs about ${gb(room)} of free disk for the download, and ${gb(c.disk)} is free.`;
  return "";
}

// up to three: the best one, a lighter one, and one that sees pictures if neither does
export function suggest(list, c, cap) {
  const fits = list.filter((m) => m.good?.length && !trouble(m, c, cap));
  const best = [...fits].sort((a, b) => b.good.length - a.good.length || Math.round((b.rate - a.rate) * 50) || good.pace(a) - good.pace(b));
  const out = best.slice(0, 1);
  if (!out.length) return [];
  const light = fits.filter((m) => m !== out[0] && good.times(out[0], m) > 1.33 && m.mem < out[0].mem).sort((a, b) => b.good.length - a.good.length || good.pace(a) - good.pace(b))[0];
  if (light) out.push(light);
  const sees = !out.some((m) => m.sees) && best.find((m) => m.sees);
  if (sees) out.push(sees);
  if (out.length < 2) out.push(...best.filter((m) => !out.includes(m) && m.good.length === best[0].good.length).slice(0, 1));
  return out.map((m) => m.tag);
}

export const capOf = (c) => (store.settings().cap || Math.round(c.spare / GB)) * GB;

export async function view(keyId = "local") {
  const key = store.getKey(keyId);
  const c = await computer();
  const cap = capOf(c);
  const p = provider(key);
  if (key.local) await look();
  const have = !key.local || local().url ? await p.stock().catch(() => []) : [];
  const at = (tag) => have.find((h) => good.plain(h.tag) === good.plain(tag));
  const full = async (m, off) => {
    const s = good.score(m.tag);
    const h = at(m.tag);
    // a saved list can have an old size, and a changed tag has none
    const size = h?.size || s?.size || m.size || 0;
    const mem = s?.mem || (size ? need(size, 8192, h && (await p.facts(h.tag).catch(() => null))?.kv) : 0);
    const facts = h && !s ? await p.facts(h.tag).catch(() => null) : null;
    return { name: m.name || m.tag, tag: m.tag, note: m.note || "", size, mem, got: !!h, tools: s ? true : facts?.tools, sees: s ? s.sees : facts?.sees, tried: !!s, ...(s && { think: s.think, thinks: s.thinks, good: s.good, bad: Object.keys(good.kinds).filter((k) => !s.good.includes(k)), score: s.score, secs: s.secs, rate: rate(s), at: good.on.at, mun: good.on.mun }), ...(off && { off: true, ...(!s && { good: [], bad: Object.keys(good.kinds) }) }) };
  };
  const shown = picks.list();
  const off = picks.off();
  const other = have.filter((h) => ![...shown, ...off].some((m) => good.plain(m.tag) === good.plain(h.tag)));
  const models = await Promise.all([...shown.map((m) => full(m)), ...off.map((m) => full(m, true)), ...other.map((h) => full(h))]);
  for (const m of models) if (key.local) m.trouble = trouble(m, c, cap, m.got);
  const top = key.local ? suggest(models.filter((m) => !m.off), c, cap) : [];
  const best = models.find((m) => m.tag === top[0]);
  if (best) for (const m of models) if (m.tried && m !== best) m.times = good.times(best, m);
  return { computer: c, cap, developer: good.free(), suggest: top, models };
}
