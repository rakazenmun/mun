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
