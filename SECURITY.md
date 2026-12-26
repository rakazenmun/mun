# Security policy

mun lets AI agents run commands on your computer, so security bugs matter a lot here. Thanks for helping.

## Supported versions

| Version | Gets security fixes |
| --- | --- |
| Newest release | Yes |
| Anything older | No |

## Reporting a vulnerability

Please don't open a public issue for a security bug.

1. Open the Security and quality tab of this repo.
2. Click Report a vulnerability.
3. Fill in the form and send it. It stays private until a fix is out.

Please include:

- your mun version and your system (Mac, Windows or Linux)
- if boxes were on or off, and if the agent had full access
- which model or agent you used
- the steps to make it happen
- what someone could do with it

Most of this info can be found in mun > report an issue in the bottom left.

Take keys and private files out of your logs and screenshots.

## What counts

- an agent reads or changes something outside its folder without an ask
- an agent does something you denied, or gets around a rule
- a command gets out of a box or past the walls
- API keys or sign-ins leak
- a web page, repo, team file or plugin takes over mun or runs code without your OK
- someone gets into mun from another computer or phone without signing in

## What doesn't

- anything you allowed yourself, or an agent you gave full access
- code an agent wrote that you then ran yourself
- an agent being wrong or writing bad code. That's a normal bug, so open an issue.
- bugs in Ollama, Docker, Podman, Lima or a model provider. Report those to them.

If you're not sure, report it  anyway.
