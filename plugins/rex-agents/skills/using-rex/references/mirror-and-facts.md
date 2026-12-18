# Mirror blocks and Rex facts

How `rex-agents` mirrors background commands and how Rex sessions behave. `<plugin>` is the `rex-agents` plugin folder, two levels above `using-rex`.

## Mirror blocks

In `auto` and `bypassPermissions` permission modes, the `rex-agents` `PreToolUse` gate fast-exits on foreground commands and passes background Bash calls (`run_in_background: true`) to `mirror_hook.ts`, which rewrites the command so its output and exit status pass through unchanged:

```sh
{ ( :; <cmd>
 ); printf '\n__rex_rc=%d\n' "$?"; } 2>&1 | <abs runtime> <plugin>/scripts/rex_mirror.ts '<label>' <session id>
```

- `rex_mirror.ts` waits 1.5 seconds (`REX_AGENTS_MIRROR_DELAY_MS` overrides the delay in milliseconds, and `0` opens immediately), then opens a minimized floating pane labeled `[claude] <description>` (`[claude:sub]` for a subagent).
- The pane opens in the agent's tab when `REX_BLOCK` is set and `rex block inspect` finds that block's window. Otherwise Rex picks where it opens. Commands that finish before the delay open no pane.
- When Rex refuses the floating layer, `rex_mirror.ts` falls back to `rex run`. When a `rex` call times out or stops before its reply, `rex_mirror.ts` opens no second pane and writes the exit line for a pane that Rex may still open late. If no pane opens, the command log stays in `TMPDIR` with mode `0600`.
- At startup, the viewer prints a dim one-line header with the label and local start time, streams output from byte `0`, reports `working`, ends `done` or `error` with `<label>: exit <n>`, and closes the block after 1 second.
- Permission rules still evaluate `<cmd>`. Commands that start with `rex ` stay unchanged so a `rex` wait opens no mirror pane of its own.
- The `SessionEnd` hook closes any settled mirror block whose earlier close failed.
- Set `REX_AGENTS_MIRROR=0` to disable mirroring.

## Rex server facts

- Each terminal receives `REX_SESSION` and `REX_BLOCK` from the session that created it, and child processes inherit those initial values.
- A Rex client (such as the Mac or iOS app) can watch every session. The Activity sidebar (`cmd+.`) groups program status by session so the user sees blocked agents without switching sessions.
- Rex has no session groups or tags. Labels and order distinguish sessions.
- A server holds at most 64 sessions and 64 tabs per session.
- After a server restart, Rex restores sessions and layouts, not the processes that ran inside them.
- Client UI actions such as `session.select` require Remote Control, which is off by default. Leave that setting to the user.
- A `rex do` script receives events from the moment it starts, so a `rex.wait` after an initial read misses no transition in between.
- An exited block started with `--keep-open` has no `child` in `process`, carries `last_exit`, and keeps no `working` or `blocked` status records.
