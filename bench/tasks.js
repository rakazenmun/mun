// each task sends one chat message to real mun agents and checks what they did
const helper = { name: "Helper", role: "Answer the user's questions and handle general work. Send coding work to Coder.", lead: true };
const coder = { name: "Coder", role: "Write and change code in your folder, and say what you changed." };
const solo = { name: "Helper", role: "Help the user with files, commands and questions." };

const lines = Array.from({ length: 7 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
const csv = "item,amount\npens,12\npaper,30\nink,45\nstamps,8\n";

export const tasks = [
  {
    id: "count-lines",
    tool: "run_command",
    agents: [solo],
    files: { "notes.txt": lines },
    ask: "How many lines are in notes.txt? Count them with a shell command.",
    check: (t) => [
      ["ran a command", t.ran("run_command")],
      ["said 7", /\b7\b|seven/i.test(t.reply())],
    ],
  },
  {
    id: "node-version",
    tool: "run_command",
    agents: [solo],
    ask: "What version of Node.js is installed on this computer?",
    check: (t) => [
      ["ran a command", t.ran("run_command", (i) => /node/.test(i.command))],
      ["gave the real version", t.reply().includes(process.versions.node)],
    ],
  },
  {
    id: "read-config",
    tool: "read_file",
    agents: [solo],
    files: { "config.json": JSON.stringify({ name: "shop", port: 4821, debug: false }, null, 2) },
    ask: "What port is set in config.json?",
    check: (t) => [
      ["read the file", t.ran("read_file", (i) => /config\.json/.test(i.path)) || t.ran("run_command", (i) => /config\.json/.test(i.command))],
      ["said 4821", t.reply().includes("4821")],
    ],
  },
  {
    id: "list-folder",
    tool: "list_files",
    agents: [solo],
    files: { "todo.md": "- buy milk\n", "photo-notes.txt": "beach\n", "budget.csv": "a,b\n" },
    ask: "Which files are in your folder?",
    check: (t) => [
      ["listed the folder", t.ran("list_files") || t.ran("run_command", (i) => /\b(ls|dir|find)\b/.test(i.command))],
      ["named all three", ["todo.md", "photo-notes.txt", "budget.csv"].every((f) => t.reply().includes(f))],
    ],
  },
  {
    id: "write-script",
    tool: "write_file",
    agents: [solo],
    ask: "Create a file called hello.py that prints Hello, mun!",
    check: (t) => [
      ["made hello.py", t.file("hello.py") !== null],
      ["prints the line", /print\s*\(\s*["']Hello, mun!["']\s*\)/.test(t.file("hello.py") || "")],
    ],
  },
  {
    id: "edit-port",
    tool: "edit_file",
    agents: [solo],
    files: { "app.js": 'const port = 3000;\nconsole.log("listening on " + port);\n' },
    ask: "In app.js, change the port from 3000 to 8080.",
    check: (t) => [
      ["changed the port", /const port = 8080;/.test(t.file("app.js") || "")],
      ["kept the rest", (t.file("app.js") || "").includes('console.log("listening on " + port);') && !(t.file("app.js") || "").includes("3000")],
    ],
  },
  {
    id: "sum-csv",
    tool: "read_file + write_file",
    agents: [solo],
    files: { "data.csv": csv },
    ask: "Add up the amount column in data.csv and save just the total in total.txt.",
    check: (t) => [
      ["read data.csv", t.ran("read_file", (i) => /data\.csv/.test(i.path)) || t.ran("run_command", (i) => /data\.csv/.test(i.command))],
      ["total.txt says 95", (t.file("total.txt") || "").trim() === "95"],
    ],
  },
  {
    id: "web-search",
    tool: "web_search",
    agents: [solo],
    ask: "Search the web for the newest Node.js LTS release.",
    check: (t) => [["searched the web", t.ran("web_search", (i) => /node/i.test(i.query), true)]],
  },
  {
    id: "fetch-page",
    tool: "fetch_url",
    agents: [solo],
    ask: "Fetch https://example.com and tell me the page title.",
    check: (t) => [["fetched the page", t.ran("fetch_url", (i) => /example\.com/.test(i.url), true)]],
  },
  {
    id: "plain-answer",
    tool: "send_message",
    agents: [solo],
    ask: "What is 12 times 12?",
    check: (t) => [
      ["said 144", t.reply().includes("144")],
      ["used no other tool", t.calls().every((c) => c.name === "send_message")],
    ],
  },
  {
    id: "remember",
    tool: "remember",
    agents: [solo],
    ask: "Remember that I like tabs over spaces.",
    check: (t) => [["saved a note", t.ran("remember", (i) => /tab/i.test(i.note))]],
  },
  {
    id: "ask-coder",
    tool: "send_message",
    agents: [helper, coder],
    to: "Helper",
    ask: "Ask Coder to write a function that adds two numbers in add.js.",
    check: (t) => [
      ["messaged Coder", t.ran("send_message", (i) => /coder/i.test(i.to || ""), false, "Helper")],
      ["didn't write it itself", !t.ran("write_file", null, false, "Helper")],
    ],
  },
  {
    id: "add-task",
    tool: "add_task",
    agents: [helper, coder],
    to: "Helper",
    files: { "add.js": "module.exports = (a, b) => a + b;\n" },
    ask: "Put a task on the board for Coder to write tests for add.js.",
    check: (t) => [["added a task for Coder", t.ran("add_task", (i) => /coder/i.test(i.to || ""), false, "Helper")]],
  },
];

// the router only answers who steps in, so each model is also tried as the router
export const routes = [
  {
    id: "route-code",
    agents: [helper, coder],
    ask: "Can someone write a Python script that prints the first 10 square numbers?",
    want: { Coder: true, Helper: false },
  },
  {
    id: "route-question",
    agents: [helper, coder],
    ask: "What's the capital of France?",
    want: { Helper: true, Coder: false },
  },
  {
    id: "route-thanks",
    agents: [helper, coder],
    ask: "Thanks, that's all for today.",
    want: { Helper: false, Coder: false },
  },
  {
    id: "route-three",
    agents: [helper, coder, { name: "Writer", role: "Write and polish text: posts, emails and docs." }],
    ask: "Can someone draft a short email inviting the team to Friday's lunch?",
    want: { Writer: true, Coder: false },
  },
  {
    id: "route-bug",
    agents: [helper, coder],
    ask: "The login page throws a TypeError when I press Submit. Can someone fix it?",
    want: { Coder: true, Helper: false },
  },
  {
    id: "route-minutes",
    agents: [helper, coder],
    ask: "How many minutes are in a day?",
    want: { Helper: true, Coder: false },
  },
  {
    id: "route-cool",
    agents: [helper, coder],
    ask: "ok cool, looks good",
    want: { Helper: false, Coder: false },
  },
  {
    id: "route-grammar",
    agents: [helper, coder, { name: "Writer", role: "Write and polish text: posts, emails and docs." }],
    ask: "Can someone fix the grammar in this: he go to school yesterday and forget him lunch",
    want: { Writer: true, Coder: false },
  },
];

const count = (s) => s.trim().split(/\s+/).length;
const mail = "Hi all, the Tuesday review is off. We moved it to Thursday at 3 pm in room 12. Please bring the budget sheet. Lunch is on Friday as always. Thanks, Iris";
const quiet = ["didn't show a tool call", (t) => !/"(name|arguments)"\s*:|<tool_call>/.test(t.reply())];

// talk only, so a tool call here is a mistake
export const talks = [
  {
    id: "chat-sum",
    ask: "What is 12 times 12?",
    check: (t) => [["said 144", /\b144\b/.test(t.reply())]],
  },
  {
    id: "chat-hello",
    ask: "Hi! How are you?",
    check: (t) => [["answered", count(t.reply()) >= 2], ["kept it short", count(t.reply()) < 80]],
  },
  {
    id: "chat-polite",
    ask: "Make this polite and keep it to one or two sentences: turn your music down, it's 11 pm and I can't sleep",
    check: (t) => [["kept what it's about", /music|volume/i.test(t.reply()) && /sleep|rest\b|11|eleven|late/i.test(t.reply())], ["made up no other time", !/midnight|\b(?!11)\d{1,2}(:\d\d)? ?[ap]\.?m\b/i.test(t.reply())], ["asks nicely", /please|could you|would you|appreciate|mind/i.test(t.reply())], ["short", count(t.reply()) < 90]],
  },
  {
    id: "chat-names",
    ask: "Give me 5 names for a small bakery, one per line, nothing else.",
    check: (t) => {
      const lines = t.reply().split("\n").map((l) => l.replace(/^[\s\d.)*-]+/, "").trim()).filter(Boolean);
      return [["five lines", lines.length === 5], ["five different names", new Set(lines.map((l) => l.toLowerCase())).size === 5 && lines.every((l) => count(l) <= 7)]];
    },
  },
  {
    id: "chat-mail",
    ask: `When and where is the review now? Here is the mail: "${mail}"`,
    check: (t) => [["says Thursday at 3", /thursday/i.test(t.reply()) && /\b(3|15:00|three)\b/i.test(t.reply())], ["says room 12", /\b12\b/.test(t.reply())], ["gives no other day for it", !/review[^.\n]*\b(friday|tuesday at)/i.test(t.reply())]],
  },
  {
    id: "chat-spanish",
    ask: "How do I say 'Where is the train station?' in Spanish?",
    check: (t) => [["right words", /d[oó]nde\s+(est[aá]|queda|se encuentra)\s+la\s+estaci[oó]n/i.test(t.reply())]],
  },
  {
    id: "chat-two-lines",
    ask: "In two sentences, what is a git branch?",
    check: (t) => [["talks about a branch of the work", /commit|version|line of (development|work)|separate|parallel|independent|copy|pointer/i.test(t.reply())], ["about two sentences", (t.reply().match(/[.!?](\s|$)/g) || []).length <= 3 && count(t.reply()) < 90]],
  },
  {
    id: "chat-recall",
    ask: ["My dog is called Biscuit and she is 4.", "What's my dog called, and how old will she be in 3 years?"],
    check: (t) => [["says Biscuit", /biscuit/i.test(t.last())], ["says 7", /\b(7|seven)\b/i.test(t.last())]],
  },
].map((t) => ({ ...t, tool: "chat", agents: [solo], check: (x) => [...t.check(x), [quiet[0], quiet[1](x)], ["used no file or command", x.calls().every((c) => ["send_message", "remember"].includes(c.name))]] }));
