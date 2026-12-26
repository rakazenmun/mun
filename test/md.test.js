import test from "node:test";
import assert from "node:assert/strict";
import { md, calls, mentionAt, mentionList, putMention } from "../web/md.js";

test("code blocks get colors from their language", () => {
  const js = md("```js\nconst a = f('x', 2); // hi\n```");
  assert.match(js, /<span class="t-key">const<\/span>/);
  assert.match(js, /<span class="t-fn">f<\/span>\(/);
  assert.match(js, /<span class="t-str">&#39;x&#39;<\/span>/);
  assert.match(js, /<span class="t-num">2<\/span>/);
  assert.match(js, /<span class="t-com">\/\/ hi<\/span>/);
  assert.match(md("```python\nx = 1 # note\n```"), /<span class="t-com"># note<\/span>/);
  assert.match(md("```diff\n+ new\n- old\n```"), /t-add">\+ new<\/span>\n<span class="t-del">- old/);
  assert.equal(md("```\nif <b> 3\n```"), `<div class="code"><button class="link copy" data-act="copy">Copy</button><pre><code>if &lt;b&gt; 3</code></pre></div>`);
  assert.match(md("before\n```sh\necho hi\n```\nafter"), /^<p>before<\/p>.*<p>after<\/p>$/s);
});

test("a short agent name only gets a tag when someone talks to it", () => {
  const names = ["A", "Atlas"];
  const tag = (s) => /class="chip/.test(md(s, names));
  assert.equal(tag("A good plan is to wait."), false);
  assert.equal(tag("Option A is faster than B."), false);
  assert.equal(tag("Plan A: go"), false);
  assert.equal(tag("A, can you check this?"), true);
  assert.equal(tag("Thanks, A."), true);
  assert.equal(tag("Ask A to review it."), true);
  assert.equal(tag("@A look at this"), true);
  assert.equal(tag("so Atlas wrote it"), true);
  assert.equal(tag("the atlas is old"), false);
});

test("a short agent name only wakes when someone talks to it", () => {
  assert.equal(calls("make a plan for the app", "A"), false);
  assert.equal(calls("A good plan is to wait.", "A"), false);
  assert.equal(calls("ask a question first", "A"), false);
  assert.equal(calls("A, check this", "A"), true);
  assert.equal(calls("a, check this", "A"), true);
  assert.equal(calls("thanks, A.", "A"), true);
  assert.equal(calls("ask A to review it", "A"), true);
  assert.equal(calls("Hi Ada and Bo, say hello", "Bo"), true);
  assert.equal(calls("hey Ada, Bo and A, look", "A"), true);
  assert.equal(calls("@a look", "A"), true);
  assert.equal(calls("planner, write the plan", "Planner"), true);
  assert.equal(calls("the plan is done", "Planner"), false);
});

test("typing @ finds the word being typed", () => {
  assert.deepEqual(mentionAt("@", 1), { start: 0, query: "" });
  assert.deepEqual(mentionAt("hi @Ad", 6), { start: 3, query: "Ad" });
  assert.deepEqual(mentionAt("(@b", 3), { start: 1, query: "b" });
  assert.deepEqual(mentionAt("hi @Ad look", 6), { start: 3, query: "Ad" });
  assert.equal(mentionAt("me@mail.com", 11), null);
  assert.equal(mentionAt("@Ada look", 9), null);
  assert.equal(mentionAt("hi there", 8), null);
});

test("@ suggestions put names that start with what you typed first", () => {
  const names = ["Lead", "Ada", "Bo", "Abe"];
  assert.deepEqual(mentionList(names, ""), names);
  assert.deepEqual(mentionList(names, "a"), ["Ada", "Abe", "Lead"]);
  assert.deepEqual(mentionList(names, "BO"), ["Bo"]);
  assert.deepEqual(mentionList(names, "zz"), []);
});

test("picking a name puts @name and a space where the caret was", () => {
  assert.deepEqual(putMention("@", 0, 1, "Bo"), { text: "@Bo ", caret: 4 });
  assert.deepEqual(putMention("hi @A look", 3, 5, "Ada"), { text: "hi @Ada look", caret: 7 });
  assert.deepEqual(putMention("hi @Adx, go", 3, 5, "Ada"), { text: "hi @Ada , go", caret: 8 });
  assert.equal(calls(putMention("hi @", 3, 4, "A").text + "check this", "A"), true);
});

test("a numbered list keeps the number it starts from", () => {
  assert.equal(md("13. Name three colors."), `<ol start="13"><li>Name three colors.</li></ol>`);
  assert.equal(md("1. a\n2. b"), `<ol><li>a</li><li>b</li></ol>`);
});

test("a link around code keeps its text", () => {
  assert.equal(md("see [`a.js`](https://x.io/a)"), `<p>see <a href="https://x.io/a" target="_blank" rel="noopener"><code>a.js</code></a></p>`);
});

test("code inside a list keeps its lines", () => {
  const out = md("1. do this\n   ```js\n   if (a) {\n     b();\n   }\n   ```\n2. next");
  assert.match(out, /<pre><code>.*if.*\n  .*b.*\n}<\/code><\/pre>/s);
  assert.match(out, /<ol start="2"><li>next<\/li><\/ol>$/);
});

test("a name with letters like é or Đ is heard and tagged", () => {
  for (const name of ["José", "Đặng", "Zoë", "C++"]) {
    assert.equal(calls(`${name}, can you check this?`, name), true, name);
    assert.equal(calls(`ask ${name}`, name), true, name);
    assert.match(md(`so ${name} wrote it`, [name]), /class="chip/);
  }
  assert.equal(calls("Josés", "José"), false);
  assert.equal(calls("Éva is here", "va"), false);
  assert.deepEqual(mentionAt("hi @Đặ", 6), { start: 3, query: "Đặ" });
  assert.equal(putMention("hi @Đặng ok", 3, 6, "Đặng").text, "hi @Đặng ok");
});

test("a link inside brackets starts at its own bracket", () => {
  assert.equal(md("[see [1](https://x.io/a)]"), `<p>[see <a href="https://x.io/a" target="_blank" rel="noopener">1</a>]</p>`);
  const at = performance.now();
  md("[".repeat(1e5));
  assert.ok(performance.now() - at < 2000);
});

test("text with Windows line breaks shows, and doesn't freeze the window", () => {
  assert.equal(md("# Title\r\nhello\r\n- one\r\n- two\r\n"), "<h3>Title</h3><p>hello</p><ul><li>one</li><li>two</li></ul>");
  for (const br of ["\r", "\u2028", "\u2029"]) assert.equal(md(`# Title${br}hello`), "<h3>Title</h3><p>hello</p>");
  assert.equal(md("```js\r\nlet a\r\n```\r\nx"), md("```js\nlet a\n```\nx"));
});

test("an address that runs into code keeps both", () => {
  assert.equal(md("Open http://localhost:`PORT` now"), '<p>Open <a href="http://localhost" target="_blank" rel="noopener">http://localhost</a>:<code>PORT</code> now</p>');
  assert.equal(md("a \u00001\u0000 b"), "<p>a 1 b</p>");
});

test("long or deep text from anywhere doesn't hold the window up", () => {
  const at = performance.now();
  for (const [bit, before] of [[">", ""], ["> ", ""], ["_a ", ""], ["[a](http://x", ""], ["'\\", "```js\n"]]) md(before + bit.repeat(40000));
  assert.ok(performance.now() - at < 4000, `${Math.round(performance.now() - at)} ms`);
  assert.equal(md(`${">".repeat(30)} hi`).match(/<blockquote>/g).length, 21);
  assert.match(md(`${"> ".repeat(30)}hi`), /<p>hi<\/p>/);
});

test("a table keeps its columns, even with a | inside code or after a backslash", () => {
  const out = md("| Flag | What |\n|:--|--:|\n| `a|b` | one \\| two |\n| -v |\n\nAfter");
  assert.equal(out.match(/<th /g).length, 2);
  assert.match(out, /<td style="text-align:left"><code>a\|b<\/code><\/td><td style="text-align:right">one \| two<\/td>/);
  assert.match(out, /<td style="text-align:left">-v<\/td><td style="text-align:right"><\/td>/);
  assert.match(out, /<\/table><\/div><p>After<\/p>$/);
});

test("a quote, a line and small headings show as what they are", () => {
  assert.match(md("> one\n> two\n\n---\n\n###### Small"), /^<blockquote><p>one<br>two<\/p><\/blockquote><hr><h6>Small<\/h6>$/);
});
