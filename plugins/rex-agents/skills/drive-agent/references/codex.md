# Codex

Codex status reporting to Rex is not verified.

## Verify OSC 7501 first

Start Codex in a block as below, send it a one-line task, and read the block's
records while it works and after it ends:

```sh
rex block call -s <session> -b <block> program_status
```

Records with `app` set by Codex mean `wait-status` works, and the steps in the
skill apply. An empty list means Codex does not report its state.

## Launch, interactive

```sh
rex do ../../../scripts/start-agent.lua cmd=codex env=CODEX_HOME cwd=<worktree> label='[codex] <task>'
```

## Without status reports: run headless

Run one turn with `codex exec` in a pane:

```sh
rex do ../../../scripts/run.lua cmd='codex exec "Read <brief file> and do what it says."' env=CODEX_HOME cwd=<worktree> label='[codex] <task>'
```

The script waits for the turn, prints its output, and returns its exit status. Read the report file the
brief names.
