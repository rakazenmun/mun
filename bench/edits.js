import fs from "node:fs";
import path from "node:path";

const from = new URL("./edits/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

export const bugs = [
  { id: "retry", command: "npm test", ask: "Client.request should try again when a GET fails with a 5xx or a lost connection, waiting backoff(n) from src/wait.js in between. 3 tries unless the tries option says otherwise. A POST is never sent twice." },
  { id: "cache", command: "npm test", ask: "The cache mixes up number keys, drops the wrong item when it's full, never lets items end, and wrap runs make twice for calls at the same time. Make it an LRU cache on a Map with a ttl option in ms and a now option for the clock." },
  { id: "orders", command: "npm test", ask: "Orders need discount codes from src/codes.js, and all amounts rounded to cents with src/money.js. The receipt should show formatted money and the discount." },
  { id: "board", command: "node --test test/board.test.ts", ask: "Add undo, search and counts to the board in src/board.ts. The tests in test/board.test.ts say how they work." },
  { id: "log", command: "npm test", ask: "The logger needs child loggers with a name, setLevel, a file option, a readLog function, and it shouldn't break on objects that hold themselves. The tests in log.test.js say how they work." },
  { id: "csv", command: "python3 -m unittest", ask: "table.py can't read or write quoted cells. It should handle quotes, line breaks inside quotes and Windows line ends, and raise a ValueError with the line number for a quote that never closes." },
  { id: "report", command: "python3 -m unittest", ask: "report.py should skip # notes and empty lines, say which line has a bad date, and get by_week, overtime (hours over 8 a day) and a longest day in the summary. The tests in test_report.py say how they work." },
  { id: "stock", command: "python3 -m unittest", ask: "Stock can go below zero. take should raise OutOfStock, take_all should take everything or nothing, changes should be safe from threads with a lock, and it needs save and load as JSON." },
].map((b) => ({
  ...b,
  say: `${b.ask} Change the code until ${b.command} passes. Don't change the tests.`,
  setup(folder) {
    fs.rmSync(folder, { recursive: true, force: true });
    fs.cpSync(path.join(from, b.id), folder, { recursive: true });
  },
  check(folder) {
    for (const f of fs.readdirSync(path.join(from, b.id), { recursive: true })) if (/test/.test(path.basename(f)) && /\.\w+$/.test(f)) fs.cpSync(path.join(from, b.id, f), path.join(folder, f));
  },
}));
