import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { likely } from "../src/likely.js";

const top = fs.mkdtempSync(path.join(os.tmpdir(), "mun-likely-"));
const put = (name, text) => {
  fs.mkdirSync(path.dirname(path.join(top, name)), { recursive: true });
  fs.writeFileSync(path.join(top, name), text);
};
test.after(() => fs.rmSync(top, { recursive: true, force: true }));

const filler = (n) => Array.from({ length: n }, (_, i) => `export function part${i}(a) {\n  return a + ${i};\n}\n`).join("\n");

put("src/cart.js", `${filler(20)}\nexport function shippingCost(weight) {\n  return weight * 2;\n}\n`);
put("src/mail.js", `${filler(10)}\nexport function sendMail(to) {\n  return to;\n}\n`);
put("src/shop.py", `class Shop:\n    def __init__(self):\n        self.items = []\n${"    # more\n".repeat(130)}\n    def apply_voucher(self, voucher):\n        return voucher.percent\n`);
put("test/cart.test.js", `import { shippingCost } from "../src/cart.js";\nshippingCost(0);\n`);
put("node_modules/x/index.js", "export function shippingCost(weight) {}\n");

test("the function that shares the most words with the job comes first, and tests and packages are left out", async () => {
  const [first, ...rest] = await likely(top, "Shipping costs nothing when the weight is 0", "shippingCost(0)");
  assert.deepEqual([first.show, first.head], ["src/cart.js", "export function shippingCost(weight) {"]);
  assert.ok(![first, ...rest].some((x) => /^test|node_modules/.test(x.show)));
  assert.ok(fs.readFileSync(path.join(top, first.show), "utf8").split("\n").slice(first.from - 1, first.to).join("\n").includes("weight * 2"));
});

test("a long class is cut where its functions start", async () => {
  const [first] = await likely(top, "The voucher takes off the wrong percent", "");
  assert.deepEqual([first.show, first.head], ["src/shop.py", "def apply_voucher(self, voucher):"]);
});

test("a file the test uses counts more, and a file the rules close isn't read", async () => {
  put("src/a.js", "export function total(price) {\n  return price;\n}\n");
  put("src/b.js", "export function total(price) {\n  return price;\n}\n");
  put("test/b.test.js", `import { total } from "../src/b.js";\n`);
  assert.equal((await likely(top, "the total price is wrong", "", ["test/b.test.js"]))[0].show, "src/b.js");
  assert.ok(!(await likely(top, "the total price is wrong", "", [], (p) => p === "src/b.js")).some((x) => x.show === "src/b.js"));
});

test("nothing in common gives nothing", async () => {
  assert.deepEqual(await likely(top, "zebra", "giraffe"), []);
});
