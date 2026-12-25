const words = new Set("False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield".split(" "));
const values = new Set(["False", "None", "True"]);
const heads = new Set(["if", "elif", "else", "for", "while", "def", "class", "with", "try", "except", "finally"]);
const after = { elif: ["if", "elif"], else: ["if", "elif", "for", "while", "except"], except: ["try", "except"], finally: ["try", "except", "tryelse"] };
const closers = new Map([[")", "("], ["]", "["], ["}", "{"]]);
const builtins = new Set("ArithmeticError AssertionError AttributeError BaseException BaseExceptionGroup BlockingIOError BrokenPipeError BufferError BytesWarning ChildProcessError ConnectionAbortedError ConnectionError ConnectionRefusedError ConnectionResetError DeprecationWarning EOFError Ellipsis EncodingWarning EnvironmentError Exception ExceptionGroup FileExistsError FileNotFoundError FloatingPointError FutureWarning GeneratorExit IOError ImportError ImportWarning IndentationError IndexError InterruptedError IsADirectoryError KeyError KeyboardInterrupt LookupError MemoryError ModuleNotFoundError NameError NotADirectoryError NotImplemented NotImplementedError OSError OverflowError PendingDeprecationWarning PermissionError ProcessLookupError PythonFinalizationError RecursionError ReferenceError ResourceWarning RuntimeError RuntimeWarning StopAsyncIteration StopIteration SyntaxError SyntaxWarning SystemError SystemExit TabError TimeoutError TypeError UnboundLocalError UnicodeDecodeError UnicodeEncodeError UnicodeError UnicodeTranslateError UnicodeWarning UserWarning ValueError Warning WindowsError ZeroDivisionError abs aiter all anext any ascii bin bool breakpoint bytearray bytes callable chr classmethod compile complex copyright credits delattr dict dir display divmod enumerate eval exec exit filter float format frozenset get_ipython getattr globals hasattr hash help hex id input int isinstance issubclass iter len license list locals map max memoryview min next object oct open ord pow print property quit range repr reveal_type reversed round set setattr slice sorted staticmethod str sum super tuple type vars zip _ __annotations__ __build_class__ __builtins__ __cached__ __class__ __conditional_annotations__ __debug__ __dict__ __doc__ __file__ __import__ __loader__ __module__ __name__ __package__ __path__ __qualname__ __spec__ basestring buffer long raw_input unichr unicode xrange".split(" "));

const own = new Set("abc annotationlib antigravity argparse array ast asynchat asyncio asyncore atexit base64 bdb binascii bisect builtins bz2 cProfile calendar cmath cmd code codecs codeop collections colorsys compileall compression concurrent configparser contextlib contextvars copy copyreg csv ctypes curses dataclasses datetime dbm decimal difflib dis distutils doctest email encodings ensurepip enum errno faulthandler fcntl filecmp fileinput fnmatch fractions ftplib functools gc genericpath getopt getpass gettext glob graphlib grp gzip hashlib heapq hmac html http idlelib imaplib imp importlib inspect io ipaddress itertools json keyword linecache locale logging lzma mailbox marshal math mimetypes mmap modulefinder msvcrt multiprocessing netrc nt ntpath nturl2path numbers opcode operator optparse os pathlib pdb pickle pickletools pkgutil platform plistlib poplib posix posixpath pprint profile pstats pty pwd py_compile pyclbr pydoc pydoc_data pyexpat queue quopri random re readline reprlib resource rlcompleter runpy sched secrets select selectors shelve shlex shutil signal site smtpd smtplib socket socketserver sqlite3 sre_compile sre_constants sre_parse ssl stat statistics string stringprep struct subprocess symtable sys sysconfig syslog tabnanny tarfile tempfile termios textwrap this threading time timeit tkinter token tokenize tomllib trace traceback tracemalloc tty turtle turtledemo types typing unicodedata unittest urllib uuid venv warnings wave weakref webbrowser winreg winsound wsgiref xml xmlrpc zipapp zipfile zipimport zlib zoneinfo".split(" "));

const FAR = 1000;
const space = /[ \t\f]*/y;
const name = /[\p{ID_Start}_][\p{ID_Continue}]*/uy;
const number = /0[xX](?:_?[\da-fA-F])+|0[bB](?:_?[01])+|0[oO](?:_?[0-7])+|(?:\d(?:_?\d)*\.?(?:\d(?:_?\d)*)?|\.\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?[jJ]?/y;
const quote = /([a-zA-Z]{0,2})('''|"""|'|")/y;
const kinds = /^(?:[rbuft]|br|rb|fr|rf|tr|rt)?$/i;
const op = /\*\*=|\/\/=|>>=|<<=|\.\.\.|->|:=|\*\*|\/\/|>>|<<|[-+*/%@&|^=!<>]=|[-+*/%@&|^=<>~.,:;()[\]{}]/y;

class Slip extends Error {
  constructor(line, message) {
    super(message);
    this.line = line;
  }
}

function match(re, text, at) {
  re.lastIndex = at;
  return re.exec(text);
}

function reader(text) {
  let at = 0;
  let line = 1;
  const inner = [];
  const fail = (message, n = line) => {
    throw new Slip(n, message);
  };

  function string(m) {
    const start = line;
    const [all, kind, end] = m;
    const raw = /r/i.test(kind);
    const holes = /[ft]/i.test(kind);
    at += all.length;
    const lost = () => fail(end.length === 3 ? `this ${end} string never ends` : "this string never ends", start);
    while (true) {
      if (at >= text.length) lost();
      if (text.startsWith(end, at)) {
        at += end.length;
        return;
      }
      const c = text[at];
      if (c === "\\" && !(raw && holes && /[{}]/.test(text[at + 1]))) {
        if (text[at + 1] === "\n") line++;
        if (holes && !raw && text.startsWith("\\N{", at)) at = Math.max(at, text.indexOf("}", at) - 1);
        at += 2;
        continue;
      }
      if (c === "\n") {
        if (end.length < 3) lost();
        line++;
      }
      if (holes && c === "{") {
        if (text[at + 1] === "{") at += 2;
        else hole(end, start);
        continue;
      }
      at++;
    }
  }

  function hole(end, start) {
    const open = [];
    at++;
    while (true) {
      at += match(space, text, at)[0].length;
      const c = text[at];
      if (c === undefined) fail("a { in this f-string is never closed", start);
      if (!open.length) {
        if (c === "}") return at++;
        if (c === "!" && text[at + 1] !== "=") {
          at++;
          const m = match(name, text, at);
          if (m) at += m[0].length;
          continue;
        }
        if (c === ":") {
          at++;
          while (text[at] !== "}") {
            if (text[at] === undefined || text.startsWith(end, at) || (text[at] === "\n" && end.length < 3)) fail("a { in this f-string is never closed", start);
            if (text[at] === "{") hole(end, start);
            else {
              if (text[at] === "\n") line++;
              at++;
            }
          }
          continue;
        }
      }
      if (c === "\n") {
        line++;
        at++;
        continue;
      }
      const before = at;
      const t = token();
      if (t) {
        if (t.kind === "op" && "([{".includes(t.text)) open.push(t.text);
        t.deep = open.length;
        if (t.kind === "op" && closers.get(t.text) && open.pop() !== closers.get(t.text)) fail("the brackets in this f-string don't match", start);
        inner.push(t);
      } else if (at === before) at++;
    }
  }

  function token() {
    at += match(space, text, at)[0].length;
    const c = text[at];
    if (c === undefined || c === "\n") return null;
    if (c === "#") {
      const end = text.indexOf("\n", at);
      at = end < 0 ? text.length : end;
      return null;
    }
    if (c === "\\") {
      if (text[at + 1] !== "\n") fail("there's something after the \\ that continues this line");
      at += 2;
      line++;
      return token();
    }
    const t = { line, at };
    let m = match(quote, text, at);
    if (m && kinds.test(m[1])) {
      string(m);
      return Object.assign(t, { kind: "string", text: "" });
    }
    if ((m = match(name, text, at))) {
      at += m[0].length;
      return Object.assign(t, { kind: words.has(m[0]) ? (values.has(m[0]) ? "value" : "word") : "name", text: m[0] });
    }
    if (/[\d.]/.test(c) && (m = match(number, text, at))) {
      at += m[0].length;
      return Object.assign(t, { kind: "number", text: m[0] });
    }
    if ((m = match(op, text, at))) {
      at += m[0].length;
      return Object.assign(t, { kind: "op", text: m[0] });
    }
    return fail(`${c} doesn't belong here`);
  }

  // one entry for each statement line, brackets and all
  function lines() {
    const out = [];
    while (at < text.length) {
      const pad = match(space, text, at)[0].split("\f").pop();
      at += match(space, text, at)[0].length;
      if (text[at] === "\n") {
        at++;
        line++;
        continue;
      }
      if (text[at] === undefined) break;
      if (text[at] === "#") {
        token();
        continue;
      }
      const row = { pad, line, tokens: [] };
      const open = [];
      while (true) {
        const t = token();
        if (t) {
          if (t.kind === "op" && "([{".includes(t.text)) open.push(t);
          t.deep = open.length;
          if (t.kind === "op" && closers.get(t.text)) {
            const top = open.pop();
            if (!top) fail(`this ${t.text} has no ${closers.get(t.text)} before it`);
            if (top.text !== closers.get(t.text)) fail(`this ${t.text} doesn't match the ${top.text}${top.line === t.line ? "" : ` on line ${top.line}`}`);
          }
          row.tokens.push(t);
          continue;
        }
        if (at >= text.length) {
          if (open.length) fail(`this ${open.at(-1).text} is never closed`, open.at(-1).line);
          break;
        }
        at++;
        line++;
        if (!open.length) break;
      }
      if (row.tokens.length) out.push(row);
    }
    return out;
  }

  return { lines, inner };
}

const is = (t, ...list) => t?.kind === "op" && list.includes(t.text);
const word = (t, ...list) => t?.kind === "word" && list.includes(t.text);
const thing = (t) => ["name", "number", "string", "value"].includes(t?.kind);
const ends = (t) => thing(t) || is(t, ")", "]", "}", "...");
const twoSided = new Set(["/", "//", "%", "|", "^", "&", "<<", ">>", "==", "!=", "<", ">", "<=", ">=", "=", "+=", "-=", "*=", "/=", "//=", "%=", "@=", "&=", "|=", "^=", ">>=", "<<=", "**=", ":=", "->"]);
const signs = new Set([...twoSided, "+", "-", "~", "*", "**", "@"]);

function order(list) {
  const bad = (t, message) => {
    throw new Slip(t.line, message);
  };
  if (word(list[0], "and", "or", "in", "is", "as")) bad(list[0], `a line can't start with ${list[0].text}`);
  list.forEach((t, i) => {
    const p = list[i - 1];
    const start = !p || is(p, ";") || (is(p, ":") && !p.deep);
    if (!p || start || (is(p, "...") && word(list[0], "from"))) return;
    if (ends(p) && (thing(t) || is(t, "{", "~") || word(t, "lambda", "await"))) {
      const first = i === 1 || is(list[i - 2], ";") || (is(list[i - 2], ":") && !list[i - 2].deep);
      if (p.kind === "string" && t.kind === "string") return;
      if (first && p.kind === "name" && ["match", "case", "type"].includes(p.text)) return;
      if (first && p.text === "print") bad(t, "print needs brackets");
      bad(t, `${t.kind === "string" ? "this string" : t.text} doesn't belong after ${p.kind === "string" ? "a string" : p.text}`);
    }
    const stop = is(t, ")", "]", "}", ",", ":", ";", "=") || twoSided.has(t.kind === "op" && t.text);
    if (p.kind === "op" && signs.has(p.text) && stop) {
      if (p.text === "*" && is(t, ",")) return;
      if (p.text === "/" && is(t, ",", ")", ":")) return;
      if (p.text === "*" && word(list[i - 2], "import")) return;
      bad(t, `${t.text} doesn't belong after ${p.text}`);
    }
    if (is(p, ",", "(", "[", "{") && is(t, ",")) bad(t, `, doesn't belong after ${p.text}`);
    if (word(p, "and", "or", "not", "is", "in") && stop) bad(t, `${t.text} doesn't belong after ${p.text}`);
    if (is(p, ".") && !(["name"].includes(t.kind) || is(t, ".", "...") || word(t, "import"))) bad(t, `${t.text || "this"} doesn't belong after .`);
  });
  const last = list.at(-1);
  if ((last.kind === "op" && signs.has(last.text) && !(last.text === "*" && word(list.at(-2), "import"))) || word(last, "and", "or", "not", "is", "in") || is(last, ".")) bad(last, `this line stops after ${last.text}`);
}

function shape(rows) {
  const bad = (row, message) => {
    throw new Slip(row.line, message);
  };
  const deep = [""];
  const last = [null];
  let opens = null;
  let marked = null;
  const width = (s) => s.length;
  const done = (at, row) => {
    if (last[at]?.kind === "try") bad(row, `the try on line ${last[at].line} needs an except or finally`);
  };
  for (const row of rows) {
    const list = row.tokens;
    const top = deep.at(-1);
    if (/ /.test(row.pad) && /\t/.test(row.pad)) return;
    if (row.pad && top && row.pad[0] !== top[0]) return;
    if (opens) {
      if (width(row.pad) <= width(top)) bad(row, `the ${opens.kind} on line ${opens.line} needs an indented block under it`);
      deep.push(row.pad);
      last.push(null);
    } else if (width(row.pad) > width(top)) bad(row, "this line is indented too far");
    while (width(row.pad) < width(deep.at(-1))) {
      done(deep.length - 1, row);
      deep.pop();
      last.pop();
    }
    if (width(row.pad) !== width(deep.at(-1))) bad(row, "this line's indentation doesn't match any block above it");

    const at = deep.length - 1;
    const head = word(list[0], "async") ? list[1] : list[0];
    let kind = head?.kind === "word" && heads.has(head.text) ? head.text : "";
    const colon = list.at(-1);
    const block = is(colon, ":") && !colon.deep;
    if (!kind && head?.kind === "name" && ["match", "case"].includes(head.text) && block) kind = head.text;
    if (block && !kind) bad(row, "this line can't end with :");
    if (heads.has(kind)) {
      const lambdas = list.filter((t) => word(t, "lambda") && !t.deep).length;
      if (list.filter((t) => is(t, ":") && !t.deep).length <= lambdas) bad(row, `this ${kind} needs a : at the end`);
      if (["def", "class"].includes(kind)) {
        const i = list.indexOf(head) + 1;
        if (list[i]?.kind !== "name" || !is(list[i + 1], ...(kind === "def" ? ["(", "["] : ["(", "[", ":"]))) bad(row, `this ${kind} isn't written right`);
      }
    }
    if (after[kind]) {
      if (!after[kind].includes(last[at]?.kind)) bad(row, `this ${kind} has no ${after[kind][0]} before it`);
      if (kind === "else" && last[at].kind === "except") kind = "tryelse";
    }
    if (!["except", "finally"].includes(kind)) done(at, row);
    if (marked && !(is(list[0], "@") || word(head, "def", "class"))) bad(row, `the @ on line ${marked.line} needs a def or class right after it`);
    marked = is(list[0], "@") ? row : null;
    last[at] = kind ? { kind, line: row.line } : null;
    opens = block ? { kind: kind === "tryelse" ? "else" : kind, line: row.line } : null;
    order(list);
  }
  const end = { line: rows.at(-1)?.line || 1 };
  if (opens) bad(end, `the ${opens.kind} on line ${opens.line} needs an indented block under it`);
  if (marked) bad(end, "this @ needs a def or class right after it");
  last.forEach((x, i) => done(i, end));
}

function group(list, i, most = list.length) {
  const deep = list[i].deep;
  const end = Math.min(list.length, i + most);
  let j = i + 1;
  while (j < end && !(closers.get(list[j].text) && list[j].deep === deep)) j++;
  return j;
}

function find(rows, inner) {
  const bound = new Set();
  const uses = [];
  const froms = [];
  let sure = true;
  const bind = (list) => list.forEach((t, i) => t.kind === "name" && !is(list[i - 1], ".") && bound.add(t.text));
  const look = (list) => {
    list.forEach((t, i) => {
      const next = list[i + 1];
      if (!i && ["match", "case", "type", "print"].includes(t.text)) return;
      if (word(t, "lambda")) {
        let j = i + 1;
        while (j < Math.min(list.length, i + FAR) && !(is(list[j], ":") && list[j].deep === t.deep)) j++;
        bind(list.slice(i, j));
      }
      if (word(t, "for")) {
        let j = i + 1;
        while (j < Math.min(list.length, i + FAR) && !(word(list[j], "in") && list[j].deep === t.deep)) j++;
        bind(list.slice(i, j));
      }
      if (word(t, "as")) bind(is(next, "(", "[") ? list.slice(i, group(list, i + 1, FAR)) : [next]);
      if (t.kind !== "name" || is(list[i - 1], ".")) return;
      if (is(next, ":=")) bound.add(t.text);
      else if (!(is(next, "=") && t.deep)) uses.push({ name: t.text, line: t.line });
    });
  };
  const target = (list) => {
    const held = [];
    list.forEach((t, i) => {
      if (is(t, "(", "[")) held.push(ends(list[i - 1]));
      else if (is(t, ")", "]", "}")) held.pop();
      else if (is(t, "{")) held.push(true);
      else if (t.kind === "name" && !held.includes(true) && !is(list[i - 1], ".") && !is(list[i + 1], ".", "(", "[")) bound.add(t.text);
    });
  };
  for (const { tokens } of rows) {
    const parts = [[]];
    tokens.forEach((t, i) => {
      if (is(t, ";") || (is(tokens[i - 1], ":") && !t.deep && !tokens[i - 1].deep && heads.has(tokens[0].text))) parts.push([]);
      if (!is(t, ";")) parts.at(-1).push(t);
    });
    for (let list of parts) {
      if (word(list[0], "async")) list = list.slice(1);
      const [a, b, c] = list;
      if (!a) continue;
      if (word(a, "import")) {
        list.forEach((t, i) => t.kind === "name" && !is(list[i - 1], ".") && bound.add(t.text));
        continue;
      }
      if (word(a, "from") && list.some((t) => word(t, "import"))) {
        const at = list.findIndex((t) => word(t, "import"));
        const got = list.slice(at + 1);
        if (got.some((t) => is(t, "*"))) sure = false;
        bind(got);
        const wanted = got.filter((t, i) => t.kind === "name" && !word(got[i - 1], "as"));
        if (!own.has(b.text)) froms.push({ from: list.slice(1, at).map((t) => t.text).join(""), names: wanted.map((t) => ({ name: t.text, line: t.line })), line: a.line });
        continue;
      }
      if (word(a, "global", "nonlocal")) {
        bind(list);
        continue;
      }
      if (word(a, "def", "class")) {
        bound.add(b?.text);
        const open = is(c, "[") ? group(list, 2) + 1 : 2;
        if (open > 2) bind(list.slice(2, open));
        if (a.text === "def" && list[open]) bind(list.slice(open, group(list, open)));
        look(list.slice(2));
        continue;
      }
      if (a.kind === "name" && a.text === "type" && b?.kind === "name") {
        bound.add(b.text);
        if (is(c, "[")) bind(list.slice(2, group(list, 2)));
      }
      if (a.kind === "name" && a.text === "case") bind(list);
      if (a.kind === "name" && is(b, ":")) bound.add(a.text);
      const at = list.findLastIndex((t) => is(t, "=") && !t.deep);
      if (at > 0) target(list.slice(0, at));
      look(list);
    }
  }
  look(inner);
  if (bound.has("NameError") || uses.some((u) => ["NameError", "globals", "exec", "vars"].includes(u.name))) sure = false;
  const names = new Map();
  if (sure) for (const u of uses) if (!bound.has(u.name) && !builtins.has(u.name) && !names.has(u.name)) names.set(u.name, u.line);
  return { names, froms, bound, sure };
}

export function python(text) {
  text = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  try {
    const read = reader(text);
    const rows = read.lines();
    shape(rows);
    return { errors: [], ...find(rows, read.inner) };
  } catch (e) {
    if (!(e instanceof Slip)) throw e;
    return { errors: [{ line: e.line, text: e.message }] };
  }
}
