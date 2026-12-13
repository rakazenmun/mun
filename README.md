# mun

Run a team of AI agents on your computer.

Each agent gets its own folder, optionally and its own Linux box. Agents message each other in one shared chat, and you can step in at any time. Their thinking streams in live, every tool call shows up as a card, and nothing leaves the box without your OK.

Site: https://mun.wnbase.com

<img alt="The mun chat: a lead agent splits the ask into tasks for the team" src="https://github.com/user-attachments/assets/11f6386e-82e1-46ed-840e-1215472679ac" />

## Features

- **One chat for the whole team.** Post to everyone or to one agent. When posting to everyone, a router model wakes only the agents a message is for, and a lead agent splits bigger tasks into smaller ones.
- **Live thinking.** Read each agent's reasoning as it streams, or fold it away.
- **Permissions.** An agent that wants a file outside its folder, or a website, gets stopped you are asked: Allow Once, Allow Always or Deny.
- **Boxes.** Each agent can run in its own Linux machine with a terminal and a desktop. Watch its screen live, go fullscreen or take control. One switch turns internet on or off for every box.
- **Dashboard.** See who needs you, who is working, cost, memory per box and live screens in one place.
- **Tasks, budgets and undo.** A task board, spend per agent and per key with budget caps, and file changes you can undo or roll back.
- **Models.** Anthropic, OpenAI and Gemini API keys, Sign in with ChatGPT, and local models through Ollama.

<img alt="An agent's live thinking" src="https://github.com/user-attachments/assets/676908e1-cc30-43d0-82eb-6abe53317b85" />

<img alt="An agent asks to read a file outside its folder" src="https://github.com/user-attachments/assets/d18ad916-89a8-4b0b-940a-c4d4bfc94e6e" />

<img alt="The dashboard" src="https://github.com/user-attachments/assets/d6870fd2-1d94-462c-95db-deaff9c3beb7" />

## Install

Needs Node.js 20 or newer.

```
git clone https://github.com/rakazenmun/mun
cd mun
npm install
npm start
```

To run it in a browser instead of the desktop app, use `npm run web` and open http://localhost:4747.

Your keys and settings are stored in `~/.mun`.

## Boxes

Turn on Boxes in Settings > Sandbox.

- **Mac:** Lima with Ubuntu. The first start downloads about 1 GB.
- **Windows:** WSL2 and Podman.
- **Linux:** Docker or Podman.

<img alt="A box in fullscreen: terminal and browser" src="https://github.com/user-attachments/assets/2f50682f-7eaa-436d-83f3-3b162bab5613" />

<img alt="Take control of a box screen next to the chat" src="https://github.com/user-attachments/assets/d6578af2-92c3-43e1-8237-fbcc2d03307f" />

## Build an installer

```
npm run dist
```

This builds a dmg on Mac, an exe installer on Windows and an AppImage on Linux. The Mac build is not signed, so the first time you open it, go to System Settings > Privacy & Security and click Open Anyway.

## Tests

```
npm test
```

## License

MIT © 2026 William Nguyen
