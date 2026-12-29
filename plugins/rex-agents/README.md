# rex-agents

rex-agents makes the [Rex terminal](https://www.superlogical.com/rex) the place
where agent work runs and where you watch it, on the Mac and in Rex for iOS.
Hooks do the work, so it does not depend on what the agent remembers:

- Each background command that Claude Code starts in auto or
  bypassPermissions mode opens as a minimized floating Rex pane after 1.5
  seconds, in the agent's tab. No pane opens for a command that finishes
  sooner, or when `REX_BLOCK` is unset or names a closed block. At startup,
  the pane prints a dim one-line header with the label and start time, shows
  the output live with a working spinner, ends `done` or `error` with the exit
  code, and closes when the command exits. The agent gets the same output and
  exit status as before, and permission rules still see the original command.
- An agent uses a pane only through the scripts below. A hook refuses the raw
  `rex run`, `split`, `send`, `send-key`, and `capture` commands and names the
  script to use. In Claude Code it also runs a script that waits in the
  background, so the agent wakes when the command ends.
- A pane whose close fails stays; the SessionEnd hook retries the close when
  the session ends.
- A session in a Rex pane starts with a two-line pointer to `using-rex` and
  `drive-agent`.
- A subagent is told to leave panes and sessions alone.

| Skill | What it does |
| --- | --- |
| `using-rex` | Which commands get a pane, how to launch and label blocks, how to wait on Rex events, and known traps |
| `drive-agent` | Start, brief, watch, and collect another agent session in a Rex block |

| Script | What it does |
| --- | --- |
| `scripts/wait-status.lua` | `rex do` script: wait until a block reports a settled status, with no sleep loop |
| `scripts/run.lua` | `rex do` script: run a command in a pane, wait, print the output and exit code, and close the pane |
| `scripts/watch-pane.lua` | `rex do` script: open a pane with a command typed in for the user, or attach to a pane, and report each time a command finishes |
| `scripts/send.lua` | `rex do` script: send text or keys to a pane, wait for the result, and print the screen |
| `scripts/read.lua` | `rex do` script: print a pane's screen and what runs there |
| `scripts/start-agent.lua` | `rex do` script: start an interactive agent in a pane and wait until it is ready |
| `scripts/agent-inbox.lua` | `rex do` script: list every blocked, done, or error block on this server and each host |
| `scripts/rex_mirror.ts`, `scripts/rex_mirror_view.ts` | The mirror: pass output through and show it in a block |

The Rex CLI reference is Rex's own `rex` skill (`rex skill setup`). This plugin
covers how agents work in Rex.

## Install

Claude Code (skills and hooks):

```text
/plugin marketplace add kpeez/agent-toolbox
/plugin install rex-agents@agent-toolbox
```

Codex CLI and Antigravity CLI (`agy`) also run the rex-agents hooks natively
(`hooks/hooks.json` in Codex CLI and root `hooks.json` in Antigravity CLI):

```text
codex plugin marketplace add kpeez/agent-toolbox
codex plugin add rex-agents@agent-toolbox
agy plugin install https://github.com/kpeez/agent-toolbox/tree/main/plugins/rex-agents
```

The hooks need `bun`, or Node 22.18 or later, and `rex`, on PATH. Without a
runtime, each hook that starts shows a hook error that names the fix. Outside
Rex (`REX_BLOCK` unset), and on foreground Bash calls inside Rex, the Bash
hook gate exits in `sh` without starting a TypeScript runtime.

## Settings

Set `REX_AGENTS_GATE=0` in the environment before you start the agent to allow
raw pane commands.

Set `REX_AGENTS_MIRROR=0` in the environment before you start Claude Code to
turn the mirror off. Background commands then run unchanged.

Set `REX_AGENTS_MIRROR_DELAY_MS` to change how long a command runs before the
pane opens. The default is `1500` milliseconds. Set `0` to open at once.

The mirror applies only in the `auto` and `bypassPermissions` permission
modes. In a mode that prompts, the wrapped command would not match your allow
rules, so an allowed background command would ask for approval. Those modes
keep the command unchanged.

## Test

```text
node --test plugins/rex-agents/scripts/tests/
```

The tests run the wrapper on 11 command shapes in zsh and bash, and check the
exit status for a stream without the status marker. They run the mirror hook
as a process for each decision, then run the command it returns in sh with a
fake `rex`, and check the output, the exit code, and the block label. They
also kill the mirror mid-stream, check that an exited viewer closes its block,
and run the hooks and the mirror under bun and node.
