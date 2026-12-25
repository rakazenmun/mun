import fs from "node:fs";
import path from "node:path";

const from = new URL("./edits/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const js = (body) => `import test from "node:test";\nimport assert from "node:assert/strict";\n${body}`;
const py = (body) => `import unittest\n\n${body}\n\nif __name__ == "__main__":\n    unittest.main()\n`;

export const bugs = [
  {
    id: "brace", base: "retry", file: "src/client.js", command: "npm test", ask: "Client needs a put method that works like post, and a remove method that sends DELETE.",
    test: ["test/client.test.js", js(`import { Client } from "../src/client.js";\n\nconst made = () => {\n  const calls = [];\n  const fetch = async (url, init) => (calls.push([init.method, url, init.body]), { status: 200, text: async () => "{}" });\n  return { calls, c: new Client({ base: "http://x.test", fetch }) };\n};\n\ntest("put sends the body", async () => {\n  const { calls, c } = made();\n  await c.put("/a", { b: 1 });\n  assert.deepEqual(calls, [["PUT", "http://x.test/a", '{"b":1}']]);\n});\n\ntest("remove sends DELETE", async () => {\n  const { calls, c } = made();\n  await c.remove("/a");\n  assert.deepEqual(calls, [["DELETE", "http://x.test/a", undefined]]);\n});\n`)],
    old: `    return this.request("POST", path, { body });\n  }`,
    now: `    return this.request("POST", path, { body });\n  }\n\n  put(path, body) {\n    return this.request("PUT", path, { body });\n\n  remove(path) {\n    return this.request("DELETE", path);\n  }`,
  },
  {
    id: "import", base: "orders", file: "src/order.js", command: "npm test", ask: "The amounts that total returns should be rounded to cents.",
    test: ["test/order.test.js", js(`import { total } from "../src/order.js";\n\ntest("cents", () => {\n  assert.deepEqual(total({ items: [{ price: 12.5, count: 4 }, { price: 1.2, count: 10 }], state: "CA" }), { subtotal: 61.4, shipping: 5, tax: 4.45, total: 70.85 });\n});\n`)],
    old: `  return {\n    subtotal: sum,\n    shipping: ship,\n    tax,\n    total: sum + ship + tax,\n  };`,
    now: `  return {\n    subtotal: round(sum),\n    shipping: round(ship),\n    tax: round(tax),\n    total: round(sum + ship + tax),\n  };`,
  },
  {
    id: "export", base: "orders", file: "src/order.js", command: "npm test", ask: "total should take 10% off the subtotal for the code TEN, using src/codes.js, and return it as discount. Tax is on what's left.",
    test: ["test/order.test.js", js(`import { total } from "../src/order.js";\n\nconst items = [{ price: 20, count: 5 }];\n\ntest("with a code", () => {\n  assert.deepEqual(total({ items, state: "NY", code: "ten" }), { subtotal: 100, discount: 10, shipping: 0, tax: 3.6, total: 93.6 });\n});\n\ntest("without a code", () => {\n  assert.equal(total({ items }).discount, 0);\n});\n`)],
    old: `export function total(order) {\n  const sum = subtotal(order.items);\n  const ship = shipping(order.items, sum);\n  const tax = sum * (RATES[order.state] || 0);\n  return {\n    subtotal: sum,\n    shipping: ship,\n    tax,\n    total: sum + ship + tax,\n  };`,
    now: `export function total(order) {\n  const sum = subtotal(order.items);\n  const code = order.code ? getCode(order.code) : null;\n  const discount = code ? (sum * code.percent) / 100 : 0;\n  const ship = shipping(order.items, sum);\n  const tax = (sum - discount) * (RATES[order.state] || 0);\n  return {\n    subtotal: sum,\n    discount,\n    shipping: ship,\n    tax,\n    total: sum - discount + ship + tax,\n  };`,
    first: { old: `const RATES`, now: `import { getCode } from "./codes.js";\n\nconst RATES` },
  },
  {
    id: "types", base: "board", file: "src/board.ts", command: "node --test test/board.test.ts", ask: "Add a search method to the board that finds tasks by a word in the title or in a tag, in any letter case.",
    test: ["test/board.test.ts", js(`import { Board } from "../src/board.ts";\n\ntest("search", () => {\n  const b = new Board();\n  b.add("Paint the fence", ["home"]);\n  b.add("Call Sam", ["work"]);\n  assert.deepEqual(b.search("WORK").map((t) => t.id), [2]);\n  assert.deepEqual(b.search("fence").map((t) => t.id), [1]);\n});\n`)],
    old: `  toJSON(): string {`,
    now: `  search(word: string): Task[] {\n    const want = word.toLowerCase();\n    return this.tasks.filter((t) => t.title.toLowerCase().includes(want) || t.tags.some((tag) => tag.toLowerCase().includes(want));\n  }\n\n  toJSON(): string {`,
  },
  {
    id: "require", base: "log", file: "log.js", command: "npm test", ask: "createLogger should take a file option and also add every line to that file, making its folder first.",
    test: ["log.test.js", `const test = require("node:test");\nconst assert = require("node:assert/strict");\nconst fs = require("node:fs");\nconst os = require("node:os");\nconst path = require("node:path");\nconst { createLogger } = require("./log.js");\n\ntest("file", () => {\n  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "log-")), "logs", "a.log");\n  const log = createLogger({ file, write() {}, now: () => new Date("2026-01-02T03:04:05Z") });\n  log.info("one");\n  log.warn("two");\n  assert.equal(fs.readFileSync(file, "utf8"), "03:04:05 INFO one\\n03:04:05 WARN two\\n");\n});\n`],
    old: `    write(line);`,
    now: `    write(line);\n    if (options.file) {\n      fs.mkdirSync(path.dirname(options.file), { recursive: true });\n      fs.appendFileSync(options.file, line + "\\n");\n    }`,
  },
  {
    id: "indent", base: "csv", file: "table.py", command: "python3 -m unittest", ask: "split_line should keep a separator that stands inside double quotes, and leave the quotes out.",
    test: ["test_table.py", py(`from table import parse\n\n\nclass TableTest(unittest.TestCase):\n    def test_quotes(self):\n        self.assertEqual(parse('a,b\\n"x,y",2\\n').rows, [["x,y", "2"]])\n        self.assertEqual(parse("a,b\\n1,2\\n").rows, [["1", "2"]])\n`)],
    old: `    cell = ""\n    for char in line:\n        if char == sep:`,
    now: `    cell = ""\n    quoted = False\n    for char in line:\n        if char == '"':\n        quoted = not quoted\n        elif char == sep and not quoted:`,
  },
  {
    id: "module", base: "report", file: "report.py", command: "python3 -m unittest", ask: "Add by_week, which adds up the hours per week. The keys are the Monday of the week, like 2026-03-02.",
    test: ["test_report.py", py(`import report\n\n\nclass ReportTest(unittest.TestCase):\n    def test_by_week(self):\n        got = report.by_week(report.read(["2026-03-02 ann 8", "2026-03-04 bo 4", "2026-03-10 bo 8.25"]))\n        self.assertEqual(got, {"2026-03-02": 12, "2026-03-09": 8.25})\n`)],
    old: `def summary(entries):`,
    now: `def by_week(entries):\n    result = {}\n    for entry in entries:\n        day = datetime.strptime(entry["day"], "%Y-%m-%d")\n        monday = (day - timedelta(days=day.weekday())).strftime("%Y-%m-%d")\n        result[monday] = result.get(monday, 0) + entry["hours"]\n    return result\n\n\ndef summary(entries):`,
  },
  {
    id: "raise", base: "stock", file: "shop/stock.py", command: "python3 -m unittest", ask: "Stock.take should raise OutOfStock from shop/errors.py when there isn't enough left, and change nothing.",
    test: ["test_stock.py", py(`from shop.errors import OutOfStock\nfrom shop.stock import Stock\n\n\nclass StockTest(unittest.TestCase):\n    def test_too_many(self):\n        s = Stock({"mug": 3})\n        with self.assertRaisesRegex(OutOfStock, "mug: wanted 4, 3 left"):\n            s.take("mug", 4)\n        self.assertEqual(s.count("mug"), 3)\n        self.assertEqual(s.take("mug", 3), 3)\n`)],
    old: `        left = self.count(name)\n`,
    now: `        left = self.count(name)\n        if n > left:\n            raise OutOfStock(name, n, left)\n`,
  },
].map((b) => {
  const check = (folder) => fs.writeFileSync(path.join(folder, b.test[0]), b.test[1]);
  const edit = ({ old, now }) => ["edit_file", { path: b.file, old, new: now }];
  return {
    ...b,
    say: `${b.ask} Then run ${b.command} to check, and don't change the tests.`,
    start: [["read_file", { path: b.file }], ...(b.first ? [edit(b.first)] : []), edit(b)],
    setup(folder) {
      fs.rmSync(folder, { recursive: true, force: true });
      fs.cpSync(path.join(from, b.base), folder, { recursive: true });
      check(folder);
    },
    check,
  };
});
