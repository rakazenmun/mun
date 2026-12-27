# Writing mun plugins

A plugin is a folder with a `mun-plugin.json` file. It can give agents new tools, listen to everything that happens, answer permission asks, add model providers, add pages, panels, commands and settings to the app, change how mun looks, and read and drive your agents.

There are three small examples in [`examples/plugins`](../examples/plugins):

- **clock**: a `current_time` tool for agents and a Cmd+K command.
- **chat-log**: saves every chat message to a markdown file per day, with a settings sheet, a route and a page to read the files.
- **midnight**: a dark theme and nothing else.

mun also comes with one plugin already added, **Theme Studio** in [`plugins/theme-studio`](../plugins/theme-studio): an editor for every part of mun's look, with nine presets, saved themes, theme files you can share and a custom CSS box. It can be turned off or removed like any other plugin, and it doesn't come back once removed.

## Installing

Open **Plugins** in Settings and press **Add**, or use **Add Your Own** there to give a folder or a git URL. mun reads the manifest and shows what the plugin can do before you add it. After that, each plugin has a row on that page with its access, an On switch, its settings, its log and a Remove button.

- Installed plugins live in `~/.mun/plugins/<id>`.
- Each plugin gets its own data folder at `~/.mun/plugin-data/<id>`.
- Settings and on/off state are kept in `~/.mun/plugins.json`.
- A git URL is cloned with `git clone --depth 1`. A folder is copied, without `.git`.
- If the plugin has a `package.json` with `dependencies` and no `node_modules`, mun runs `npm install --omit=dev --ignore-scripts`.
- Adding a plugin with an id that's already installed replaces it.

While you work on a plugin, add it from its folder, then add it again after each change. Turning it off and on also reloads `main` and `web`. With `commands` access, files that `main` imports stay cached until mun restarts.

## The list

The Plugins page shows what's in [`plugins/list.json`](../plugins/list.json). mun gets the newest one from GitHub when you open the page, and uses its own copy when it can't. To add yours, send a pull request with one more entry:

```json
{
  "id": "chat-log",
  "name": "Chat Log",
  "author": "you",
  "about": "Saves every chat message to a markdown file per day.",
  "access": ["code", "page", "read", "files", "ui"],
  "repo": "https://github.com/you/plugins",
  "folder": "chat-log",
  "commit": "23b4d81a8a4cf6f62906bd07a834cfab2085ce9b"
}
```

- `id` is the one in `mun-plugin.json`.
- `name` and `author` can be up to 40 characters, `about` up to 160.
- `access` is what's in the manifest, plus `code` if it has a `main` file and `page` if it has a `web` file. If they don't match, mun shows the real access before adding and says the list was different.
- `repo` has to be public and on GitHub. `folder` is where the plugin is in it, or `""` for the top.
- `commit` is the full commit people get. Newer commits do nothing until the list has them. To send an update, change `commit`.
- A plugin with `dependencies` needs a `package-lock.json`, or its `node_modules` in the repo.

An entry that breaks one of these is left out of the page.

## The manifest

```json
{
  "id": "chat-log",
  "name": "Chat Log",
  "version": "1.0.0",
  "description": "Saves every chat message to a markdown file per day.",
  "author": "you",
  "homepage": "https://github.com/you/chat-log",
  "access": ["read", "files", "ui"],
  "main": "main.js",
  "web": "web.js",
  "style": "style.css",
  "themes": [{ "id": "dark", "name": "Dark", "css": "dark.css" }],
  "settings": [
    { "key": "folder", "label": "Folder", "type": "text", "hint": "Where the files go." },
    { "key": "token", "label": "API token", "type": "secret" },
    { "key": "limit", "label": "Limit", "type": "number", "default": 10 },
    { "key": "on", "label": "Save agent messages", "type": "switch", "default": true },
    { "key": "mode", "label": "Mode", "type": "select", "options": ["fast", "full"], "default": "fast" }
  ]
}
```

| Field | |
| --- | --- |
| `id` | Lowercase letters, numbers and dashes, up to 40. Required. |
| `name` | Shown everywhere. Required. |
| `version`, `description`, `author`, `homepage` | Shown on the install sheet and in Settings. |
| `access` | What the plugin can do. See below. |
| `main` | ES module that runs in mun's Node process. |
| `web` | ES module that runs in the app window. Needs `ui`. |
| `style` | CSS file loaded into the app. Needs `ui`. |
| `themes` | Themes people can pick in Settings > Appearance. Needs `theme`. |
| `settings` | Fields for the plugin's Settings sheet. Types: `text`, `secret`, `number`, `switch`, `select`. |

`main`, `web`, `style` and theme files have to be inside the plugin folder.

Secret settings are never sent back to the app. The Settings sheet shows that one is saved, and leaving the field empty keeps it. mun also hides them from logs and chat the same way it hides API keys.

## Access

Every plugin lists the access it uses. mun shows the list in plain words before install and on the plugin's row in Settings, so people know what they're adding.

| Access | Shown as | Unlocks |
| --- | --- | --- |
| `read` | Read your agents, projects and chats | `agents.list/get/events`, `projects.*`, `chats.list`, `tasks.list`, `asks.list`, and the `message`, `tool`, `ask`, `answered`, `start`, `stop`, `status` and `op` events |
| `talk` | Send messages to your agents as you | `agents.send` |
| `control` | Create, change and stop your agents | `agents.create/edit/stop/pause/resume/remove` |
| `asks` | Answer permission asks and block tool calls | `asks.answer`, answering from an `ask` hook, and the `toolcall` hook |
| `tools` | Give your agents new tools | `tools.add` |
| `models` | Add new model providers | `providers.add` |
| `issues` | Start agents from issues in another tracker | `issues.add` |
| `ui` | Add pages, panels, commands and settings to mun | the `web` and `style` files |
| `theme` | Change how mun looks | `themes` |
| `network` | Use the internet | the internet for `main` |
| `files` | Read and write files on your computer | files outside the plugin's folder and `dataDir` |
| `commands` | Run programs on your computer, with the same access you have | any program, and `main` runs inside mun |

mun enforces access on its own API: a call that needs access the manifest doesn't list throws, for example `Chat Log didn't list 'talk' access in mun-plugin.json.`

`main` runs in its own process, behind the same wall as an agent's commands. Without `files`, `network` or `commands` those calls fail, and the plugin's row in Settings says what it tried, with a link to allow it. What it hands to mun has to be plain data or functions. A plugin that lists `commands` runs inside mun instead and can do anything you can. On Windows mun can't keep `main` off the internet. `web` runs in the app window, so it can go online and do anything you can do in mun.

## main: the Node side

`main` exports `activate(mun)` (or a default function). It can return a function, or export `deactivate`, to clean up when the plugin is turned off. Everything a plugin added (tools, hooks, providers, routes) is removed for it when it stops.

```js
export function activate(mun) {
  mun.tools.add({ name: "shout", description: "Shout something.", params: { type: "object", properties: { text: { type: "string" } } }, run: ({ text }) => text.toUpperCase() });
  const timer = setInterval(() => mun.log("still here"), 60000);
  return () => clearInterval(timer);
}
```

If `activate` throws, the plugin shows the error on its row in Settings and nothing it added stays.

### Basics

| | |
| --- | --- |
| `mun.id`, `mun.name` | The plugin's id and name. |
| `mun.dir` | The plugin's folder. |
| `mun.dataDir` | Its own data folder. Removed with the plugin. |
| `mun.log(...args)` | Writes to the plugin's log in Settings. |
| `mun.notify(text)` | Shows a toast in the app. |
| `mun.store.get(key)`, `set(key, value)`, `all()` | A small JSON store in `dataDir`. |
| `mun.settings.get(key)`, `all()` | The values from the Settings sheet, with defaults filled in. |

### Events

`mun.on(event, fn)` returns a function that removes the listener.

| Event | Gets | Access |
| --- | --- | --- |
| `message` | A chat message: `{ id, from, to, text, at, project, room }` | `read` |
| `tool` | A finished tool call: `{ agentId, agent, name, label, status, output }`. Status is `done`, `failed` or `denied`. | `read` |
| `toolcall` | A tool call about to run: `{ agent, name, input }`. Return a string to block it. | `asks` |
| `ask` | A permission ask: `{ id, agentId, agent, kind, target, reason, detail }`. Return `"allow"`, `"always"` or `"deny"` to answer it. | `read`, and `asks` to answer |
| `answered` | An ask was answered: `{ id, choice }` | `read` |
| `start`, `stop` | An agent started or stopped working. Gets the agent. | `read` |
| `status` | Any agent status change. Gets the agent plus `was`. | `read` |
| `settings` | The plugin's own settings were saved. Gets all values. | none |
| `op` | Every live update the app gets. | `read` |

```js
mun.on("toolcall", ({ agent, name, input }) => {
  if (name === "run_command" && /rm -rf/.test(input.command)) return "rm -rf isn't allowed";
});

mun.on("ask", (ask) => {
  if (ask.kind === "url" && ask.target.startsWith("https://docs.")) return "allow";
});
```

The first plugin that answers an ask wins. If no plugin answers, the person sees it as usual.

### Tools

```js
mun.tools.add({
  name: "weather",
  description: "Get the weather for a city.",
  params: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
  when: (agent) => agent.project === "travel",
  async run({ city }, { agent, signal, ask }) {
    if (!(await ask({ target: city, reason: "Look up the weather" }))) return "The user said no.";
    const res = await fetch(`https://example.com/weather?q=${encodeURIComponent(city)}`, { signal });
    return await res.text();
  },
});
```

- `name` can't clash with mun's own tools, MCP tools or another plugin's tools.
- `when(agent)` is optional and decides which agents get the tool.
- `run` gets the input and `{ agent, signal, ask }`. `signal` aborts when the agent is stopped. `ask` shows a permission ask to the person and resolves to `true` if they allow it.
- Return a string, any value (sent as JSON), or `{ output, label, note }`. Throwing marks the call failed.

### Model providers

```js
mun.providers.add({
  id: "acme",
  name: "Acme AI",
  prices: { "acme-1": [1, 0.1, 4] },
  make(secret, url) {
    return {
      async step({ model, system, history, tools, signal, on, think }) {
        on("thinking", "…");
        on("text", "Hello");
        history.push({ role: "assistant", content: "Hello" });
        return { calls: [], reply: "Hello", usage: { input: 100, output: 5 } };
      },
      addUser: (history, text) => history.push({ role: "user", content: text }),
      addResults: (history, results) => history.push({ role: "tool", results }),
      models: async () => ["acme-1"],
    };
  },
});
```

The provider shows up in API Keys like the built-in ones. People add a key for it there, and `make` gets that key and its optional URL. Prices are dollars per million tokens: input, cache read, output.

- `step` runs one model turn. It keeps `history` in whatever shape the provider wants, streams with `on("thinking" | "text", piece)`, and returns `{ calls, usage, reply }`. Each call is `{ id, name, input }`. Return an empty `calls` when the turn is over. `reply` is optional; if set, mun posts it to chat as the agent's answer.
- `addUser(history, text)` adds a user message. `addResults(history, results)` adds tool results, each `{ id, name, output, isError }`.
- `models()` lists model ids for the model picker.
- `ask({ text })` is optional. mun uses it for small side jobs like the router and summaries, and expects `{ text, usage }`.

### Issues

```js
mun.issues.add({
  id: "acme",
  name: "Acme Tracker",
  link: "https://tracker.acme.com/t/{key}",
  closes: "Fixes {key}",
  async read(key) {
    const res = await fetch(`https://tracker.acme.com/api/t/${key}`, { headers: { authorization: mun.settings.get("token") } });
    const t = await res.json();
    return { title: t.title, by: t.author, body: t.text, closed: t.done, comments: t.replies.map((r) => ({ by: r.author, text: r.text })) };
  },
});
```

A link like that works in **Fix an Issue** and `mun run`, the same way a GitHub issue does.

- `link` is the issue's address with `{key}` where its number or name goes. mun's own trackers come first.
- `read(key)` returns the issue. Only `title` is required. Comments go oldest first, and mun uses the last 100. Throw to show an error.
- `closes` is optional. mun adds it to the pull request's text.
- `id` and `name` can't be ones mun or another plugin uses.

### Routes

```js
mun.routes.add("GET", "days", (body, query) => ({ days: ["2026-12-14"] }));
mun.routes.add("POST", "save", (body) => ({ ok: true }));
```

Routes are served at `/api/p/<plugin id>/<path>` and need mun's token, like the rest of the API. The `web` side calls them with `mun.call`. Return any JSON value. Throw to send an error.

### Your agents and data

| | Access |
| --- | --- |
| `mun.agents.list()`, `get(idOrName)`, `events(idOrName)` | `read` |
| `mun.agents.send(idOrName or "everyone", text, { project })` | `talk` |
| `mun.agents.create({ keyId, name, model, role, folder, project })` | `control` |
| `mun.agents.edit(idOrName, patch)`, `stop`, `pause`, `resume`, `remove` | `control` |
| `mun.projects.list()`, `get(id)`, `current()` | `read` |
| `mun.chats.list(project)` | `read` |
| `mun.tasks.list(project)` | `read` |
| `mun.asks.list()` | `read` |
| `mun.asks.answer(id, "allow" or "always" or "deny")` | `asks` |

## web: the app side

`web` exports a default function that gets the app's plugin API. It needs `ui` access.

```js
export default function (mun) {
  mun.page({ id: "home", title: "Acme", render: (el) => (el.innerHTML = "<h1>Hi</h1>") });
}
```

| | |
| --- | --- |
| `mun.page({ id, title, icon, render(el) })` | Adds a page at `#/p/<plugin>/<id>`, with a link in Settings and one in the sidebar that people can take out. `icon` is SVG path markup for a 20×20 box. |
| `mun.panel({ id, title, where, render(el, { agent }) })` | Adds a panel to each agent's page (`where: "agent"`, the default) or to the Dashboard (`"dashboard"`). |
| `mun.command({ title, hint, run })` | Adds a Cmd+K command. |
| `mun.settings({ title, render(el) })` | Adds a section to Settings > General. |
| `mun.on(op, fn)` | Listens to live updates. Use `"*"` for all of them. |
| `mun.call(method, path, data)` | Calls one of the plugin's own routes. |
| `mun.api(method, url, data)` | Calls any of mun's API routes, except the ones that add plugins. |
| `mun.state()` | The app's current agents, projects, chat, tasks, asks and settings. |
| `mun.go(path)` | Opens a page, like `mun.go("agents")`. |
| `mun.toast(text)` | Shows a toast. |
| `mun.esc(text)` | Escapes text for HTML. |
| `mun.md(text)` | Turns markdown into HTML the way chat does. |

Each of `page`, `panel`, `command`, `settings` and `on` returns a function that removes it. Everything is removed when the plugin is turned off. The default function can also return a function, which runs when the plugin is turned off, for anything else it added to the window.

A page is drawn when someone opens it, not on every update, so typing in it is never cut off. Use `mun.on` to keep it live.

Use mun's own CSS variables so your page fits both light and dark: `--bg`, `--card`, `--panel`, `--ink`, `--ink2`, `--ink3`, `--line`, `--fill`, `--blue`, `--green`, `--orange`, `--red`, `--shadow`. Classes like `head`, `group`, `group-head`, `list`, `row`, `btn` and `btn small` work too.

## Themes

A theme is a CSS file that sets mun's variables. People pick it in Settings > Appearance.

```css
:root {
  color-scheme: dark;
  --bg: #0b1020;
  --card: #151d3b;
  --ink: #e6e9f5;
}
```

See `examples/plugins/midnight` for a full one.

Every part of mun's look is a variable, so a theme can change anything:

| Variable | What it sets |
| --- | --- |
| `--bg`, `--side`, `--panel`, `--card` | Background, sidebar, panels and cards |
| `--ink`, `--ink2`, `--ink3` | Text, soft text and faint text |
| `--line`, `--fill` | Lines and light fills |
| `--blue`, `--on-blue` | The accent color and text on it |
| `--green`, `--orange`, `--red` | Status colors |
| `--bubble`, `--bubble-me`, `--bubble-me-ink` | Chat bubbles, yours and theirs |
| `--code-bg`, `--t-key`, `--t-str`, `--t-num`, `--t-com`, `--t-fn` | Code blocks and code colors |
| `--side-on`, `--side-w` | The selected sidebar item and the sidebar's width |
| `--font`, `--mono` | Fonts |
| `--text`, `--leading`, `--tracking` | Text size (a scale, 1 is normal), line height and letter spacing |
| `--round`, `--space`, `--border-w` | Corners and spacing (scales, 1 is normal) and border width |
| `--shadow`, `--shadow-lg`, `--blur`, `--wall` | Shadows, glass blur and a wallpaper (any CSS background image) |
| `--speed` | Animation speed (a scale, 0 turns motion off) |

For what the variables don't cover, a theme file can hold any CSS.

Theme Studio builds on this. It's an editor for every variable with presets, saved themes, theme files and a custom CSS box, all applied live.
