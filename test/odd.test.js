import test from "node:test";
import assert from "node:assert/strict";
import { odd, isOdd, unhide } from "../web/asks.js";

const plain = (s) => odd(s).replace(/<[^>]*>/g, "");

test("letters nobody sees show up as their code", () => {
  assert.equal(plain("a\u202eb\u2066c"), "aU+202EbU+2066c");
  assert.equal(plain("x\u200b\u3164\u00ad\u2028y\u{e0041}"), "xU+200BU+3164U+00ADU+2028yU+E0041");
  assert.equal(plain("user\u200dName \u200cx"), "userU+200DName U+200Cx");
  assert.equal(plain("a\ufe01\ufe02\ufe03"), "aU+FE01U+FE02U+FE03");
  assert.equal(plain("isAdmin\ufe0f isAdmin\u180b isAdmin\u17b4"), "isAdminU+FE0F isAdminU+180B isAdminU+17B4");
  assert.equal(plain("\x1b[2K\r\x00"), "U+001B[2KU+000DU+0000");
  assert.equal(odd("<b>&\u202e"), '&lt;b&gt;&amp;<span class="odd" title="Hidden character">U+202E</span>');
  assert.equal(unhide({ target: "rm\u200d -rf\u2028x" }).target, "rm\\u{200d} -rf\\u{2028}x");
});

test("emoji, tabs and other languages stay as they are", () => {
  for (const s of ["👩‍💻 ❤️ 🏳️‍🌈 1️⃣", "می‌خواهم", "क्‍ष", "שלום", "\tif (a) {", "naïve café", "日本語", "ᠠ\u180bᠡ", "#\ufe0f\u20e3"]) {
    assert.equal(odd(s), s);
    assert.equal(isOdd(s), false, s);
  }
});

test("a huge diff is still quick to check", () => {
  const lines = Array.from({ length: 200000 }, (_, i) => `  const row_${i} = "${"x".repeat(30)}"; // 👩‍💻`);
  const at = performance.now();
  assert.equal(lines.filter(isOdd).length, 0);
  assert.equal(isOdd("\u2764\ufe0fa".repeat(2e6)), false);
  const ms = performance.now() - at;
  assert.ok(ms < 2000, `${ms}`);
});
