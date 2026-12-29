# OpenCode

OpenCode reaches models through the providers the user connected: Claude
Agent, OpenCode Go, GitHub Copilot, OpenAI, local Ollama, and others. Every
provider takes the same command.

## Check

Run `opencode --version` and `opencode models`. The skill needs OpenCode 2.6+
(npm `@opencode/cli`) and was tested on 2.6.7. OpenCode 1.x has different
flags, so ask the user to upgrade with `opencode upgrade`.

Never run `opencode run` with a dummy test prompt to check model access,
concurrency, or nested subagents. `opencode models` is local and instant. Send
the real brief directly and handle any failure from its output.

Before the first run, check every OpenCode config that applies for
`"share": "auto"`: `~/.config/opencode/opencode.json` or `.jsonc`, the
project's `opencode.json` or `.opencode/opencode.json`, and the file that
`$OPENCODE_CONFIG` names. With `"share": "auto"`, every session publishes as a
link, so ask the user before you run.

`opencode service status` prints the background service URL, or `stopped`. A
stopped service needs no action, because `opencode run` starts or falls back
to a private server automatically.

## Models and effort

- **Manager model default.** When `claude-agent/opus` appears in
  `opencode models`, pass `-m claude-agent/opus#high` (Claude Opus 5.6;
  supports `#low`, `#medium`, `#high`, `#xhigh`, and `#max`). Otherwise pass
  `-m opencode-go/deepseek-v4.1-flash#max`. When the user names a manager
  model, use it.
- **Subagent model default.** Instruct the manager to pass
  `model: "opencode-go/deepseek-v4.1-flash#max"` on every `subagent` call.
  Both `opencode-go/deepseek-v4.1-flash` and
  `opencode-go/deepseek-v4.1-flash-fast` support `#low`, `#high`, and `#max`.
  Use `#max` for substantive research, audits, and coding slices; `#high` is
  fine for light file lookups.
- **Avoid free tiers by default.** Never pick `opencode/*-free` models unless
  the user explicitly asks for a `-free` model. Free usage limits fail mid-wave.
- **Variant mismatch.** If a user-named model rejects `#<effort>` with exit 1
  and `Variant unavailable for <model>: <level>`, inspect its `variants` in
  `opencode api model.list` (filtered with `jq`, never dumped whole) and rerun
  at the nearest supported level, picking the higher level on a tie, or with
  no variant if it has none. This rerun does not consume the one retry.
- Never edit OpenCode's own config files.

## Native subagents inside the manager

OpenCode 2.6+ gives the manager a built-in `subagent` tool (do not call it
`task`, and never shell out to nested `opencode run` commands).

- **Arguments:**
  - `agent`: `"explore"` for read-only search and analysis; `"general"` for
    multi-step work that needs shell commands or file edits.
  - `model`: `"opencode-go/deepseek-v4.1-flash#max"` (required on every call).
  - `description`: 3 to 6 words naming the slice.
  - `prompt`: standalone instructions with exact paths, scope, and output
    format.
- **Why `model` is required on every call.** Built-in `explore` and `general`
  agents ship with `model: null` unless the user's config overrides them. If
  the manager omits `model`, every child inherits the manager's model
  (`claude-agent/opus#high`).
- **Async lifecycle.** Each `subagent` call starts a child session linked to
  the manager (`parent_id`) and returns `sessionID` immediately. The manager
  launches a wave of 10 to 30+ subagents in parallel tool calls, ends its
  turn, and wakes automatically as each
  `<background-result kind="subagent" sessionID="...">` arrives. To follow up
  with one child, pass its `sessionID` to `subagent` again.
- **Concurrency and write safety.** Read-only `explore` subagents run 20 to 50
  wide safely. Editing `general` subagents share the manager's working
  directory, so concurrent `general` subagents in one wave must own strictly
  disjoint files (or write findings and patch proposals under `<run>/slices/`
  for the manager to apply). Keep repo-wide git commits with the manager alone.

## Run a headless manager

Run the manager inside an isolated `wt` worktree (a throwaway worktree for
`Research`, `mktemp -d` outside Git, or the lead's task worktree for
`Delegate`), never in the user's main checkout. Run one plain command with no
`cd`, `env`, `timeout`, `nu -c`, or `bash -c` wrapper so host allow rules
match (see [host-permissions.md](host-permissions.md)).

```sh
opencode run --auto --archived --format json --session ses_<stamp>_<id> --title "<title>" -m <manager-model> -f <run>/<id>.md -- "Follow the attached brief." < /dev/null > <run>/<id>.json 2> <run>/<id>.log
```

- `opencode run` connects to the background service automatically and runs the
  manager in the client's working directory. It stays connected across
  background `subagent` completions until the manager finishes its final turn.
- `--archived` keeps scripted manager sessions out of the user's interactive
  session list. Omit it only if the user wants to browse the session in the UI.
- `--auto` approves every tool that the user's OpenCode config does not deny.
  OpenCode has no OS sandbox, so send only content the user authorized.
- Pass `--standalone` only in CI or a disposable container, or when the run
  must survive a service restart. Put it directly after `run`. If you stop a
  `--standalone` run, also run `pgrep -fl "opencode run --standalone"` and stop
  any leftover process.
- OpenCode has no time limit of its own. Stop a `Research` manager after 30
  minutes and a `Delegate` manager after 60 minutes with your host's
  background-task stop tool.

## Run in a Rex pane

Use this section only when `REX_BLOCK` is set and the user names an existing
Rex block or explicitly asks to watch in a pane. Never open Rex panes in T3
Code or non-interactive runs, and never use a pane to get around a host block
on `opencode run`.

- **Existing block named by the user (OpenCode already open).** Write the
  manager brief to `<run>/<id>.md` and send `"Read <run>/<id>.md and follow
  it."` into that block so the manager spawns its native `subagent` tree live
  in the user's session. Answer prompts or steer as needed, read
  `<run>/<id>-report.md` when idle, and do not delete the user-owned session.
- **New watched pane requested by the user.** Open a pane labeled
  `[opencode] <id>` in the `wt` worktree and start `mini`:

  ```sh
  opencode mini -m <manager-model> --session ses_<stamp>_<id> --prompt "Follow the brief at <run>/<id>.md."
  ```

  `mini` has no `-f` and no `--auto`, so the prompt names `<run>/<id>.md` and
  tool approvals appear in the pane. Read completion with
  `opencode session export ses_<stamp>_<id>`: a turn is done when
  `info.time.idle` is at least `info.time.busy`. Check `info.outcome` only
  after the turn is done. If the pane shows `Variant unavailable`, restart at
  the nearest level with a new session ID. A watched pane has no time limit.
  Leave the pane open and delete the session only after the report.

## Sessions

Every run is a session whose JSON events carry `sessionID`.

- **Start.** Pass `--session ses_<stamp>_<id> --title "<title>"` so you know
  the ID for review rounds and cleanup.
- **Resume.** For a `Delegate` review round, pass the same `--session` and
  attach only `<run>/<id>-review-<n>.md` with `-f`. Do not attach the
  original brief again, because the session retains earlier turns.
- **Export.** `opencode session export <session-id>` prints turns, tool calls,
  and token counts as JSON.
- **Delete.** After the report (and after the last review round for
  `Delegate`), run `opencode session delete <session-id>`. Deleting the
  manager session deletes all of its child subagent sessions together.

## Read the result

Read `<run>/<id>.json` (last `text` event holds the final answer) and check
`<run>/<id>.log` for errors. Classify in this order:

- `timeout`: you stopped the manager at its time limit.
- `auth_failed`: a JSON `error` event has `error.type` of `provider.auth` (for
  example `Request failed: 401`). Tell the user which provider needs
  `opencode auth login`.
- `rate_limited`: HTTP 429 or a quota or free-usage-limit message appears in
  the log or a JSON error event.
- `ok`: exit 0, non-empty final `text` event, and no error event.
- `error`: any other result. Check the end of `<run>/<id>.log`.

## Gotchas

- A session ID that does not start with `ses` fails at once with
  `Expected a string starting with "ses"`.
- OpenCode writes its log and database under `~/.local/share/opencode`. A
  sandbox that blocks that path stops `opencode` before it starts.
- OpenCode Go (`opencode.ai`) and `claude-agent` need outbound network access
  to their provider endpoints. Some cloud sandboxes block them.
