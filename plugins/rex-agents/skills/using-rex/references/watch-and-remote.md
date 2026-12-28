# Watch and remote hosts

Commands for watching a pane where the user works and running blocks on remote Rex hosts. `<plugin>` is the `rex-agents` plugin folder, two levels above `using-rex`.

## Open a pane for the user to run something in

Use this when the user must run the command, such as one that asks for a password. Start it in the background, in place of `rex split` and `rex send`:

```sh
rex do <plugin>/scripts/watch-pane.lua cmd='<command>' label='[<agent>] <task>' cwd=<dir>
```

It opens a shell below your pane, types the command without running it, and keeps your focus. It then prints one JSON line per event:

| `event` | Meaning |
| --- | --- |
| `ready` | The command is typed. `block` is the new pane. Tell the user to press Enter there. |
| `prompt_returned` | A command finished. `screen` holds the last lines of the pane. |
| `shell_exited`, `pane_closed` | The pane ended. The watch exits 0. |
| `timeout` | `timeout` seconds passed (default 1700). The watch exits 2. The pane stays open. |

- **In Claude Code**, run it with the `Monitor` tool and `timeout_ms` 1800000. Each line wakes you, so you also see a second run.
- **In an agent that wakes only when a background command exits**, add `once=true`. The watch then exits after the first command.
- **To watch again** after a timeout or a `once=true` exit, pass `block=<block>` in place of `cmd`, `label`, and `cwd`. Capture the pane after you restart the watch, because a command can finish between the two watches.
- **A command can fail and print nothing.** `prompt_returned` carries no exit status. When `screen` does not show the result, read the exit code from Atuin with the `atuin_history` MCP tool.
- The pane runs the user's default shell, so write `cmd` in that shell's syntax. For POSIX syntax, use `sh <script file>`.

## Watch a pane the user hands you

A block ID the user hands you is an interactive pane where they work while you watch. Type into it only when the user asks, and only at a shell prompt.

Capture the pane first (`rex capture -s "$REX_BLOCK" -b <block> --trim`), then start the same watch on it. Start it again each time it ends, until the user releases or closes the pane:

```sh
rex do -s <block> <plugin>/scripts/watch-pane.lua block=<block>
```

## Run on other hosts

Add `-S <host>` to each `rex` command. `rex hosts` lists the configured host labels. Your local `REX_BLOCK` ID does not apply on a remote host, so pick or create a labeled session there. Use SSH only when a host has no Rex server:

```sh
rex hosts
rex -S <host> new "[<agent>] <task>" --json
rex -S <host> run -s <session> --wait --keep-open --focus=false --label "[<agent>] <step>" -- nu -c 'cd <dir>; <cmd>'
```

A terminal on a remote host starts in the remote home directory, so change directory inside the command.
