# Pane scripts

Arguments and output of the scripts in `<plugin>/scripts/`. `<plugin>` is the `rex-agents` plugin folder, two levels above `using-rex`. Run each one as `rex do <plugin>/scripts/<script> <name>=<value> ...`. Pass a full block ID as `block`. Rex reads a value by its type, so pass a number or JSON as text in `--args '{"text":"3.10"}'`.

## Run a command: `run.lua`

It opens a pane below yours, runs `cmd` in Bash, waits, prints the output and `exit code <n>`, closes the pane, and exits with the command's status. The first line names the pane, so you can read it while the command runs.

| Argument | Meaning |
| --- | --- |
| `cmd` | A Bash command, whatever shell the user has. |
| `label` | `[<agent>] <task>` |
| `cwd` | Default: your current directory. |
| `env` | Names of variables to copy from your environment, separated by commas. |
| `beside` | A block to open the pane below. Default: your own pane. |
| `lines` | How many of the last lines to print. Default 200. |
| `block` | In place of `cmd`: wait for a command that `run.lua` started before. It closes only a pane whose label starts with `[`. |

For a server, read its pane with `read.lua` to see when it is ready. The script ends when the server stops.

## Give the user a command: `watch-pane.lua`

Use `cmd` when the user must run the command, such as one that asks for a password. It opens a shell below your pane, types the command without running it, and keeps your focus. Tell the user what to do there and which host it acts on. The pane opens on your own machine, so for another host pass `cmd='ssh -t <host> <command>'`.

Use `block` for a pane the user hands you. Type into that pane only when the user asks. Read the pane once after the watch starts, because a command can finish before it.

It prints one JSON line per event:

| `event` | Meaning |
| --- | --- |
| `ready` | The command is typed. `block` is the new pane. Tell the user to press Enter there. |
| `prompt_returned` | A command finished. `screen` holds the last lines of the pane. |
| `shell_exited`, `pane_closed` | The pane ended. The watch exits 0. |
| `timeout` | `timeout` seconds passed (default 1700). The watch exits 2. Start it again with `block=<block>`. |

- **In Claude Code**, run it with the `Monitor` tool. **In an agent that wakes only when a command exits**, add `once=true` to stop after the first command.
- `prompt_returned` carries no exit status. When `screen` does not show the result, read the exit code from Atuin with the `atuin_history` MCP tool.
- The pane runs the user's default shell, so write `cmd` in that shell's syntax, or as `bash <script file>`. `cmd` must be one line, because a shell runs each earlier line at once.

## Type into a pane: `send.lua`

`text` is pasted and submitted. What happens next depends on the program in the pane:

| Program | The script |
| --- | --- |
| A shell | waits until the prompt returns, then prints the screen. A shell that runs `wait` looks the same as one at its prompt |
| An agent that reports its status | waits until the turn ends or a prompt blocks it, then prints the screen and the status. When the agent exits, it closes a pane that an agent opened |
| Any other program | prints the screen after 1 second |

`keys` sends key names, such as `keys='down enter'`, and prints the screen after 1 second. When the keys set an agent to work, it waits for the turn. `timeout` limits the wait in seconds (default 1700 in a shell, 3600 for an agent). Exit 2 means that the timeout passed and the program still runs.

## Read a pane: `read.lua`

It prints the last `lines` lines (default 200), then `[running <program>]` or `[exited <code>]`.

## Work on another host

`rex hosts` lists the configured host labels. Pass `host=<host>` to `run.lua`, `start-agent.lua`, `send.lua`, `read.lua`, and `watch-pane.lua block=`. The first two also need `session=<session>` there, because your own pane does not exist on that host. Pick a session, or create one:

```sh
rex -S <host> new "[<agent>] <task>" --json
rex do <plugin>/scripts/run.lua host=<host> session=<session> cmd='<command>' cwd=<dir> label='[<agent>] <task>'
```

Use SSH only when a host has no Rex server.
