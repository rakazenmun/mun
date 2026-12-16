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
];
