const LOW = 10;

export function when(at, now = Date.now()) {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === new Date(now).toDateString()) return time;
  if (at - now < 6 * 864e5) return `${d.toLocaleDateString([], { weekday: "short" })} ${time}`;
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

export const rest = (r) => Math.max(0, Math.min(100, r.used >= 100 ? 0 : Math.max(1, Math.round(100 - r.used))));

const about = (r, model) => !r.model || !model || model === "default" || model.toLowerCase().includes(r.model.toLowerCase().split(" ")[0]);

export function rowsOf(x, model, now = Date.now()) {
  return (x?.rows || []).filter((r) => (!r.until || r.until > now) && about(r, model));
}

export const says = (r) => r.say || `${rest(r)}% left`;
export const back = (r, now) => (r.until ? `resets ${when(r.until, now)}` : "");
export const line = (r, now) => `${r.name}: ${[says(r), back(r, now)].filter(Boolean).join(", ")}`;

export function warning(x, { model, who, goal, times = 1 } = {}, now = Date.now()) {
  const usual = x?.usual?.[model]?.[goal ? 1 : 0] || {};
  const list = rowsOf(x, model, now).filter((r) => !r.quick && !(r.model && model === "default")).map((r) => ({ r, has: Math.max(0, 100 - r.used), takes: (usual[r.id] || 0) * times }));
  const of = (r) => `your ${who ? `${who} ` : ""}${r.name[0].toLowerCase()}${r.name.slice(1)}`;
  const full = list.filter((x) => x.has <= 0).sort((a, b) => b.r.until - a.r.until)[0];
  if (full) return `You've used up ${of(full.r)}${full.r.until ? ` until ${when(full.r.until, now)}` : ""}.`;
  const short = list.filter((x) => x.takes > x.has).sort((a, b) => a.has - a.takes - (b.has - b.takes))[0];
  if (short) {
    const { r, takes } = short;
    const jobs = times > 1 ? `${times} jobs like this use` : "Jobs like this use";
    const then = r.until && !r.stops ? ` and go on after ${when(r.until, now)}` : "";
    return `You have ${rest(r)}% of ${of(r)} left. ${jobs} about ${Math.round(takes) || 1}%, so ${times > 1 ? "they" : "this one"} may stop partway${then}.`;
  }
  const low = list.filter((x) => x.has <= LOW).sort((a, b) => a.has - b.has)[0];
  return low ? `You have ${rest(low.r)}% of ${of(low.r)} left${low.r.until ? ` until ${when(low.r.until, now)}` : ""}.` : "";
}
