import test from "node:test";
import assert from "node:assert/strict";
import { md } from "../web/md.js";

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
