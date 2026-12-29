const page = (text) => text.replace(/^\n|\n$/g, "");

export const commands = {
  run: {
    takes: ["test", "tries", "check", "rounds", "model", "key", "continue", "budget", "branch", "old", "allow", "allow-command", "no-ask"],
    text: page(`
Give an agent a job in the folder you're in:

  mun run "fix the failing test"
  mun run https://github.com/owner/name/issues/42
  mun run - < job.md

It works in this folder. It asks you before it runs a command or touches
anything outside the folder. An issue gets its own branch, so run it
inside your clone.

  -t, --test "npm test"       run this after each turn, on a copy of the
                              folder, and keep going until it passes
      --tries 5               how many times it may fail
      --check name            another model reads the change and sends back
                              what's wrong before the job is done
      --rounds 2              how many times it may read it
  -m, --model name            pick a model
  -k, --key name              pick a key
  -c, --continue              go on from the last job in this folder
  -b, --budget 2              stop when the job has cost this many dollars
      --branch fix/dates      name the branch for an issue
      --old                   start an issue from an older copy of the repo

In scripts nobody can answer, so every ask is denied unless you allow it:

      --allow commands        can also be read, write, web, notes or all
      --allow-command "ls"    allow just this command
      --no-ask                deny asks in a terminal too
      --json                  print one JSON object per line`),
  },
  start: {
    takes: ["test", "tries", "check", "rounds", "model", "key", "budget", "branch", "old", "name", "project", "follow"],
    text: page(`
Make a new agent for the folder you're in and leave it to work:

  mun start "fix the failing test"
  mun start https://github.com/owner/name/issues/42
  mun start - < job.md

In a git repo it gets a branch and a copy of its own, so your files stay as
they are until you merge. If mun is open you get your terminal back right
away. If it isn't, the agent works in this terminal until it's done.

  -n, --name ada              name the agent
  -p, --project name          put it in this project
      --branch fix/dates      name its branch
  -t, --test "npm test"       run this after each turn and keep going until
                              it passes
      --tries 5               how many times it may fail
      --check name            another model reads the change first
      --rounds 2              how many times it may read it
  -m, --model name            pick a model
  -k, --key name              pick a key
  -b, --budget 2              stop when it has cost this many dollars
      --old                   start an issue from an older copy of the repo
  -f, --follow                stay and watch it work
      --json                  print one JSON object per line`),
  },
  agents: {
    takes: [],
    text: page(`
List your agents and what each one waits for:

  mun agents

The ones that need you come first, with the line that answers them.

      --json    print one JSON object per agent`),
  },
  follow: {
    takes: ["project", "no-ask"],
    text: page(`
Watch an agent work until it's done:

  mun follow ada

It starts at your last message. In a terminal you answer its asks with one
key. Ctrl+C stops the watching and the agent goes on. Leave the name out
when only one agent works in this folder.

  -p, --project name    when two agents have the same name
      --no-ask          don't answer here, end with 4 when it asks
      --json            print one JSON object per line`),
  },
  say: {
    takes: ["project", "follow"],
    text: page(`
Send an agent a message:

  mun say ada "use the old parser"
  mun say ada - < notes.md

  -p, --project name    when two agents have the same name
  -f, --follow          stay and watch it work
      --json            print one JSON object per line`),
  },
  asks: {
    takes: [],
    text: page(`
Show everything that waits for your answer, each with its number:

  mun asks

      --json    print one JSON object per ask`),
  },
  answer: {
    takes: ["change"],
    text: page(`
Answer what your agents ask:

  mun answer                             go through them one by one
  mun answer ada                         only Ada's
  mun answer 3f9c2a81bd07 allow          allow this one once
  mun answer 3f9c2a81bd07 always         and don't ask again
  mun answer 3f9c2a81bd07 deny "why"     say no, and why if you like

The number is in mun asks. A script has to give the number and the answer,
so it can't allow something it hasn't seen.

      --change "npm test"    run this command instead
      --json                 print the answer as JSON`),
  },
  diff: {
    takes: ["last", "files", "repo", "project"],
    text: page(`
See what an agent changed:

  mun diff ada
  mun diff ada > ada.patch

      --last            only since your last message
      --files           only the names of the files
      --repo name       only this one of its repos
  -p, --project name    when two agents have the same name
      --json            print one JSON object per repo`),
  },
  undo: {
    takes: ["project"],
    text: page(`
Put files back:

  mun undo        what the last mun run in this folder changed
  mun undo ada    what Ada changed since your last message

Run it again with a name to go back one more message.

  -p, --project name    when two agents have the same name
      --json            print the files as JSON`),
  },
  merge: {
    takes: ["title", "text", "all", "repo", "undo", "yes", "project"],
    text: page(`
Add an agent's branch to yours:

  mun merge ada

It shows what goes in and asks first.

      --title "fix: dates"    the title of the commit
      --text "..."            more text under it
      --all                   a commit for each thing you asked for
      --repo name             which one of its repos
      --undo                  take the last merge back
  -y, --yes                   don't ask, for scripts
  -p, --project name          when two agents have the same name
      --json                  print the result as JSON`),
  },
  stop: {
    takes: ["now", "project"],
    text: page(`
Stop an agent, or mun itself:

  mun stop ada    stop Ada
  mun stop        end the mun that runs here with no window

      --now             end mun even when an agent is working
  -p, --project name    when two agents have the same name`),
  },
  models: { takes: [], text: "List the models you can use:\n\n  mun models" },
  news: { takes: [], text: "See what your agents did since you were last here:\n\n  mun news\n\n      --json    print it as JSON" },
  connect: {
    takes: [],
    text: page(`
Use the mun on another computer from here, over SSH:

  mun connect me@homepc
  mun connect me@homepc -- -p 2222

It starts mun there if it isn't running. SSH's own options go after --.`),
  },
  serve: {
    takes: ["at", "boot"],
    text: page(`
Run mun here with no window:

  mun serve

      --boot on            start it with this computer from now on, or off
      --at https://name    also answer at this address, behind Tailscale
                           Serve or your own https server`),
  },
  link: { takes: [], text: "Get a new link to sign in a browser:\n\n  mun link" },
  completion: {
    takes: [],
    text: page(`
Let Tab finish mun's commands and your agents' names. Add the line for your
shell to its settings file:

  bash          eval "$(mun completion bash)"
  zsh           eval "$(mun completion zsh)"
  fish          mun completion fish | source
  PowerShell    mun completion powershell | Out-String | Invoke-Expression`),
  },
};

export const help = page(`
Give an agent a job in the folder you're in:

  mun run "fix the failing test"      it works here while you watch
  mun start "fix the failing test"    it works on its own branch

Your agents:

  mun agents         what each one does and waits for
  mun follow ada     watch one work until it's done
  mun say ada "..."  send it a message
  mun asks           what waits for your answer
  mun answer         answer them one by one
  mun diff ada       what it changed
  mun undo ada       put back what it changed since your last message
  mun merge ada      add its branch to yours
  mun stop ada       stop it

Other commands:

  mun                open mun
  mun models         list the models you can use
  mun undo           put back the files the last mun run here changed
  mun news           what your agents did since you were last here
  mun completion     let Tab finish commands and names

mun on another computer:

  mun connect me@homepc    use the mun on that computer from here
  mun serve                run mun here with no window
  mun link                 a new link to sign in a browser
  mun stop                 end the mun that runs here

For more on one, run mun help start. Most take --json for scripts.

A command ends with 0 when it worked or the job is done, 1 when it couldn't,
2 when the command was wrong, 3 when the test or the check didn't pass, 4
when the agent waits for your answer and 130 when you stopped it.`);
