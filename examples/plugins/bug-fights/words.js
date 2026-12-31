export const clean = (s) => String(s ?? "").replace(/\p{C}/gu, " ").replace(/[*`#]+/g, "").replace(/\s+/g, " ").trim();
export const base = (s) => clean(s).replace(/[\\/]+$/, "").split(/[\\/]/).pop();
const host = (s) => (URL.canParse(s) ? new URL(s).host : clean(s));

const moves = {
  list_files: ["aim", 0.05, () => "looking around", () => "looked around"],
  read_file: ["aim", 0.07, (x) => `reading ${base(x)}`, (x) => `read ${base(x)}`],
  search_files: ["aim", 0.07, (x) => `searching for ${clean(x)}`, (x) => `searched for ${clean(x)}`],
  view_page: ["aim", 0.08, (x) => `looking at ${base(x)}`, (x) => `looked at ${base(x)}`],
  write_file: ["slash", 0.24, (x) => `writing ${base(x)}`, (x) => `wrote ${base(x)}`],
  edit_file: ["slash", 0.26, (x) => `editing ${base(x)}`, (x) => `edited ${base(x)}`],
  move_file: ["slash", 0.1, (x) => `moving ${base(x)}`, (x) => `moved ${base(x)}`],
  delete_file: ["slash", 0.14, (x) => `deleting ${base(x)}`, (x) => `deleted ${base(x)}`],
  run_command: ["bolt", 0.18, (x) => `running ${clean(x)}`, (x) => `ran ${clean(x)}`],
  computer: ["bolt", 0.1, () => "using the screen", () => "used the screen"],
  fetch_url: ["orb", 0.1, (x) => `opening ${host(x)}`, (x) => `opened ${host(x)}`],
  open_url: ["orb", 0.1, (x) => `opening ${host(x)}`, (x) => `opened ${host(x)}`],
  web_search: ["orb", 0.1, (x) => `looking up ${clean(x)}`, (x) => `looked up ${clean(x)}`],
  setup: ["orb", 0.06, () => "setting up", () => "set up"],
  check: ["aim", 0.06, () => "getting checked", () => "got checked"],
  test: ["bolt", 0.3, (x) => `running ${clean(x)}`, (x) => `ran ${clean(x)}`],
};
export function moveOf({ name, label = "" }) {
  const [kind, power, now, past] = moves[name] || ["orb", 0.1, () => `using ${tool(name)}`, () => `used ${tool(name)}`];
  return { kind, power, now: now(label), past: past(label) };
}
const tool = (name) => clean(name).replace(/^mcp_/, "").replace(/_/g, " ");
export const lost = (e) => e.status === "failed" || /^exit code (?!0$)/.test(e.note || "");

const asks = {
  command: (r) => `Can I run ${clean(r.target)}?`,
  web: (r) => `Can I go to ${host(r.target)}?`,
  open: () => "Can I open a link?",
  plan: () => "Can you check my plan?",
  helper: (r) => `Can I make a helper called ${clean(r.detail)}?`,
  mcp: (r) => `Can I use ${clean(r.target)}?`,
  plugin: (r) => `Can I use ${clean(r.target)}?`,
  path: (r) => `Can I use ${base(r.target)}?`,
};
export const ask = (r) => (asks[r.kind] ? asks[r.kind](r) : "I need your OK");
export const question = (s) => clean(s).split(/(?<=[.!?])\s+/).findLast((x) => x.includes("?")) || clean(s);
export function thought(s) {
  const text = clean(s).split(/(?<=[.!?])\s+/).filter(Boolean).slice(-2).join(" ");
  return text.length > 120 ? text.slice(-120).replace(/^\S*\s/, "") : text;
}
export const title = (s) => clean(s).split(/(?<=[.!?])\s+/)[0].replace(/[.!]$/, "");
