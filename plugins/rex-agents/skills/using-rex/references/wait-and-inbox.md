# Wait and inbox

Wait on Rex events instead of polling with sleep loops or timed captures. `<plugin>` is the `rex-agents` plugin folder, two levels above `using-rex`.

## Wait on a status-reporting block

For a block whose program reports status (Claude Code or a mirror block), run `wait-status.lua` in the background (`run_in_background: true` in Claude Code so the host wakes you when the wait ends):

```sh
rex do -s "$REX_SESSION" <plugin>/scripts/wait-status.lua block=<block> timeout=600
rex do -s "$REX_SESSION" <plugin>/scripts/wait-status.lua block=<block> after=<updated_at>
```

| Argument | Meaning |
| --- | --- |
| `block` | Required. The block to watch. `-s` must name its session. |
| `timeout` | Seconds to wait. Default 600. Exits 2 on timeout. |
| `states` | States that end the wait. Default `done,blocked,error,idle`. |
| `after` | An RFC 3339 timestamp. Only a record newer than `after` ends the wait. Pass the `updated_at` of the last record you acted on. |

`wait-status.lua` reads the current status first, so a status reported before the wait began is not missed while the block remains open. It prints one JSON object with `event` (`status`, `child_exited`, or `timeout`), `state`, `kind`, `msg`, `app`, `updated_at`, and `exit_code` (on `child_exited`). A block whose program already exited returns `child_exited` immediately.

A closed block cannot be waited on. The script prints `block not found` and exits 1. A mirror block closes 1 second after its command ends, so start any wait on a mirror block while the command is still running.

## Wait on an exiting command

For a block whose program exits when done:

```sh
rex wait -s "$REX_SESSION" --for 10m <block>
```

A timed-out wait does not report whether the command passed. Check `rex block call -s "$REX_SESSION" -b <block> process` for `last_exit`.

## Check the agent inbox

List every block in state `blocked`, `done`, or `error` on this server and on every configured remote host:

```sh
rex do <plugin>/scripts/agent-inbox.lua
```
