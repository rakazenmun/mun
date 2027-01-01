// works out the formulas in a sheet, so a file shows its numbers before Excel has opened it

class Err {
  constructor(code) {
    this.code = code;
  }
}
const fail = (code) => {
  throw new Err(code);
};
const MOST = 200000;
const DAY = 86400000;
export const serial = (ms) => ms / DAY + 25569;
export const dateOf = (n) => new Date(Math.round((n - 25569) * DAY));

export const letters = (n) => (n < 26 ? "" : letters(Math.floor(n / 26) - 1)) + String.fromCharCode(65 + (n % 26));
export const column = (s) => [...s.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
export const nameOf = (r, c) => letters(c) + (r + 1);

// reading
const token = /\s*(?:("(?:[^"]|"")*")|(\d+(?:\.\d*)?(?:e[+-]?\d+)?|\.\d+)|((?:'(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*)!)?(\$?[a-z]{1,3}\$?\d{1,7}(?::\$?[a-z]{1,3}\$?\d{1,7})?|\$?[a-z]{1,3}:\$?[a-z]{1,3})(?![\p{L}\p{N}_(.])|([\p{L}_][\p{L}\p{N}_.]*)|(<>|<=|>=|[-+*/^&=<>(),%{};]))/iuy;

function cut(text) {
  const out = [];
  token.lastIndex = 0;
  for (let at = 0; at < text.length; at = token.lastIndex) {
    if (!text.slice(at).trim()) break;
    token.lastIndex = at;
    const m = token.exec(text);
    // Excel reads Sales[Total], [1]Sheet1!A1, A1# and @A1, and mun only passes them on
    if (!m) fail(/^\s*[[\]@:#]/.test(text.slice(at)) ? "#MUN?" : "#ERROR!");
    if (m[1] !== undefined) out.push({ t: "s", v: m[1].slice(1, -1).replace(/""/g, '"') });
    else if (m[2] !== undefined) out.push({ t: "n", v: Number(m[2]) });
    else if (m[4] !== undefined) out.push({ t: "ref", sheet: m[3]?.slice(0, -1).replace(/^'|'$/g, "").replace(/''/g, "'"), v: m[4].replaceAll("$", "").toUpperCase() });
    else if (m[5] !== undefined) out.push({ t: "name", v: m[5].toUpperCase().replace(/^_XLFN\./, "") });
    else out.push({ t: "op", v: m[6] });
  }
  return out;
}

const power = { "=": 1, "<>": 1, "<": 1, ">": 1, "<=": 1, ">=": 1, "&": 2, "+": 3, "-": 3, "*": 4, "/": 4, "^": 6 };

function tree(list) {
  let i = 0;
  let deep = 0;
  const is = (v) => list[i]?.t === "op" && list[i].v === v;
  const need = (v) => (is(v) ? i++ : fail("#ERROR!"));
  const one = () => {
    if (++deep > 200) fail("#ERROR!");
    const k = list[i++];
    let out;
    if (!k) fail("#ERROR!");
    if (k.t === "op" && (k.v === "-" || k.v === "+")) out = { t: "sign", v: k.v, a: one() };
    else if (k.t === "op" && k.v === "(") {
      out = expr(0);
      need(")");
    } else if (k.t === "op" && k.v === "{") {
      const rows = [[]];
      while (!is("}")) {
        rows.at(-1).push(expr(0));
        if (is(";")) rows.push([]);
        if (is(",") || is(";")) i++;
        else if (!is("}")) fail("#ERROR!");
      }
      i++;
      out = { t: "list", rows };
    } else if (k.t === "op") fail("#ERROR!");
    else if (k.t === "name" && is("(")) {
      i++;
      const args = [];
      while (!is(")")) {
        args.push(is(",") ? { t: "none" } : expr(0));
        if (is(",")) i++;
        else if (!is(")")) fail("#ERROR!");
      }
      i++;
      out = { t: "call", v: k.v, args };
    } else out = k;
    while (is("%")) {
      i++;
      out = { t: "part", a: out };
    }
    deep--;
    return out;
  };
  const expr = (least) => {
    let a = one();
    while (list[i]?.t === "op" && power[list[i].v] > least) {
      const op = list[i++].v;
      a = { t: "do", v: op, a, b: expr(power[op]) };
    }
    return a;
  };
  const out = expr(0);
  if (i < list.length) fail("#ERROR!");
  return out;
}

// values
const isNum = (v) => typeof v === "number";
const first = (v) => (Array.isArray(v) ? v[0]?.[0] ?? null : v);
const flat = (args) => args.flatMap((a) => (Array.isArray(a) ? a.flat() : [a]));

// words that Excel takes for a number
const iso = /^(\d{4})-(\d\d?)-(\d\d?)$/;
function numberIn(s) {
  const d = iso.exec(s.trim());
  if (d) return serial(Date.UTC(d[1], d[2] - 1, d[3]));
  const part = /%\s*$/.test(s);
  const n = s.trim() ? Number(s.replace(/[$,\s]|%\s*$/g, "")) : NaN;
  return part ? n / 100 : n;
}

function num(v) {
  v = first(v);
  if (v instanceof Err) throw v;
  if (isNum(v)) return v;
  if (v === null || v === "") return v === "" ? fail("#VALUE!") : 0;
  if (typeof v === "boolean") return v ? 1 : 0;
  const n = numberIn(String(v));
  return Number.isNaN(n) ? fail("#VALUE!") : n;
}
const str = (v) => {
  v = first(v);
  if (v instanceof Err) throw v;
  return v === null ? "" : v === true ? "TRUE" : v === false ? "FALSE" : isNum(v) ? String(Number(v.toPrecision(15))) : v;
};
const yes = (v) => (typeof first(v) === "string" ? /^true$/i.test(first(v)) || (/^false$/i.test(first(v)) ? false : fail("#VALUE!")) : !!num(v));

// text next to numbers in a range is left out, the way Excel does it
const nums = (args) => args.flatMap((a) => (Array.isArray(a) ? a.flat().filter((v) => (v instanceof Err ? fail(v.code) : isNum(v))) : a === null ? [0] : [num(a)]));

const rank = (v) => (isNum(v) ? 0 : typeof v === "string" ? 1 : 2);
function compare(a, b) {
  [a, b] = [first(a), first(b)];
  for (const v of [a, b]) if (v instanceof Err) throw v;
  if (a === null) a = typeof b === "string" ? "" : typeof b === "boolean" ? false : 0;
  if (b === null) b = typeof a === "string" ? "" : typeof a === "boolean" ? false : 0;
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (typeof a === "string") [a, b] = [a.toLowerCase(), b.toLowerCase()];
  // Excel looks at 15 digits, so 0.1+0.2 is 0.3
  if (isNum(a) && a !== b && a.toPrecision(15) === b.toPrecision(15)) return 0;
  return a < b ? -1 : a > b ? 1 : 0;
}
const ops = { "=": (n) => n === 0, "<>": (n) => n !== 0, "<": (n) => n < 0, ">": (n) => n > 0, "<=": (n) => n <= 0, ">=": (n) => n >= 0 };

function wild(text, glob) {
  const parts = [];
  for (let i = 0; i < glob.length; i++) parts.push(glob[i] === "~" && "*?~".includes(glob[i + 1] || " ") ? glob[++i] : { "*": 0, "?": 1 }[glob[i]] ?? glob[i]);
  let [t, p, star, mark] = [0, 0, -1, 0];
  while (t < text.length) {
    if (p < parts.length && (parts[p] === 1 || parts[p] === text[t])) t++, p++;
    else if (parts[p] === 0) [star, mark] = [p++, t];
    else if (star >= 0) [p, t] = [star + 1, ++mark];
    else return false;
  }
  while (parts[p] === 0) p++;
  return p === parts.length;
}

function test(want) {
  want = first(want);
  const m = typeof want === "string" && /^(<>|<=|>=|=|<|>)?([\s\S]*)$/.exec(want);
  const op = (m && m[1]) || "=";
  let to = m ? m[2] : want;
  if (m && !Number.isNaN(numberIn(to))) to = numberIn(to);
  if (typeof to === "string" && ["=", "<>"].includes(op)) {
    const low = to.toLowerCase();
    return (v) => (op === "=") === (low === "" ? v === null || v === "" : typeof v === "string" && wild(v.toLowerCase(), low));
  }
  return (v) => !(v instanceof Err) && (v === null ? op === "<>" : rank(v) === rank(to) ? ops[op](compare(v, to)) : op === "<>");
}

const pick = (pairs) => {
  const lists = pairs.reduce((l, a, i) => (i % 2 ? l : [...l, [flat([a]), test(pairs[i + 1])]]), []);
  return (i) => lists.every(([l, ok]) => ok(l[i] ?? null));
};
const mean = (l) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : fail("#DIV/0!"));
const total = (l) => l.reduce((a, b) => a + b, 0);
const spread = (l, less) => (l.length > less ? total(l.map((x) => (x - mean(l)) ** 2)) / (l.length - less) : fail("#DIV/0!"));
const round = (n, d, how) => {
  const k = 10 ** Math.trunc(d);
  const x = Number((Math.abs(n) * k).toPrecision(15));
  return (Math.sign(n) * how(x)) / k;
};
const half = (x) => Math.floor(x + 0.5);
const sorted = (args) => nums(args).sort((a, b) => a - b);
const day = (v) => dateOf(Math.floor(num(v)));
const months = (v, n, end) => {
  const d = day(v);
  const at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + (end ? 1 : 0), end ? 0 : 1);
  if (end) return serial(at);
  const most = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0)).getUTCDate();
  return serial(at) + Math.min(d.getUTCDate(), most) - 1;
};
const now = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000);

function find(what, list, near) {
  if (!near) {
    const ok = typeof first(what) === "string" ? test(`=${first(what)}`) : (v) => v !== null && !(v instanceof Err) && compare(v, what) === 0;
    return list.findIndex(ok);
  }
  let at = -1;
  list.forEach((v, i) => {
    if (v !== null && rank(v) === rank(first(what)) && (near > 0 ? compare(v, what) <= 0 : compare(v, what) >= 0)) at = i;
  });
  return at;
}
const lookup = (what, grid, n, near, turn) => {
  const list = turn ? grid[0] : grid.map((r) => r[0]);
  const at = find(what, list, near === undefined || near === null || yes(near) ? 1 : 0);
  if (at < 0) fail("#N/A");
  const v = turn ? grid[num(n) - 1]?.[at] : grid[at][num(n) - 1];
  return v === undefined ? fail("#REF!") : v;
};

const calls = {
  SUM: (...a) => total(nums(a)),
  PRODUCT: (...a) => nums(a).reduce((x, y) => x * y, 1),
  AVERAGE: (...a) => mean(nums(a)),
  MEDIAN: (...a) => {
    const l = sorted(a);
    return l.length ? (l[(l.length - 1) >> 1] + l[l.length >> 1]) / 2 : fail("#NUM!");
  },
  MIN: (...a) => {
    const l = nums(a);
    return l.length ? l.reduce((x, y) => Math.min(x, y)) : 0;
  },
  MAX: (...a) => {
    const l = nums(a);
    return l.length ? l.reduce((x, y) => Math.max(x, y)) : 0;
  },
  LARGE: (a, n) => sorted([a]).at(-num(n)) ?? fail("#NUM!"),
  SMALL: (a, n) => sorted([a])[num(n) - 1] ?? fail("#NUM!"),
  RANK: (n, list, up) => (nums([list]).includes(num(n)) ? 1 + nums([list]).filter((v) => (up && num(up) ? v < num(n) : v > num(n))).length : fail("#N/A")),
  COUNT: (...a) => flat(a).filter(isNum).length,
  COUNTA: (...a) => flat(a).filter((v) => v !== null).length,
  COUNTBLANK: (a) => flat([a]).filter((v) => v === null || v === "").length,
  COUNTIF: (a, w) => flat([a]).filter(test(w)).length,
  COUNTIFS: (...p) => flat([p[0]]).filter((_, i, l) => i < l.length && pick(p)(i)).length,
  SUMIF: (a, w, s = a) => total(flat([s]).filter((v, i) => isNum(v) && pick([a, w])(i))),
  SUMIFS: (s, ...p) => total(flat([s]).filter((v, i) => isNum(v) && pick(p)(i))),
  AVERAGEIF: (a, w, s = a) => mean(flat([s]).filter((v, i) => isNum(v) && pick([a, w])(i))),
  AVERAGEIFS: (s, ...p) => mean(flat([s]).filter((v, i) => isNum(v) && pick(p)(i))),
  MAXIFS: (s, ...p) => {
    const l = flat([s]).filter((v, i) => isNum(v) && pick(p)(i));
    return l.length ? Math.max(...l) : 0;
  },
  MINIFS: (s, ...p) => {
    const l = flat([s]).filter((v, i) => isNum(v) && pick(p)(i));
    return l.length ? Math.min(...l) : 0;
  },
  SUMPRODUCT: (...a) => total(flat([a[0]]).map((_, i) => a.reduce((x, l) => x * (isNum(flat([l])[i]) ? flat([l])[i] : 0), 1))),
  STDEV: (...a) => Math.sqrt(spread(nums(a), 1)),
  "STDEV.S": (...a) => Math.sqrt(spread(nums(a), 1)),
  "STDEV.P": (...a) => Math.sqrt(spread(nums(a), 0)),
  VAR: (...a) => spread(nums(a), 1),
  ABS: (a) => Math.abs(num(a)),
  INT: (a) => Math.floor(num(a)),
  TRUNC: (a, d = 0) => round(num(a), num(d), Math.floor),
  ROUND: (a, d = 0) => round(num(a), num(d), half),
  ROUNDUP: (a, d = 0) => round(num(a), num(d), Math.ceil),
  ROUNDDOWN: (a, d = 0) => round(num(a), num(d), Math.floor),
  CEILING: (a, s = 1) => (num(s) ? Number((Math.ceil(Number((num(a) / num(s)).toPrecision(15))) * num(s)).toPrecision(15)) : 0),
  FLOOR: (a, s = 1) => (num(s) ? Number((Math.floor(Number((num(a) / num(s)).toPrecision(15))) * num(s)).toPrecision(15)) : fail("#DIV/0!")),
  MOD: (a, b) => (num(b) ? num(a) - num(b) * Math.floor(num(a) / num(b)) : fail("#DIV/0!")),
  SQRT: (a) => (num(a) < 0 ? fail("#NUM!") : Math.sqrt(num(a))),
  POWER: (a, b) => num(a) ** num(b),
  EXP: (a) => Math.exp(num(a)),
  LN: (a) => (num(a) > 0 ? Math.log(num(a)) : fail("#NUM!")),
  LOG: (a, b = 10) => (num(a) > 0 ? Math.log(num(a)) / Math.log(num(b)) : fail("#NUM!")),
  LOG10: (a) => (num(a) > 0 ? Math.log10(num(a)) : fail("#NUM!")),
  PI: () => Math.PI,
  SIN: (a) => Math.sin(num(a)),
  COS: (a) => Math.cos(num(a)),
  TAN: (a) => Math.tan(num(a)),
  AND: (...a) => flat(a).filter((v) => v !== null && typeof v !== "string").every(yes),
  OR: (...a) => flat(a).filter((v) => v !== null && typeof v !== "string").some(yes),
  NOT: (a) => !yes(a),
  TRUE: () => true,
  FALSE: () => false,
  ISBLANK: (a) => first(a) === null,
  ISNUMBER: (a) => isNum(first(a)),
  ISTEXT: (a) => typeof first(a) === "string",
  LEN: (a) => str(a).length,
  LEFT: (a, n = 1) => str(a).slice(0, num(n)),
  RIGHT: (a, n = 1) => (num(n) ? str(a).slice(-num(n)) : ""),
  MID: (a, from, n) => str(a).substr(num(from) - 1, num(n)),
  UPPER: (a) => str(a).toUpperCase(),
  LOWER: (a) => str(a).toLowerCase(),
  PROPER: (a) => str(a).toLowerCase().replace(/(?<!\p{L})\p{L}/gu, (c) => c.toUpperCase()),
  TRIM: (a) => str(a).trim().replace(/ +/g, " "),
  VALUE: (a) => num(a),
  CONCAT: (...a) => flat(a).map(str).join(""),
  CONCATENATE: (...a) => a.map(str).join(""),
  TEXTJOIN: (by, skip, ...a) => flat(a).map(str).filter((s) => s || !yes(skip)).join(str(by)),
  SUBSTITUTE: (a, old, next, nth) => {
    let n = 0;
    return str(old) ? str(a).replaceAll(str(old), (m) => (nth === undefined || ++n === num(nth) ? str(next) : m)) : str(a);
  },
  FIND: (a, b, from = 1) => str(b).indexOf(str(a), num(from) - 1) + 1 || fail("#VALUE!"),
  SEARCH: (a, b, from = 1) => {
    const [want, s] = [str(a).toLowerCase(), str(b).toLowerCase()];
    if (!/[*?~]/.test(want)) return s.indexOf(want, num(from) - 1) + 1 || fail("#VALUE!");
    for (let i = Math.max(0, num(from) - 1); i <= s.length; i++) if (wild(s.slice(i), `${want}*`)) return i + 1;
    return fail("#VALUE!");
  },
  EXACT: (a, b) => str(a) === str(b),
  REPT: (a, n) => (str(a).length * num(n) > 32767 ? fail("#VALUE!") : str(a).repeat(Math.max(0, num(n)))),
  TODAY: () => Math.floor(serial(now())),
  NOW: () => serial(now()),
  DATE: (y, m, d) => serial(Date.UTC(num(y), num(m) - 1, num(d))),
  YEAR: (a) => day(a).getUTCFullYear(),
  MONTH: (a) => day(a).getUTCMonth() + 1,
  DAY: (a) => day(a).getUTCDate(),
  WEEKDAY: (a, how = 1) => {
    const [d, k] = [day(a).getUTCDay(), num(how)];
    if (k === 3) return (d + 6) % 7;
    const from = k === 2 ? 1 : k > 10 && k < 18 ? k - 10 : k === 1 ? 0 : fail("#NUM!");
    return ((d - from + 7) % 7) + 1;
  },
  DAYS: (a, b) => Math.floor(num(a)) - Math.floor(num(b)),
  EDATE: (a, n) => months(a, num(n)),
  EOMONTH: (a, n) => months(a, num(n), true),
  VLOOKUP: (w, grid, n, near) => lookup(w, grid, n, near),
  HLOOKUP: (w, grid, n, near) => lookup(w, grid, n, near, true),
  XLOOKUP: (w, l, out, none) => {
    const at = find(w, flat([l]), 0);
    return at < 0 ? (none === undefined ? fail("#N/A") : first(none)) : flat([out])[at] ?? null;
  },
  MATCH: (w, l, how = 1) => find(w, flat([l]), num(how)) + 1 || fail("#N/A"),
  INDEX: (grid, r, c) => {
    if (!Array.isArray(grid)) return grid;
    let [y, x] = [num(r), c === undefined ? 0 : num(c)];
    if (c === undefined && grid.length === 1) [y, x] = [1, y];
    if (y && !x && grid[0].length === 1) x = 1;
    if (!y) return grid.map((row) => [row[x - 1] ?? fail("#REF!")]);
    if (!x) return [grid[y - 1] || fail("#REF!")];
    return grid[y - 1]?.[x - 1] === undefined ? fail("#REF!") : grid[y - 1][x - 1];
  },
  ROWS: (a) => (Array.isArray(a) ? a.length : 1),
  COLUMNS: (a) => (Array.isArray(a) ? a[0].length : 1),
  PMT: (rate, n, v, f = 0, start = 0) => {
    const [r, k, p, e, s] = [rate, n, v, f, start].map(num);
    return r ? -(r * (p * (1 + r) ** k + e)) / ((1 + r * s) * ((1 + r) ** k - 1)) : -(p + e) / k;
  },
  FV: (rate, n, pay, v = 0) => {
    const [r, k, p, a] = [rate, n, pay, v].map(num);
    return r ? -(a * (1 + r) ** k + (p * ((1 + r) ** k - 1)) / r) : -(a + p * k);
  },
};
const newer = "ACOT ACOTH AGGREGATE ARABIC ARRAYTOTEXT BASE BETA.DIST BETA.INV BINOM.DIST BINOM.DIST.RANGE BINOM.INV BITAND BITLSHIFT BITOR BITRSHIFT BITXOR BYCOL BYROW CEILING.MATH CEILING.PRECISE CHISQ.DIST CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT CHISQ.TEST CHOOSECOLS CHOOSEROWS COMBINA CONCAT CONFIDENCE.NORM CONFIDENCE.T COT COTH COVARIANCE.P COVARIANCE.S CSC CSCH DAYS DECIMAL DROP ERF.PRECISE ERFC.PRECISE EXPAND EXPON.DIST F.DIST F.DIST.RT F.INV F.INV.RT F.TEST FILTER FLOOR.MATH FLOOR.PRECISE FORECAST.ETS FORECAST.LINEAR FORMULATEXT GAMMA GAMMA.DIST GAMMA.INV GAMMALN.PRECISE GAUSS HSTACK HYPGEOM.DIST IFNA IFS ISFORMULA ISOWEEKNUM LAMBDA LET LOGNORM.DIST LOGNORM.INV MAKEARRAY MAP MAXIFS MINIFS MODE.MULT MODE.SNGL MUNIT NEGBINOM.DIST NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV NUMBERVALUE PDURATION PERCENTILE.EXC PERCENTILE.INC PERCENTRANK.EXC PERCENTRANK.INC PERMUTATIONA PHI POISSON.DIST QUARTILE.EXC QUARTILE.INC RANDARRAY RANK.AVG RANK.EQ REDUCE RRI SCAN SEC SECH SEQUENCE SHEET SHEETS SKEW.P SORT SORTBY STDEV.P STDEV.S SWITCH T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST TAKE TEXTAFTER TEXTBEFORE TEXTJOIN TEXTSPLIT TOCOL TOROW UNICHAR UNICODE UNIQUE VALUETOTEXT VAR.P VAR.S VSTACK WEIBULL.DIST WRAPCOLS WRAPROWS XLOOKUP XMATCH XOR Z.TEST".split(" ");
const outside = (f, fn) => f.split(/("(?:[^"]|"")*"|'(?:[^']|'')*')/).map((s, i) => (i % 2 ? s : fn(s))).join("");
// Excel shows #NAME? for these unless the file has them with this in front
export const toFile = (f) => outside(f, (s) => s.replace(new RegExp(`(?<![\\w.])(${newer.join("|").replaceAll(".", "\\.")})(?=\\()`, "gi"), (n) => `_xlfn.${/^(filter|sort)$/i.test(n) ? "_xlws." : ""}${n.toUpperCase()}`));
export const fromFile = (f) => outside(f, (s) => s.replace(/_xlfn\.(?:_xlws\.)?/gi, ""));

export const refs = (f) => {
  try {
    return cut(f).filter((k) => k.t === "ref");
  } catch {
    return [];
  }
};

const spot = (s) => {
  const [, c, r] = /^([A-Z]+)(\d+)$/.exec(s);
  return [Number(r) - 1, column(c)];
};

const tried = (fn) => {
  try {
    return fn();
  } catch (err) {
    if (err instanceof Err) return err;
    throw err;
  }
};

// these leave out an empty cell or a word, also when the cell is named on its own
const loose = new Set(["SUM", "PRODUCT", "AVERAGE", "MEDIAN", "MIN", "MAX", "STDEV", "STDEV.S", "STDEV.P", "VAR"]);

// these take one value, so over a range they give a whole range back
const single = new Set("ABS INT TRUNC ROUND ROUNDUP ROUNDDOWN CEILING FLOOR MOD SQRT POWER EXP LN LOG LOG10 SIN COS TAN NOT ISBLANK ISNUMBER ISTEXT ISERROR LEN LEFT RIGHT MID UPPER LOWER PROPER TRIM VALUE SUBSTITUTE FIND SEARCH EXACT REPT DATE YEAR MONTH DAY WEEKDAY DAYS EDATE EOMONTH".split(" "));
// and these take one in some places
const alone = (name, i) => ({ COUNTIF: i === 1, SUMIF: i === 1, AVERAGEIF: i === 1, LARGE: i === 1, SMALL: i === 1, RANK: !i, MATCH: !i, XLOOKUP: !i, VLOOKUP: i === 0 || i === 2, HLOOKUP: i === 0 || i === 2, COUNTIFS: i % 2 === 1, SUMIFS: i > 0 && i % 2 === 0, AVERAGEIFS: i > 0 && i % 2 === 0, MAXIFS: i > 0 && i % 2 === 0, MINIFS: i > 0 && i % 2 === 0 })[name] || false;
const many = (v) => Array.isArray(v) && (v.length > 1 || v[0].length > 1);

function over(args, fn) {
  const all = args.filter(many);
  if (!all.length) return fn(...args.map((v) => (Array.isArray(v) ? first(v) : v)));
  const [rows, cols] = [Math.max(...all.map((v) => v.length)), Math.max(...all.map((v) => v[0].length))];
  const at = (v, y, x) => (Array.isArray(v) ? v[v.length === 1 ? 0 : y]?.[v[0].length === 1 ? 0 : x] ?? null : v);
  return Array.from({ length: rows }, (_, y) => Array.from({ length: cols }, (_, x) => tried(() => fn(...args.map((v) => at(v, y, x))))));
}

// Excel only takes a sum over a changed range, like SUM((A1:A9>2)*B1:B9), when the file marks it
const iffy = /^(IF|IFERROR|IFNA)$/;
function wide(n) {
  if (n.t === "ref") return n.v.includes(":");
  if (n.t === "call") return n.args.some((a, i) => (single.has(n.v) || iffy.test(n.v) || alone(n.v, i)) && wide(a));
  return [n.a, n.b].some((x) => x && wide(x));
}
function marked(n, inside, free) {
  if (!n || ["ref", "list"].includes(n.t)) return false;
  const call = n.t === "call";
  if (inside && wide(n) && (!free || (call && iffy.test(n.v)))) return true;
  const takes = call && !single.has(n.v) && !iffy.test(n.v);
  return [n.a, n.b, ...(n.args || [])].some((x, i) => marked(x, inside || takes, takes ? n.v === "SUMPRODUCT" || (free && alone(n.v, i - 2)) : free));
}
export const asArray = (f) => tried(() => marked(tree(cut(f)))) === true;

// sheets is [{name, rows: [[{v, f}]]}] and each formula cell gets its v, or an err
export function work(sheets) {
  const by = new Map(sheets.map((s) => [s.name.toLowerCase(), s]));
  const odd = new Set();
  const state = new Map();
  let steps = 0;

  const value = (sheet, r, c) => {
    const cell = sheet.rows[r]?.[c];
    if (!cell) return null;
    if (cell.f === undefined) return cell.v ?? null;
    if (!state.has(cell)) solve(sheet, cell);
    const v = state.get(cell);
    return v === "now" ? new Err("#LOOP!") : v;
  };

  const range = (sheet, v) => {
    const [a, b] = v.split(":");
    const whole = !/\d/.test(a);
    const [r1, c1] = whole ? [0, column(a)] : spot(a);
    const [r2, c2] = whole ? [sheet.rows.length - 1, column(b)] : spot(b || a);
    const out = [];
    const end = Math.min(Math.max(r1, r2), Math.max(sheet.rows.length, Math.min(r1, r2) + 1) - 1);
    for (let r = Math.min(r1, r2); r <= end; r++) {
      const row = [];
      for (let c = Math.min(c1, c2); c <= Math.min(Math.max(c1, c2), Math.min(c1, c2) + 500); c++) row.push(value(sheet, r, c));
      if ((steps += row.length) > MOST * 20) fail("#BUSY!");
      out.push(row);
    }
    return out.length ? out : [[null]];
  };

  const run = (n, sheet) => {
    if (n.t === "n" || n.t === "s") return n.v;
    if (n.t === "none") return null;
    if (n.t === "ref") {
      const at = n.sheet ? by.get(n.sheet.toLowerCase()) : sheet;
      if (!at) fail("#REF!");
      return n.v.includes(":") ? range(at, n.v) : value(at, ...spot(n.v));
    }
    if (n.t === "list") return n.rows.map((r) => r.map((x) => first(run(x, sheet))));
    if (n.t === "sign") {
      const a = run(n.a, sheet);
      return n.v === "+" ? a : over([a], (v) => -num(v));
    }
    if (n.t === "part") return over([run(n.a, sheet)], (v) => num(v) / 100);
    if (n.t === "do") {
      const each = (a, b) => {
        if (n.v === "&") return str(a) + str(b);
        if (ops[n.v]) return ops[n.v](compare(a, b));
        const [x, y] = [num(a), num(b)];
        if (n.v === "+") return x + y;
        if (n.v === "-") return x - y;
        if (n.v === "*") return x * y;
        if (n.v === "^") return x ** y;
        return y ? x / y : fail("#DIV/0!");
      };
      return over([run(n.a, sheet), run(n.b, sheet)], each);
    }
    if (n.t === "name") return /^(TRUE|FALSE)$/.test(n.v) ? n.v === "TRUE" : fail("#NAME?");
    const { v: name, args } = n;
    const at = (i) => (args[i] ? run(args[i], sheet) : undefined);
    const safe = (i, only) => {
      try {
        const v = at(i);
        return !many(v) && first(v) instanceof Err ? { err: first(v) } : { v };
      } catch (err) {
        if (!(err instanceof Err) || (only && err.code !== only)) throw err;
        return { err };
      }
    };
    if (name === "IF") {
      const is = at(0);
      if (many(is)) return over([is, tried(() => at(1)), args.length > 2 ? tried(() => at(2)) : false], (v, a, b) => (yes(v) ? a : b));
      return yes(is) ? at(1) : args.length > 2 ? at(2) : false;
    }
    if (name === "IFS") {
      for (let i = 0; i < args.length; i += 2) if (yes(at(i))) return at(i + 1);
      fail("#N/A");
    }
    if (name === "SWITCH") {
      const v = at(0);
      let i = 1;
      for (; i + 1 < args.length; i += 2) if (compare(v, at(i)) === 0) return at(i + 1);
      return i < args.length ? at(i) : fail("#N/A");
    }
    if (name === "IFERROR" || name === "IFNA") {
      const got = safe(0, name === "IFNA" && "#N/A");
      if (many(got.v)) return over([got.v, tried(() => at(1))], (v, other) => (v instanceof Err && (name === "IFERROR" || v.code === "#N/A") ? other : v));
      return got.err ? at(1) : got.v;
    }
    if (name === "ISERROR") {
      const got = safe(0);
      return many(got.v) ? over([got.v], (v) => v instanceof Err) : !!got.err;
    }
    const fn = Object.hasOwn(calls, name) && calls[name];
    if (!fn) {
      odd.add(name);
      fail("#MUN?");
    }
    if (single.has(name)) return over(args.map((_, i) => at(i)), fn);
    const each = (...all) => {
      const some = all.map((_, i) => i).filter((i) => alone(name, i));
      if (!some.some((i) => many(all[i]))) return fn(...all);
      const size = (v) => (Array.isArray(v) ? v.length * v[0].length : 1);
      if ((steps += Math.max(...some.map((i) => size(all[i]))) * Math.max(...all.map(size))) > MOST * 20) fail("#BUSY!");
      return over(some.map((i) => all[i]), (...v) => fn(...all.map((x, i) => (some.includes(i) ? v[some.indexOf(i)] : x))));
    };
    // the range to add up only needs its first cell
    if (/^(SUMIF|AVERAGEIF)$/.test(name) && args[2]?.t === "ref") {
      const [from, to] = [at(0), args[2]];
      const [y, x] = spot(to.v.split(":")[0].replace(/^([A-Z]+)$/, (c) => `${c}1`));
      if (many(from)) return each(from, at(1), run({ ...to, v: `${nameOf(y, x)}:${nameOf(y + from.length - 1, x + from[0].length - 1)}` }, sheet));
    }
    return each(...args.map((a, i) => (loose.has(name) && a.t === "ref" && !a.v.includes(":") ? [[at(i)]] : at(i))));
  };

  // a long chain of cells that each need the one above ran out of stack
  let deep = 0;
  function solve(sheet, cell) {
    state.set(cell, "now");
    let v;
    try {
      if (++deep > 1500) fail("#BUSY!");
      v = first(run(tree(cut(cell.f)), sheet));
      if (v === undefined || v === null) v = 0;
      if (isNum(v) && !Number.isFinite(v)) v = new Err("#NUM!");
      if (isNum(v)) v = Number(v.toPrecision(15));
    } catch (err) {
      if (!(err instanceof Err) && !(err instanceof RangeError)) throw err;
      v = err instanceof Err ? err : new Err("#BUSY!");
    }
    deep--;
    state.set(cell, v);
  }

  const wrong = [];
  for (const s of sheets) s.rows.forEach((row, r) => row.forEach((cell, c) => {
    if (cell?.f === undefined) return;
    const v = value(s, r, c);
    delete cell.err;
    if (v instanceof Err) {
      delete cell.v;
      if (v.code === "#MUN?" || v.code === "#BUSY!") cell.none = true;
      else {
        cell.err = v.code;
        wrong.push({ sheet: s.name, at: nameOf(r, c), f: cell.f, code: v.code });
      }
    } else cell.v = v;
  }));
  return { wrong, odd: [...odd] };
}
