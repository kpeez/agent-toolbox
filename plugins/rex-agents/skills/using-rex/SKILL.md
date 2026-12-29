---
name: using-rex
description: "How agents work in the Rex terminal: which commands get a pane, how to launch, wait on, and label blocks, and how to watch a pane, work on other hosts, and avoid known traps. Use when REX_BLOCK is set and you start a command that may run for minutes, or open, watch, or arrange a pane."
---

# Using the Rex terminal

Rex applies when `REX_BLOCK` is set. Run `rex skill show` for general Rex CLI syntax. Paths such as `../../scripts/run.lua` resolve against this skill's real folder with symlinks resolved.

## Core rules

- In a headless run (`claude -p`, `codex exec`, `opencode run`, or `CLAUDE_CODE_ENTRYPOINT=sdk-cli`) or inside a subagent, use your shell tool and open, rename, or arrange zero panes or sessions.
- Open a standalone Rex block only for a command expected to run longer than about 2 minutes, a server or watcher, a training or evaluation run that must outlive the agent session, or a job on another Rex host. Run reads, searches, git, quick builds, tests, and `--help` or status checks in your shell tool.
- In `auto` or `bypassPermissions` mode, background Bash calls (`run_in_background: true`) open a minimized floating mirror pane automatically after 1.5 seconds. Open no separate block for them unless the job is a long training or evaluation run that must survive session exit.
- Use a pane only through these scripts. A hook refuses `rex run`, `split`, `send`, `send-key`, and `capture`. Each script finds the right session from the block ID:

  | To | Run `rex do ../../scripts/` + |
  | --- | --- |
  | Run a command, a long job, or a server | `run.lua cmd='<bash command>' label='[<agent>] <task>'` |
  | Give the user a command to run, such as one that needs a password | `watch-pane.lua cmd='<command>' label='[<agent>] <task>'` |
  | Watch a pane the user names | `watch-pane.lua block=<block>` |
  | Type into a pane | `send.lua block=<block> text='<text>'`, or `keys='ctrl+c'` |
  | Read a pane | `read.lua block=<block>` |
  | Start an interactive agent | `start-agent.lua cmd='<agent> [flags]' label='[<agent>] <task>'` |

  In Claude Code, the hook runs the scripts that wait in the background, so you wake when they end. Run `watch-pane.lua` with the `Monitor` tool. [references/pane-scripts.md](references/pane-scripts.md) has the other arguments and the output.

- Label every block you create `[<agent>] <task>`, such as `[claude] full eval run`. Never rename a shared session or a pane you did not create, and close blocks you created when finished. `run.lua` closes its own pane.
- Never use Claude Code `/bg` to move a conversation across Rex sessions, because `/bg` inherits the background supervisor's unrelated `REX_*` IDs. Run `claude --resume <id>` inside the target Rex session instead.

## Topic references

Read only the reference that matches your current action:

| Need | Reference |
| --- | --- |
| Pass arguments to a pane script, read its output, or run work on another Rex host | [references/pane-scripts.md](references/pane-scripts.md) |
| Verify `REX_BLOCK` ancestry and session ownership, pass `CLAUDE_CONFIG_DIR`, or check `/bg` ID behavior | [references/launch-and-ownership.md](references/launch-and-ownership.md) |
| Wait on Rex events with `wait-status.lua` or `rex wait`, respect the 1-second mirror close window, or list blocked and finished blocks with `agent-inbox.lua` | [references/wait-and-inbox.md](references/wait-and-inbox.md) |
| Configure or debug `rex_mirror.ts` (`REX_AGENTS_MIRROR_DELAY_MS`, `REX_AGENTS_MIRROR=0`) and review Rex server limits | [references/mirror-and-facts.md](references/mirror-and-facts.md) |
| Start, brief, watch, and collect another agent session in a Rex block | [../drive-agent/SKILL.md](../drive-agent/SKILL.md) |
