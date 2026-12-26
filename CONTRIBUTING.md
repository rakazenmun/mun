# Contributing to mun

Thanks for wanting to help. Bug reports, fixes, docs and plugins are all welcome.

## Reporting a bug

Look through the open issues first. If yours isn't there, open a new one with:

- your mun version and your system
- which model you used, and if boxes were on or off
- what you did, what happened and what you expected

The Report a Problem button in mun fills most of this in for you. Check that there are no keys or private files in it.

Security bugs don't go in issues. See [SECURITY.md](SECURITY.md).

## Suggesting a feature

Open an issue and say what you're trying to do. For anything big, please wait for an answer before you build it, so you don't waste your time.

## Setting up

You need Git and Node.js 20.19 or newer.

```
git clone https://github.com/rakazenmun/mun
cd mun
npm install
npm start
```

`npm run web` runs mun in your browser. Open the link it prints.

Your real keys and chats are in `~/.mun`. Back that folder up if you're testing something risky.

## Where things are

| Folder | What's in it |
| --- | --- |
| `src` | agents, tools, asks, git, models and the server |
| `web` | everything you see in the window |
| `desktop` | the Electron app |
| `bin` | the `mun` command |
| `plugins`, `teams` | the ones that come with mun |
| `test` | all the tests |

Want to write a plugin? Read [docs/plugins.md](docs/plugins.md).

## Tests

```
npm test
```

runs the unit tests. To run one file:

```
node --test test/diff.test.js
```

If you changed something in the window, run this too. It opens the real app and clicks through it, so it takes a while:

```
npm run test:app
```

## Sending a pull request

1. Fork the repo and make a branch.
2. Keep it to one fix or one feature.
3. Add a test. For a bug, it should fail without your fix.
4. Run the tests.
5. Open the pull request and say what changed and why. Add a screenshot if it changes how something looks.

GitHub runs the tests on Mac, Windows and Linux. If one fails and you don't know why, just ask in the pull request.

Commit messages follow conventional commits:

```
feat(chat): add a button to copy a message
fix(undo): keep a file you changed yourself
docs(plugins): explain what each access opens
```

You can use AI to write code. Read it and test it yourself before you send it.

## License

mun is MIT licensed, and so is anything you send in.
