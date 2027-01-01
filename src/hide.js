export const keyish = [/sk-ant-[\w-]{10,}/g, /sk-(?:proj-)?[\w-]{20,}/g, /AIza[\w-]{30,}/g, /\bAQ\.[\w-]{30,}/g, /\b(?:gsk_|xai-)[A-Za-z0-9]{20,}/g, /gh[pousr]_[A-Za-z0-9]{20,}/g, /github_pat_\w{20,}/g, /xox[abpr]-[\w-]{10,}/g, /\bATATT[\w=-]{20,}/g, /\bperm[:-][\w=.-]{20,}/g, /\b\d{8,10}:[\w-]{30,}\b/g, /\b(?:hf_|npm_|r8_|fw_|nvapi-|pplx-|csk-|tgp_v1_|lin_(?:api|oauth)_|plane_api_|[rs]k_(?:live|test)_)[\w-]{16,}/g, /\bgl(?:pat|dt|ptt|rt|cbt)-[\w.-]{16,}/g, /\bA(?:KIA|SIA)[A-Z0-9]{16}\b/g, /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*/g, /(?<=\bBearer\s+)[\w.~+/=-]{16,}/gi, /(?<=\b[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)=["']?)[\w./+=-]{16,}/g, /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g];
export const rest = "(?:\\\\ |[^\\s\"'`<>()\\]])";
export const stop = "(?<![.,;:!?])";
export const quoted = (head) => `(?<=(["'\`]))${head}[^"'\`\\n]+(?=\\1)`;
const homeish = "(?:\\/Users\\/|\\/home\\/|[A-Za-z]:\\\\Users\\\\|(?<![\\w~./-])~[\\\\/])";
export const homes = new RegExp(`${quoted(homeish)}|${homeish}${rest}+${stop}`, "g");

export function bare(text) {
  let s = String(text ?? "");
  for (const re of keyish) s = s.replace(re, "[key hidden]");
  return s.replace(homes, "[path hidden]");
}

export const plain = new Set(`a about above accept accepted account after again all allowed already also an and another any api app are argument arguments array as assistant at audio auto available bad base64 be because been before below beta between block blocks body boolean both but by cache call called calls can cannot changed characters check choice choices chunk client close closed code completion completions connection contain contains content contents context control conversation could count credit current data default did different directly disabled do document documents does down duplicate during each effort either empty enable enabled encoded end ended endpoint enough entry error event exceed exceeded exceeds expected failed false field fields file files final finish first follow following for format forbidden found free from function functions gateway get given goes greater group has have header headers high higher http id ids if image images immediately in include included index input instead instructions int integer internal invalid is it item items its json kept key large last least length less level like limit limits list load loaded long longer low made malformed many match max maximum may media medium message messages method mime min minimum minute missing mode model models more must name need needs new no non none not null number object occurred of off ok on once one only or order organization other out output outputs over overloaded param parameter parameters parse part parts pdf per permission plan please png position positive present previous processing project prompt properties property provide provided provider quota range rate reached read reason reasoning received reduce region rejected remove request requested requests require required requires resource response responses result results retry return returned role roles roughly run running same schema see select send sent server service set should signature signed since single size so some something specified start status stop stopped stream streaming string strings such supply support supported supports system temperature text than that the their then there these they thinking this thought through time timeout to together token tokens too tool tools top total true try turn type types unable unauthorized unexpected union unknown unprocessable unsupported until up upgrade usage use used user using valid validation value values version was we were what when where which while will window with without would wrong you your`.split(/\s+/));
const parts = (text) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

export function words(...things) {
  const all = [];
  const walk = (x) => {
    if (typeof x === "string") all.push(...parts(x.slice(0, 200000)).filter((w) => w.length < 41));
    else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) walk(k), walk(v);
  };
  things.forEach(walk);
  return { list: [...new Set(all)], text: ` ${all.join(" ")} ` };
}

function secret(w, list) {
  if (plain.has(w) || /^\d{1,3}$/.test(w)) return false;
  if (w.length < 3 || w.length > 24 || /[^\x00-\x7f]/.test(w)) return true;
  return list.some((s) => s.includes(w) || (s.length > 3 && w.includes(s)));
}

const RUN = 4;

export function unsaid(text, said) {
  const bits = String(text ?? "").slice(0, 600).replace(/\\u[0-9a-f]{4}/gi, "…").replace(/\\[a-z"\\/]/gi, " ").trim().split(/\s+/);
  const flat = bits.flatMap((b, i) => parts(b).map((w) => ({ w, i })));
  const bad = new Set(flat.filter((x) => secret(x.w, said.list)).map((x) => x.i));
  for (let n = 0; n + RUN <= flat.length; n++) {
    const run = flat.slice(n, n + RUN);
    if (said.text.includes(` ${run.map((x) => x.w).join(" ")} `)) for (const x of run) bad.add(x.i);
  }
  return bits.map((b, i) => (bad.has(i) ? "…" : b)).join(" ").replace(/…(?:\s*…)+/g, "…");
}
