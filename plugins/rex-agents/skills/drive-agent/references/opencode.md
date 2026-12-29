# OpenCode

OpenCode status reporting to Rex is not verified.

## Verify OSC 7501 first

Start OpenCode in a block as below, send it a one-line task, and read the
block's records while it works and after it ends:

```sh
rex block call -s <session> -b <block> program_status
```

Records with `app` set by OpenCode mean `wait-status` works, and the steps in
the skill apply. An empty list means OpenCode does not report its state.

## Launch, interactive

```sh
rex do ../../../scripts/start-agent.lua cmd=opencode cwd=<worktree> label='[opencode] <task>'
```

## Without status reports: run headless

Run one turn with `opencode run` in a pane:

```sh
rex do ../../../scripts/run.lua cmd='opencode run "Read <brief file> and do what it says."' cwd=<worktree> label='[opencode] <task>'
```

The script waits for the turn, prints its output, and returns its exit status. Read the report file
the brief names.
