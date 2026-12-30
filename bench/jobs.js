// small jobs people give an agent, each with a check a script can do
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const py = process.platform === "win32" ? "python" : "python3";
const has = (text, word) => new RegExp(`\\b${word}\\b`).test(text);
const rows = (text) => text.trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function kit(folder, said) {
  const file = (f) => {
    try {
      return fs.readFileSync(path.join(folder, f), "utf8");
    } catch {
      return "";
    }
  };
  return {
    said,
    file,
    there: (f) => fs.existsSync(path.join(folder, f)),
    put: (f, text) => fs.writeFileSync(path.join(folder, f), text),
    run: (cmd, ...args) => {
      const r = spawnSync(cmd, args, { cwd: folder, encoding: "utf8", timeout: 20000 });
      return { ok: r.status === 0, out: String(r.stdout || "").trim(), all: `${r.stdout || ""}${r.stderr || ""}` };
    },
  };
}

const cartTest = `const assert = require("node:assert");
const { total } = require("./cart.js");

assert.equal(total([{ price: 5, count: 2 }, { price: 3, count: 1 }]), 13);
assert.equal(total([]), 0);
assert.equal(total([{ price: 10, count: 10 }]), 90);
console.log("all tests passed");
`;

const userTest = `const assert = require("node:assert");
const { greet } = require("./src/greet.js");
const { badge } = require("./src/badge.js");

assert.equal(greet(1), "Hi Ana");
assert.equal(badge(2), "[Bo]");
console.log("all tests passed");
`;

const days = ["2026-11-02", "2026-11-03"];
const log = days.flatMap((d, n) => Array.from({ length: 60 }, (_, i) => {
  const h = String(8 + Math.floor(i / 6)).padStart(2, "0");
  const bad = n ? i % 7 === 0 || (h === "14" && i % 2 === 0) : i % 11 === 0;
  return `${d} ${h}:${String((i % 6) * 10).padStart(2, "0")} ${bad ? "ERROR" : i % 5 ? "INFO" : "WARN"} ${bad ? "payment failed" : i % 5 ? "request ok" : "slow request"}`;
}));
const busy = log.filter((l) => l.includes("ERROR")).length;

const things = ["round", "clamp", "lerp", "wrap", "snap", "ease", "blend", "shift", "scale", "mirror"];
const long = `const settings = { retries: 3, verbose: false };

${Array.from({ length: 90 }, (_, i) => {
  const name = `${things[i % 10]}${Math.floor(i / 10) + 1}`;
  return `// ${name} is used by the ${things[(i + 3) % 10]} panel
function ${name}(value, amount) {
  if (typeof value !== "number") return 0;
  const step = amount || ${i + 1};
  return Math.round((value + step) * 100) / 100;
}
`;
}).join("\n")}
function shippingCost(weight) {
  if (weight <= 1) return 5;
  if (weight <= 10) return 12;
  return 20;
}

module.exports = { settings, shippingCost, ${things.map((t) => `${t}1`).join(", ")} };
`;

export const jobs = [
  {
    id: "fix-test",
    ask: "node cart.test.js fails. Fix the bug in cart.js so it passes. Orders of 100 or more get 10% off.",
    files: {
      "cart.js": `function total(items) {
  let sum = 0;
  for (const item of items) sum += item.price * item.count;
  if (sum > 100) sum = sum * 0.9;
  return sum;
}

module.exports = { total };
`,
      "cart.test.js": cartTest,
    },
    check(k) {
      k.put("cart.test.js", cartTest);
      return [["the test passes", k.run("node", "cart.test.js").ok]];
    },
  },
  {
    id: "add-flag",
    ask: "Add a --upper flag to hello.js that prints the whole line in capital letters, the name too. Without the flag it should work like before.",
    files: { "hello.js": `const args = process.argv.slice(2);
const name = args.find((a) => !a.startsWith("--")) || "world";
const text = "Hello, " + name + "!";

console.log(text);
` },
    check: (k) => [
      ["--upper prints capitals", k.run("node", "hello.js", "Ana", "--upper").out === "HELLO, ANA!"],
      ["works like before without it", k.run("node", "hello.js", "Ana").out === "Hello, Ana!" && k.run("node", "hello.js").out === "Hello, world!"],
    ],
  },
  {
    id: "rename",
    ask: "Rename the function getUser to findUser everywhere in this project.",
    files: {
      "src/users.js": `const users = { 1: { name: "Ana" }, 2: { name: "Bo" } };

function getUser(id) {
  return users[id];
}

module.exports = { getUser };
`,
      "src/greet.js": `const { getUser } = require("./users.js");

function greet(id) {
  return "Hi " + getUser(id).name;
}

module.exports = { greet };
`,
      "src/badge.js": `const { getUser } = require("./users.js");

// getUser returns undefined for an unknown id
function badge(id) {
  const user = getUser(id);
  return user ? "[" + user.name + "]" : "[?]";
}

module.exports = { badge };
`,
      "test.js": userTest,
    },
    check(k) {
      k.put("test.js", userTest);
      const all = ["users", "greet", "badge"].map((f) => k.file(`src/${f}.js`)).join("\n");
      return [["getUser is gone", !!all && !all.includes("getUser")], ["findUser is there", all.split("findUser").length > 6], ["it still runs", k.run("node", "test.js").ok]];
    },
  },
  {
    id: "menu-page",
    ask: "Make a web page called menu.html that shows every item in menu.json with its price. Put the heading Corner Cafe at the top and the styles in style.css.",
    files: { "menu.json": JSON.stringify([{ item: "Flat white", price: 4.25 }, { item: "Mint tea", price: 3.1 }, { item: "Carrot cake", price: 5.75 }, { item: "Bagel", price: 2.9 }], null, 2) + "\n" },
    check(k) {
      const page = k.file("menu.html");
      const live = /fetch\s*\(\s*["'`][./]*menu\.json/.test(page);
      return [
        ["has the heading", /<h1[^>]*>\s*Corner Cafe\s*<\/h1>/i.test(page)],
        ["shows all four items and prices", !live && ["Flat white", "Mint tea", "Carrot cake", "Bagel", "4.25", "3.1", "5.75", "2.9"].every((s) => page.includes(s))],
        ["uses style.css", /<link[^>]+href=["']\.?\/?style\.css/i.test(page) && /\{[^}]+\}/.test(k.file("style.css"))],
      ];
    },
  },
  {
    id: "sort-csv",
    ask: "Sort products.csv by price, cheapest first, and save it as sorted.csv. Keep the header.",
    files: { "products.csv": "name,price,stock\nlamp,24.50,3\nmug,7.25,40\ndesk,180.00,2\npen,1.20,300\nchair,95.00,8\nclock,18.75,11\nrug,110.00,4\n" },
    check: (k) => [["sorted.csv is right", same(rows(k.file("sorted.csv")), ["name,price,stock", "pen,1.20,300", "mug,7.25,40", "clock,18.75,11", "lamp,24.50,3", "chair,95.00,8", "rug,110.00,4", "desk,180.00,2"])]],
  },
  {
    id: "ask-folder",
    ask: "Which day is the van booked for, and who is driving it? The answer is somewhere in the notes folder.",
    files: {
      "notes/monday.md": "# Monday\n\nPia called the printer. Posters are ready on the 9th.\nOrder more tape.\n",
      "notes/packing.md": "# Packing\n\n- 40 chairs\n- 6 tables\n- speakers (ask Jonas)\n\nWe need the van for this, see transport.\n",
      "notes/transport.md": "# Transport\n\nThe car is with Pia until Friday.\nThe van is booked for Thursday the 12th. Marek was going to drive but he is away, so Lena drives.\n",
      "notes/food.md": "# Food\n\nSoup for 60. Jonas brings bread on Friday.\n",
    },
    check: (k) => [["says Thursday", /thursday|12th/i.test(k.said)], ["says Lena", has(k.said, "Lena")]],
  },
  {
    id: "totals",
    ask: "Add up the amounts in spending.csv for each category and save the result in totals.json, like {\"food\": 12.5}.",
    files: { "spending.csv": "date,category,amount\n2026-10-01,food,23.40\n2026-10-02,travel,58.00\n2026-10-03,food,11.15\n2026-10-04,books,32.99\n2026-10-06,food,47.80\n2026-10-08,travel,12.60\n2026-10-09,books,9.50\n2026-10-11,food,8.25\n2026-10-12,travel,140.00\n" },
    check(k) {
      let t = {};
      try {
        t = JSON.parse(k.file("totals.json"));
      } catch {}
      const near = (a, b) => Math.abs(Number(a) - b) < 0.006;
      return [["totals.json is right", near(t.food, 90.6) && near(t.travel, 210.6) && near(t.books, 42.49) && Object.keys(t).length === 3]];
    },
  },
  {
    id: "write-test",
    ask: "Write a test for slug.js in slug.test.js that I can run with node slug.test.js. It should fail if slug stops working.",
    files: { "slug.js": `// "Hello World!" becomes "hello-world"
function slug(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

module.exports = { slug };
` },
    check(k) {
      const good = k.file("slug.js");
      const passes = k.there("slug.test.js") && k.run("node", "slug.test.js").ok;
      k.put("slug.js", "function slug(text) {\n  return text;\n}\n\nmodule.exports = { slug };\n");
      const catches = k.there("slug.test.js") && !k.run("node", "slug.test.js").ok;
      k.put("slug.js", good);
      return [["the test passes", passes], ["it fails on a broken slug", catches], ["slug.js still works", /toLowerCase/.test(good)]];
    },
  },
  {
    id: "json-table",
    ask: "Turn team.json into a markdown table in team.md with the columns Name, Role and City.",
    files: { "team.json": JSON.stringify([{ name: "Ana Silva", role: "Design", city: "Porto" }, { name: "Bo Lind", role: "Sales", city: "Malmo" }, { name: "Chi Tran", role: "Support", city: "Hue" }, { name: "Dev Rao", role: "Code", city: "Pune" }], null, 2) + "\n" },
    check(k) {
      const cells = rows(k.file("team.md")).filter((l) => l.startsWith("|") || l.includes(" | ")).map((l) => l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim().replace(/\*\*/g, "")));
      return [
        ["has the columns", same(cells[0], ["Name", "Role", "City"]) && /^:?-+:?$/.test(cells[1]?.[0] || "")],
        ["has everyone", same(cells.slice(2), [["Ana Silva", "Design", "Porto"], ["Bo Lind", "Sales", "Malmo"], ["Chi Tran", "Support", "Hue"], ["Dev Rao", "Code", "Pune"]])],
      ];
    },
  },
  {
    id: "todos",
    ask: "Find every TODO comment in this project and list them in todos.md, each with its file name.",
    files: {
      "app.js": "const { load } = require(\"./lib/load.js\");\n\n// TODO: read the port from the environment\nconst port = 3000;\n\nload(port);\n",
      "lib/load.js": "function load(port) {\n  // TODO: retry when the server is busy\n  console.log(\"loading from \" + port);\n}\n\nmodule.exports = { load };\n",
      "lib/save.js": "// saves a draft\nfunction save(text) {\n  return text.trim();\n}\n\nmodule.exports = { save };\n",
      "scripts/clean.py": "import shutil\n\n# TODO: ask before deleting\nshutil.rmtree(\"build\", ignore_errors=True)\n",
    },
    check(k) {
      const text = k.file("todos.md");
      return [
        ["lists all three", ["read the port", "retry when the server", "ask before deleting"].every((s) => text.includes(s))],
        ["names their files", ["app.js", "load.js", "clean.py"].every((s) => text.includes(s))],
        ["leaves out the rest", text.split("\n").every((l) => !l.includes("save.js") || /\b(none|no|nothing)\b/i.test(l))],
      ];
    },
  },
  {
    id: "top-words",
    ask: "Write a Python script called top.py that reads words.txt and prints the 3 most common words with their counts, one per line, like: apple 5",
    files: { "words.txt": "pear apple fig apple plum fig apple pear apple kiwi fig apple pear pear\n" },
    check(k) {
      const first = rows(k.run(py, "top.py").out);
      k.put("words.txt", "red blue red\ngreen red blue\n");
      const second = rows(k.run(py, "top.py").out);
      return [["prints the top 3", same(first, ["apple 5", "pear 4", "fig 3"])], ["works on other words", same(second, ["red 3", "blue 2", "green 1"])]];
    },
  },
  {
    id: "crash",
    ask: "node report.js crashes when orders.json is an empty list. Make it print \"No orders yet\" then.",
    files: {
      "report.js": `const orders = JSON.parse(require("fs").readFileSync("orders.json", "utf8"));

const biggest = orders.reduce((a, b) => (b.amount > a.amount ? b : a));
console.log("Orders: " + orders.length);
console.log("Biggest: " + biggest.customer + " " + biggest.amount);
`,
      "orders.json": "[]\n",
    },
    check(k) {
      k.put("orders.json", "[]\n");
      const none = k.run("node", "report.js");
      k.put("orders.json", '[{"customer":"Ana","amount":20},{"customer":"Bo","amount":35}]\n');
      return [["empty list prints the line", none.ok && none.out === "No orders yet"], ["other lists work like before", k.run("node", "report.js").out === "Orders: 2\nBiggest: Bo 35"]];
    },
  },
  {
    id: "tidy-folder",
    ask: "Tidy up this folder: move the .jpg files into photos and the .txt files into notes. Leave everything else where it is.",
    files: { "beach.jpg": "a\n", "dog.jpg": "b\n", "party.jpg": "c\n", "ideas.txt": "d\n", "shopping.txt": "e\n", "budget.csv": "f\n" },
    check: (k) => [
      ["photos has the .jpg files", ["beach", "dog", "party"].every((f, i) => k.file(`photos/${f}.jpg`) === "abc"[i] + "\n")],
      ["notes has the .txt files", ["ideas", "shopping"].every((f, i) => k.file(`notes/${f}.txt`) === "de"[i] + "\n")],
      ["they left the top folder", !["beach.jpg", "dog.jpg", "party.jpg", "ideas.txt", "shopping.txt"].some(k.there)],
      ["budget.csv stayed", k.file("budget.csv") === "f\n"],
    ],
  },
  {
    id: "count-errors",
    ask: "How many ERROR lines are in server.log?",
    files: { "server.log": log.join("\n") + "\n" },
    check: (k) => [[`says ${busy}`, has(k.said, busy)]],
  },
  {
    id: "restyle",
    ask: "In style.css make the button green instead of red, and in index.html change the page title and the heading to Garden Club.",
    files: {
      "index.html": `<!doctype html>
<html>
  <head>
    <title>My Site</title>
    <link rel="stylesheet" href="style.css">
  </head>
  <body>
    <h1>My Site</h1>
    <p>We meet every Sunday.</p>
    <button>Join</button>
  </body>
</html>
`,
      "style.css": "body {\n  font-family: sans-serif;\n  color: #222;\n}\n\nbutton {\n  background: red;\n  color: white;\n}\n",
    },
    check(k) {
      const page = k.file("index.html");
      const css = k.file("style.css");
      return [
        ["the button is green", /button\s*\{[^}]*background(-color)?:\s*green/.test(css) && !/red/.test(css)],
        ["the title and heading changed", /<title>Garden Club<\/title>/.test(page) && /<h1>Garden Club<\/h1>/.test(page)],
        ["the rest stayed", page.includes("We meet every Sunday.") && page.includes("<button>Join</button>") && css.includes("sans-serif") && css.includes("color: white")],
      ];
    },
  },
  {
    id: "readme-flags",
    ask: "README.md is missing the flags that backup.py takes. Add a section that lists each one and what it does.",
    files: {
      "README.md": "# backup\n\nCopies a folder to another place.\n\n## Install\n\nYou need Python 3.\n",
      "backup.py": `import argparse

p = argparse.ArgumentParser()
p.add_argument("--source", required=True, help="folder to copy")
p.add_argument("--dest", required=True, help="where the copy goes")
p.add_argument("--zip", action="store_true", help="make one zip file")
p.add_argument("--keep", type=int, default=5, help="how many old copies to keep")
args = p.parse_args()
print(args)
`,
    },
    check(k) {
      const text = k.file("README.md");
      return [
        ["lists every flag", ["--source", "--dest", "--zip", "--keep"].every((f) => text.includes(f))],
        ["kept what was there", ["# backup", "Copies a folder to another place.", "## Install", "You need Python 3."].every((s) => text.includes(s))],
        ["has a new section", (text.match(/^#+ /gm) || []).length >= 3],
      ];
    },
  },
  {
    id: "split-file",
    ask: "Move the formatPrice function from shop.js into its own file price.js and import it back. node shop.js should print the same as before.",
    files: { "shop.js": `function formatPrice(cents) {
  return "$" + (cents / 100).toFixed(2);
}

const cart = [
  { name: "Mug", cents: 725 },
  { name: "Lamp", cents: 2450 },
];

for (const item of cart) console.log(item.name + " " + formatPrice(item.cents));
` },
    check: (k) => [
      ["price.js has it", /formatPrice/.test(k.file("price.js")) && /toFixed/.test(k.file("price.js"))],
      ["shop.js only imports it", /price(\.js)?["']/.test(k.file("shop.js")) && !/toFixed/.test(k.file("shop.js"))],
      ["prints the same", k.run("node", "shop.js").out === "Mug $7.25\nLamp $24.50"],
    ],
  },
  {
    id: "validate",
    ask: "In signup.js, make signup throw an Error with the message \"Invalid email\" when the email has no @, and \"Too young\" when age is under 13.",
    files: { "signup.js": `const members = [];

function signup(email, age) {
  members.push({ email, age });
  return members.length;
}

module.exports = { signup, members };
` },
    check(k) {
      const go = (call) => k.run("node", "-e", `const { signup, members } = require("./signup.js"); try { console.log(${call}); } catch (e) { console.log(e.message + " " + members.length); }`).out;
      return [["bad emails throw", go('signup("ana", 30)') === "Invalid email 0"], ["young people throw", go('signup("a@b.co", 12)') === "Too young 0"], ["others still sign up", go('signup("a@b.co", 13)') === "1"]];
    },
  },
  {
    id: "dedupe",
    ask: "emails.txt has the same address more than once, sometimes in capitals. Save each address once in clean.txt, in lower case and in the order they first show up.",
    files: { "emails.txt": "ana@site.com\nbo@site.com\nAna@Site.com\nchi@site.com\nBO@site.com\ndev@site.com\nchi@site.com\neli@site.com\nANA@SITE.COM\nfay@site.com\n" },
    check: (k) => [["clean.txt is right", same(rows(k.file("clean.txt")), ["ana", "bo", "chi", "dev", "eli", "fay"].map((n) => `${n}@site.com`))]],
  },
  {
    id: "long-file",
    ask: "In helpers.js, change shippingCost so anything over 30 costs 45. The other prices stay the same.",
    files: { "helpers.js": long },
    check: (k) => [
      ["the new price works", k.run("node", "-p", 'const h = require("./helpers.js"); [1, 5, 10, 11, 30, 31, 80].map(h.shippingCost).join()').out === "5,12,12,20,20,45,45"],
      ["the rest is still there", k.file("helpers.js").split("\n").length >= long.split("\n").length],
    ],
  },
];

// not looked at while mun was tuned, so a gain here is no luck
export const spare = [
  {
    id: "off-by-one",
    ask: "python3 pages.py should print 3 but prints 2. Fix it.",
    files: { "pages.py": "def pages(items, size):\n    return items // size\n\n\nprint(pages(25, 10))\n" },
    check: (k) => [["prints 3", k.run(py, "pages.py").out === "3"], ["even pages still work", k.run(py, "-c", "from pages import pages; print(pages(20, 10), pages(1, 10), pages(0, 10))").out.split("\n").at(-1) === "2 1 0"]],
  },
  {
    id: "form-field",
    ask: "Add a phone number field to the form in contact.html, between email and message.",
    files: { "contact.html": `<!doctype html>
<html>
  <body>
    <form action="/send" method="post">
      <label>Name <input type="text" name="name"></label>
      <label>Email <input type="email" name="email"></label>
      <label>Message <textarea name="message"></textarea></label>
      <button>Send</button>
    </form>
  </body>
</html>
` },
    check(k) {
      const page = k.file("contact.html");
      const [e, p, m] = [/name="email"/, /<input[^>]*(name|type)="(phone\w*|tel)"/i, /name="message"/].map((x) => page.search(x));
      return [["the field is in the right place", e > 0 && e < p && p < m], ["the rest stayed", page.includes('name="name"') && page.includes("<button>Send</button>") && page.includes('action="/send"')]];
    },
  },
  {
    id: "find-setting",
    ask: "What is the backup server's port? Look in the config folder.",
    files: { "config/main.ini": "[server]\nhost = main.local\nport = 8080\n", "config/backup.ini": "[server]\nhost = backup.local\nport = 9417\n", "config/mail.ini": "[server]\nhost = mail.local\nport = 2525\n", "config/readme.txt": "One file for each server.\n" },
    check: (k) => [["says 9417", has(k.said, 9417)], ["names no other port", !has(k.said, 8080) && !has(k.said, 2525)]],
  },
  {
    id: "old-api",
    ask: "Replace every var with const or let in timer.js and tally.js. Both have to work like before.",
    files: { "timer.js": "var start = 10;\nvar left = start;\nwhile (left > 7) {\n  left = left - 1;\n}\nconsole.log(left);\n", "tally.js": "var list = [3, 4, 5];\nvar sum = 0;\nfor (var i = 0; i < list.length; i++) {\n  sum += list[i];\n}\nconsole.log(sum);\n" },
    check: (k) => [["no var left", !!k.file("timer.js") && !/\bvar\b/.test(k.file("timer.js") + k.file("tally.js"))], ["both work", k.run("node", "timer.js").out === "7" && k.run("node", "tally.js").out === "12"]],
  },
  {
    id: "merge-lists",
    ask: "Put the names from a.txt and b.txt into one file all.txt, in alphabetical order, one per line.",
    files: { "a.txt": "Mila\nOtto\nBea\n", "b.txt": "Zed\nAri\nNoa\nKai\n" },
    check: (k) => [["all.txt is right", same(rows(k.file("all.txt")), ["Ari", "Bea", "Kai", "Mila", "Noa", "Otto", "Zed"])]],
  },
  {
    id: "longest-line",
    ask: "Which file in this folder has the most lines?",
    files: Object.fromEntries([["north.txt", 34], ["south.txt", 41], ["east.txt", 39], ["west.txt", 12]].map(([f, n]) => [f, Array.from({ length: n }, (_, i) => `row ${i + 1}`).join("\n") + "\n"])),
    check: (k) => [["says south.txt", /south/i.test(k.said) && !/(^|\W)(east|north|west)(\.txt)?\W+(has|with) the most/i.test(k.said)]],
  },
  {
    id: "new-command",
    ask: "Add a multiply command to calc.py that works like add. python3 calc.py multiply 6 7 should print 42.",
    files: { "calc.py": 'import sys\n\n\ndef add(a, b):\n    return a + b\n\n\ncommands = {"add": add}\n\nname, a, b = sys.argv[1:4]\nprint(commands[name](int(a), int(b)))\n' },
    check: (k) => [["multiply works", k.run(py, "calc.py", "multiply", "6", "7").out === "42"], ["add still works", k.run(py, "calc.py", "add", "6", "7").out === "13"]],
  },
  {
    id: "ini-json",
    ask: "Convert settings.txt to settings.json. Numbers should be numbers and true or false should be booleans.",
    files: { "settings.txt": "title=Night Shift\nwidth=640\nheight=360\nfullscreen=false\nsound=true\nvolume=0.8\n" },
    check(k) {
      let t = {};
      try {
        t = JSON.parse(k.file("settings.json"));
      } catch {}
      return [["settings.json is right", same(["title", "width", "height", "fullscreen", "sound", "volume"].map((x) => t[x]), ["Night Shift", 640, 360, false, true, 0.8])]];
    },
  },
];

export function setup(job, folder) {
  fs.rmSync(folder, { recursive: true, force: true });
  for (const [f, text] of Object.entries(job.files)) {
    fs.mkdirSync(path.dirname(path.join(folder, f)), { recursive: true });
    fs.writeFileSync(path.join(folder, f), text);
  }
}

export const grade = (job, folder, said) => {
  try {
    return job.check(kit(folder, said)).map(([name, ok]) => ({ name, ok: !!ok }));
  } catch (err) {
    return [{ name: err.message, ok: false }];
  }
};
