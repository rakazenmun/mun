import { parse } from "@babel/parser";
import { common } from "./names.js";
import { unclosed } from "./brackets.js";

const loose = { errorRecovery: true, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, allowSuperOutsideMethod: true, allowNewTargetOutsideFunction: true };
const wraps = new Set(["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "TSTypeAssertion", "TSInstantiationExpression", "TSExportAssignment", "TSModuleDeclaration", "TSModuleBlock", "TSParameterProperty"]);
const named = new Set(["TSEnumDeclaration", "TSInterfaceDeclaration", "TSTypeAliasDeclaration", "TSDeclareFunction", "TSImportEqualsDeclaration", "TSModuleDeclaration"]);
const skip = new Set(["type", "loc", "start", "end", "extra", "leadingComments", "innerComments", "trailingComments"]);
const commonjs = new Set(["require", "module", "exports", "__dirname", "__filename"]);

export const isTs = (ext) => /^\.[mc]?tsx?$/.test(ext);

function tree(text, ext, { flow, dts } = {}) {
  const plugins = ["explicitResourceManagement", ...(flow ? [["flow", { all: true }]] : isTs(ext) ? [["typescript", { dts }]] : []), ...(isTs(ext) && ext !== ".tsx" ? [] : ["jsx"])];
  const sourceType = /^\.m/.test(ext) ? "module" : ext === ".cjs" ? "script" : "unambiguous";
  let first;
  for (const extra of text.includes("@") ? ["decorators-legacy", "decorators"] : ["decorators"]) {
    let got;
    try {
      const ast = parse(text, { ...loose, sourceType, plugins: [...plugins, extra] });
      got = { ast, errors: ast.errors };
    } catch (err) {
      if (!err.loc) throw err;
      got = { errors: [err] };
    }
    if (!got.errors.length) return got;
    first ??= got;
  }
  return first;
}

const key = (n) => n.name ?? n.value;
const isRequire = (n) => n?.type === "CallExpression" && n.callee.name === "require" && n.arguments[0]?.type === "StringLiteral";
const isImport = (n) => n?.type === "AwaitExpression" && n.argument.type === "CallExpression" && n.argument.callee.type === "Import" && n.argument.arguments[0]?.type === "StringLiteral";
const isExports = (n) => n?.type === "Identifier" ? n.name === "exports" : n?.type === "MemberExpression" && n.object.name === "module" && n.property.name === "exports" && !n.computed;

function facts(ast) {
  const esm = ast.program.sourceType === "module";
  const declared = new Set();
  const uses = [];
  const imports = [];
  const out = new Set();
  let open = false;
  let seen = 0;
  let sure = true;

  const bind = (n) => {
    if (!n) return;
    if (n.type === "Identifier") declared.add(n.name);
    else if (n.type === "ObjectPattern")
      for (const p of n.properties) {
        if (p.computed) visit(p.key);
        bind(p.type === "RestElement" ? p : p.value);
      }
    else if (n.type === "ArrayPattern") n.elements.forEach(bind);
    else if (n.type === "RestElement") bind(n.argument);
    else if (n.type === "TSParameterProperty") bind(n.parameter);
    else if (n.type === "AssignmentPattern") {
      bind(n.left);
      visit(n.right);
    } else visit(n);
    n.decorators?.forEach(visit);
  };

  const use = (n) => uses.push({ name: n.name, line: n.loc.start.line });

  const taken = (id, source, line, how) => {
    if (id?.type !== "ObjectPattern" || id.properties.some((p) => p.type === "RestElement" || p.computed)) return imports.push({ from: source, line, names: [], how });
    imports.push({ from: source, line, how, names: id.properties.map((p) => ({ name: key(p.key), line: p.loc.start.line })) });
  };

  const names = (n) => {
    const list = [];
    const add = (p) => {
      if (p?.type === "Identifier") list.push(p.name);
      else if (p?.type === "ObjectPattern") p.properties.forEach((x) => add(x.value || x.argument));
      else if (p?.type === "ArrayPattern") p.elements.forEach(add);
      else if (p?.type === "AssignmentPattern") add(p.left);
      else if (p?.type === "RestElement") add(p.argument);
    };
    if (n.id) add(n.id);
    n.declarations?.forEach((d) => add(d.id));
    return list;
  };

  const own = {
    Identifier: use,
    JSXOpeningElement(n) {
      let at = n.name;
      while (at.type === "JSXMemberExpression") at = at.object;
      if (at.type === "JSXIdentifier" && at.name !== "this" && (at !== n.name || /^[A-Z]/.test(at.name))) use(at);
      n.attributes.forEach(visit);
    },
    JSXClosingElement() {},
    JSXAttribute: (n) => visit(n.value),
    MemberExpression(n) {
      visit(n.object);
      if (n.computed) visit(n.property);
    },
    ObjectProperty(n) {
      if (n.computed) visit(n.key);
      visit(n.value);
    },
    ObjectMethod: method,
    ClassMethod: method,
    ClassPrivateMethod: method,
    ClassProperty: field,
    ClassAccessorProperty: field,
    ClassPrivateProperty: (n) => visit(n.value),
    PrivateName() {},
    MetaProperty() {},
    BreakStatement() {},
    ContinueStatement() {},
    LabeledStatement: (n) => visit(n.body),
    WithStatement() {
      sure = false;
    },
    UnaryExpression(n) {
      if (n.operator === "typeof" && n.argument.type === "Identifier") declared.add(n.argument.name);
      else visit(n.argument);
    },
    AssignmentExpression(n) {
      const to = n.left;
      if (n.operator === "=" && isExports(to)) {
        seen++;
        const plain = n.right.type === "ObjectExpression" && n.right.properties.every((p) => p.type !== "SpreadElement" && !p.computed);
        if (plain) n.right.properties.forEach((p) => out.add(key(p.key)));
        else if (!isExports(n.right) && !(n.right.type === "AssignmentExpression" && isExports(n.right.left))) open = true;
      } else if (n.operator === "=" && to.type === "MemberExpression" && isExports(to.object) && !to.computed) {
        seen++;
        out.add(to.property.name);
      }
      if (!esm && to.type === "Identifier") declared.add(to.name);
      if (["ObjectPattern", "ArrayPattern"].includes(to.type) && !esm) bind(to);
      else visit(to);
      visit(n.right);
    },
    CallExpression(n) {
      if (n.callee.name === "eval") sure = false;
      if (isRequire(n)) imports.push({ from: n.arguments[0].value, line: n.loc.start.line, names: [], how: "require" });
      if (n.callee.type === "Import" && n.arguments[0]?.type === "StringLiteral") imports.push({ from: n.arguments[0].value, line: n.loc.start.line, names: [], how: "import" });
      walk(n);
    },
    VariableDeclarator(n) {
      bind(n.id);
      if (isRequire(n.init)) taken(n.id, n.init.arguments[0].value, n.loc.start.line, "require");
      if (isImport(n.init)) taken(n.id, n.init.argument.arguments[0].value, n.loc.start.line, "import");
      visit(n.init);
    },
    FunctionDeclaration: fn,
    FunctionExpression: fn,
    ArrowFunctionExpression: fn,
    ClassDeclaration: type,
    ClassExpression: type,
    CatchClause(n) {
      bind(n.param);
      visit(n.body);
    },
    ImportDeclaration(n) {
      const got = { from: n.source.value, line: n.loc.start.line, names: [], how: "import" };
      for (const s of n.specifiers) {
        declared.add(s.local.name);
        if (s.type === "ImportSpecifier") got.names.push({ name: key(s.imported), line: s.loc.start.line });
        if (s.type === "ImportDefaultSpecifier") got.names.push({ name: "default", line: s.loc.start.line });
      }
      imports.push(got);
    },
    ExportNamedDeclaration(n) {
      if (n.source) imports.push({ from: n.source.value, line: n.loc.start.line, how: "import", names: n.specifiers.filter((s) => s.type === "ExportSpecifier").map((s) => ({ name: key(s.local), line: s.loc.start.line })) });
      n.specifiers.forEach((s) => out.add(key(s.exported)));
      if (!n.source) n.specifiers.forEach((s) => visit(s.local));
      if (n.declaration) names(n.declaration).forEach((x) => out.add(x));
      visit(n.declaration);
    },
    ExportDefaultDeclaration(n) {
      out.add("default");
      visit(n.declaration);
    },
    ExportAllDeclaration() {
      open = true;
    },
  };
  own.OptionalMemberExpression = own.MemberExpression;

  function method(n) {
    if (n.computed) visit(n.key);
    n.params.forEach(bind);
    n.decorators?.forEach(visit);
    visit(n.body);
  }

  function field(n) {
    if (n.computed) visit(n.key);
    n.decorators?.forEach(visit);
    visit(n.value);
  }

  function fn(n) {
    if (n.id) declared.add(n.id.name);
    n.params.forEach(bind);
    visit(n.body);
  }

  function type(n) {
    if (n.id) declared.add(n.id.name);
    n.decorators?.forEach(visit);
    visit(n.superClass);
    visit(n.body);
  }

  function walk(n) {
    for (const k in n) {
      if (skip.has(k)) continue;
      const v = n[k];
      if (Array.isArray(v)) v.forEach(visit);
      else if (v?.type) visit(v);
    }
  }

  function visit(n) {
    if (!n?.type) return;
    if (named.has(n.type)) {
      if (n.id?.name) declared.add(n.id.name);
      if (n.isExport) out.add(n.id.name);
      if (n.type === "TSModuleDeclaration") {
        if (n.id.name === "global") sure = false;
        visit(n.body);
      }
      return;
    }
    if (n.type === "TSExportAssignment") open = true;
    if (/^TS|Type/.test(n.type) && !wraps.has(n.type)) return;
    (own[n.type] || walk)(n);
  }

  visit(ast.program);
  const cjs = !esm && uses.some((u) => commonjs.has(u.name) && !declared.has(u.name));
  const spots = uses.filter((u) => ["module", "exports"].includes(u.name)).length;
  const missing = new Map();
  const old = new Map();
  for (const u of uses) {
    if (declared.has(u.name)) continue;
    if (esm && commonjs.has(u.name)) old.has(u.name) || old.set(u.name, u.line);
    else if (!missing.has(u.name) && !common(u.name)) missing.set(u.name, u.line);
  }
  return { esm, declared, imports, exports: open || (!esm && (!cjs || spots !== seen)) ? null : out, names: sure && (esm || cjs) ? missing : new Map(), old: sure ? old : new Map() };
}

export function js(text, ext, dts) {
  if (/@flow\b/.test(text.slice(0, 3000))) return null;
  const { ast, errors: all } = tree(text, ext, { dts });
  const errors = dts ? all.filter((e) => e.reasonCode !== "ModuleExportUndefined") : all;
  if (errors.length) {
    if (errors.some((e) => /^Missing(OneOf)?Plugin/.test(e.reasonCode || e.code))) return null;
    const seen = new Set();
    const list = errors.map((e) => ({ line: e.loc.line, text: e.message.replace(/ \(\d+:\d+\)$/, "").replace(/\.$/, "") })).filter((e) => !seen.has(e.line) && seen.add(e.line));
    if (!ast) list[0].more = unclosed(text, list[0].line);
    return { errors: list.slice(0, 3), flow: !isTs(ext) && text.includes(":") && !tree(text, ext, { flow: true }).errors.length };
  }
  const got = facts(ast);
  const listed = [...text.matchAll(/\/\*\s*globals?\s+([^*]+)\*\//g)].flatMap((m) => m[1].split(/[\s,:]+/));
  for (const n of dts || (isTs(ext) && !got.esm) ? [...got.names.keys()] : listed) got.names.delete(n);
  return { errors: [], ...got };
}
