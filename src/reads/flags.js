const set = (s) => new Set(s ? s.split(/\s+/) : []);

// letters take nothing after them, with take a value, long names may have one after = and needs always have one
export function spec({ letters = "", withs = "", long = "", needs = "", num = false }) {
  return { letters: new Set(letters), withs: new Set(withs), long: set(long), needs: set(needs), num };
}

export function parse(args, s) {
  const out = { free: [], rest: [], opts: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      out.rest = args.slice(i + 1);
      break;
    }
    if (a[0] !== "-" || a === "-") {
      out.free.push(a);
      continue;
    }
    if (s.num && /^-\d+$/.test(a)) continue;
    if (a.startsWith("--")) {
      const at = a.indexOf("=");
      const name = at < 0 ? a.slice(2) : a.slice(2, at);
      const value = at < 0 ? undefined : a.slice(at + 1);
      if (s.needs.has(name)) {
        const v = value ?? args[++i];
        if (v === undefined) return null;
        out.opts.push([name, v]);
      } else if (s.long.has(name)) out.opts.push([name, value]);
      else return null;
      continue;
    }
    for (let k = 1; k < a.length; k++) {
      if (s.withs.has(a[k])) {
        const v = a.slice(k + 1) || args[++i];
        if (v === undefined) return null;
        out.opts.push([a[k], v]);
        break;
      }
      if (!s.letters.has(a[k])) return null;
      out.opts.push([a[k]]);
    }
  }
  return out;
}
