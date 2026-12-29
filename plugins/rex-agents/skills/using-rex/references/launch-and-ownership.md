# Launch and ownership

Commands for verifying your Rex pane, labeling owned blocks, passing environment variables, and using a persistent shell. Replace each `<placeholder>`.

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

A pane gets the login shell's environment, not yours. Copy a variable with `env=<NAME>` in `run.lua` or `start-agent.lua`. When the login shell sets the same variable, the login shell's value wins.

A run that calls Claude Code must receive your `CLAUDE_CONFIG_DIR`, or it bills the login shell's default account. Codex reads its account from `CODEX_HOME`. Omit both on another host, because each value is a path on your host.

## Use a persistent shell

A persistent shell keeps directory, environment, or REPL state across commands. Open one with `start-agent.lua cmd=bash label='[<agent>] shell'`, then use `send.lua` for each command. Rex reports no per-command exit status there, so read the exit code from Atuin (`atuin_history` MCP tool first, or `atuin search --search-mode fulltext --limit 1 --format '{exit}\t{command}' '<distinctive part>'`).

## `/bg` and `REX_BLOCK`

The session that `REX_BLOCK` names when Claude Code starts in a fresh Rex session:

| Case | Process | Session |
| --- | --- | --- |
| Started in the origin session | origin | origin |
| After `/bg`, attached from a new session | new, under the supervisor | an unrelated supervisor session |
| Stopped, then `claude attach` from the new session | new, under the supervisor | the same unrelated session |
| `claude --resume <id>` in the new session | new, in that terminal | the new session |
