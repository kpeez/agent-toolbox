# Launch and ownership

Commands for verifying your Rex pane, labeling owned blocks, passing environment variables, and launching tabs, splits, or persistent shells. Replace each `<placeholder>`.

## Find where you are

`REX_BLOCK` comes from the terminal that started your process and can become stale. `-s "$REX_BLOCK"` names the session that holds your pane, and `-s <block>` works for any full block ID. A block ID copied from earlier in the conversation can also name a closed pane. Before you open or target a pane, confirm that `REX_BLOCK` exists and that its process is an ancestor of yours:

```sh
nu -c 'let pane = (rex block call -s $env.REX_BLOCK -b $env.REX_BLOCK process | from json | get child.pid); let procs = (ps); mut pid = $nu.pid; mut mine = false; while $pid > 1 { if $pid == $pane { $mine = true; break }; let row = ($procs | where pid == $pid); if ($row | is-empty) { break }; $pid = ($row | get 0.ppid) }; $mine'
```

`false`, or an error that the block is not found, means `REX_BLOCK` is stale. Tell the user instead of guessing a target.

Count the blocks in your session (`1` means the session is yours, and more than `1` means you share it):

```sh
nu -c 'rex block ls -s $env.REX_BLOCK --json | from json | get blocks | length'
```

Inspect the session's label, tabs, and layout:

```sh
rex session inspect "$REX_BLOCK" --json
```

## Name what you own

Label each block you create `[<agent>] <task>` with `--label` at launch or rename it later. User panes never start with brackets, so the prefix distinguishes agent panes at a glance:

```sh
rex block rename <block> "[<agent>] <task>"
```

Rename a session or tab only when the session is yours. Never rename a shared session or a foreign pane, and close or kill a session only when the user asks:

```sh
rex session rename <session> "[<agent>] <task>"
rex window rename -s <session> <window> "<name>"
```

## Pass the agent's environment

A Rex block does not inherit your environment. The shell mode sets what it gets:

| Mode | Environment | Use |
| --- | --- | --- |
| default | the login shell's, without interactive startup files | agents, steps, and persistent shells |
| `--shell=none` | the Rex server's, which can lack the user's tools (`bun`, `uv`, `node`), so hooks that need them fail | a program that needs only absolute paths |
| `--interactive` | the login shell's, plus interactive startup files | never: a startup file can start a terminal proxy that replaces the command |

Copy a variable from your environment with `--env NAME`. A variable that you do not have stays unset in the block. When the login shell sets the same variable, the login shell's value wins.

A run that calls Claude Code must receive your `CLAUDE_CONFIG_DIR`, or it bills the login shell's default account. Codex reads its account from `CODEX_HOME`:

```sh
rex run --env CLAUDE_CONFIG_DIR -- <program> <args>
```

Omit `--env` for these two when the block runs on another host, because each value is a path on your host.

## Lay out and run work

Put multi-command steps in one `nu -c` call so the step stops on the first failure. `rex run --json` prints the new block ID as `block_ids[0]`.

- **A tab per step** suits a session that is yours. `--wait` returns the exit status, and `--keep-open` preserves the output:

```sh
rex run -s "$REX_BLOCK" --wait --keep-open --focus=false --label "[<agent>] <step>" -- nu -c '<cmd>; <cmd>'
```

- **A split beside your pane** suits a shared session. Add `--split=below -b "$REX_BLOCK" --ratio 30` to the command above.

Read a block's output and close the block when finished:

```sh
rex capture -s "$REX_BLOCK" -b <block> --trim
rex block close -s "$REX_BLOCK" <block>
```

- **A persistent shell** keeps directory, environment, or REPL state across commands:

```sh
rex run -s "$REX_BLOCK" --focus=false --label "[<agent>] shell" -c <dir> -- nu
rex send -s "$REX_BLOCK" -b <block> '<cmd>'
rex send-key -s "$REX_BLOCK" -b <block> enter
```

`rex block call -s "$REX_BLOCK" -b <block> process` shows the foreground process. When it returns to the shell, the command finished. Rex reports no per-command exit status inside a persistent shell, so read the exit code from Atuin (`atuin_history` MCP tool first, or `atuin search --search-mode fulltext --limit 1 --format '{exit}\t{command}' '<distinctive part>'`). Read agent command output through `atuin_threads_search` and `atuin_threads_read`.

- **A long-running server, watcher, or training run** omits `--wait`. Wait on its events with [wait-and-inbox.md](wait-and-inbox.md).

## `/bg` and `REX_BLOCK`

The session that `REX_BLOCK` names when Claude Code starts in a fresh Rex session:

| Case | Process | Session |
| --- | --- | --- |
| Started in the origin session | origin | origin |
| After `/bg`, attached from a new session | new, under the supervisor | an unrelated supervisor session |
| Stopped, then `claude attach` from the new session | new, under the supervisor | the same unrelated session |
| `claude --resume <id>` in the new session | new, in that terminal | the new session |
