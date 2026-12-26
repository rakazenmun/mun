import test from "node:test";
import assert from "node:assert/strict";
import { parse } from "../src/toml.js";

const same = (text, want) => assert.deepEqual(JSON.parse(JSON.stringify(parse(text))), want);

test("a Codex config reads the way Codex reads it", () => {
  same(`
model = "gpt-6" # the usual
hide = false
count = 1_000
ratio = 0.5
since = 2026-12-25T10:00:00Z
notify = [
  "a", # one
  'b\\c',
]

[mcp_servers.docs]
command = "npx"
args = ["-y", "@up/docs"]
env = { "API KEY" = "x # y", nested.more = 1 }

[mcp_servers.docs.tools.open]
mode = "ask"

[mcp_servers."with space"]
url = 'https://a.example/mcp'

[projects."/Users/me/a b"]
trust_level = "trusted"

[[hooks]]
name = "one"
[[hooks]]
name = "two"
[hooks.more]
x = 1
`, {
    model: "gpt-6", hide: false, count: 1000, ratio: 0.5, since: "2026-12-25T10:00:00Z", notify: ["a", "b\\c"],
    mcp_servers: { docs: { command: "npx", args: ["-y", "@up/docs"], env: { "API KEY": "x # y", nested: { more: 1 } }, tools: { open: { mode: "ask" } } }, "with space": { url: "https://a.example/mcp" } },
    projects: { "/Users/me/a b": { trust_level: "trusted" } },
    hooks: [{ name: "one" }, { name: "two", more: { x: 1 } }],
  });
});

test("strings keep their escapes and lines", () => {
  same(`a = "tab\\there \\u00e9 \\"q\\""\nb = """\none \\\n   two\nthree"""\nc = '''\nraw \\n "x"'''\nd = ""\ne = """a "quoted" one"""\r\nf = 1`, { a: 'tab\there é "q"', b: "one two\nthree", c: 'raw \\n "x"', d: "", e: 'a "quoted" one', f: 1 });
});

test("a mistake says its line and nothing from the file", () => {
  for (const [text, line] of [["a = 1\nb = \"sk-secret", 2], ["a = 1\n\n[x\n", 3], ["a = [1, 2", 1], ["a = 1 b = 2", 1], ["a = 1\na = 2", 2], ["= 1", 1], ['a = "\\q"', 1]]) {
    assert.throws(() => parse(text), (err) => err.line === line && err.message === "Bad TOML", text);
  }
});

test("odd files can't reach past the parser or hang it", () => {
  const t = parse("[__proto__]\nbad = true\n[constructor.prototype]\nworse = true");
  assert.equal({}.bad, undefined);
  assert.equal({}.worse, undefined);
  assert.equal(t.__proto__.bad, true);
  for (const text of ["a=" + "[".repeat(500000), "a=" + "{a=".repeat(200000), 'a="' + "\\\\".repeat(500000), "a='''" + "'".repeat(500000), "#".repeat(1000000), "a." .repeat(300000), "[a]\n".repeat(200000), "\n ".repeat(500000), 'a="""' + '"" '.repeat(300000)]) {
    const at = Date.now();
    try {
      parse(text);
    } catch (err) {
      assert.equal(err.message, "Bad TOML");
    }
    assert.ok(Date.now() - at < 2000, `${text.slice(0, 12)} took ${Date.now() - at} ms`);
  }
});

test("emoji and other long letter codes read as one letter", () => {
  same('a = "\\U0001F600 \\u00E9\\x41 \\u00e9"', { a: "😀 éA é" });
});
