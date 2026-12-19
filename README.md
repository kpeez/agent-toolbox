# agent-toolbox

Plugins of skills for AI coding agents, for Claude Code, Codex CLI,
Antigravity CLI, and Hermes Agent. Install the plugins you need. Each one
works alone.

| Plugin | What it does |
| --- | --- |
| [`swe`](./plugins/swe/README.md) | A router that runs software work through playbooks, skills, and principles, and ends with evidence |
| [`lab`](./plugins/lab/README.md) | Cited research memos and reports, experiment loops, and plot guidance |
| [`uni`](./plugins/uni/README.md) | Interactive lessons, quizzes, reviews, and prerequisite-gated courses |
| [`rex-agents`](./plugins/rex-agents/README.md) | Rex terminal hooks and skills: a live tab for each background command, event waits, and driven agent sessions |

The [Claude Code mods](./docs/mods.md) add live panes for tool calls,
subagents, and the session.

## Install

Each plugin installs alone. Install the ones you need, then start a new
session.

Claude Code:

```text
/plugin marketplace add kpeez/agent-toolbox
/plugin install swe@agent-toolbox
/plugin install lab@agent-toolbox
/plugin install uni@agent-toolbox
/plugin install rex-agents@agent-toolbox
```

Codex CLI:

```text
codex plugin marketplace add kpeez/agent-toolbox
codex plugin add swe@agent-toolbox
codex plugin add lab@agent-toolbox
codex plugin add uni@agent-toolbox
codex plugin add rex-agents@agent-toolbox
```

Antigravity CLI (`agy`):

```text
agy plugin install https://github.com/kpeez/agent-toolbox/tree/main/plugins/swe
agy plugin install https://github.com/kpeez/agent-toolbox/tree/main/plugins/lab
agy plugin install https://github.com/kpeez/agent-toolbox/tree/main/plugins/uni
agy plugin install https://github.com/kpeez/agent-toolbox/tree/main/plugins/rex-agents
```

`agy plugin install https://github.com/kpeez/agent-toolbox` installs every
plugin. agy loads the skills, the session-start rules from `rules/AGENTS.md`
(`swe`, `lab`, and `uni`), and the native hooks from root `hooks.json` (`swe`
and `rex-agents`).

Hermes Agent, pinned to one commit (`--ref` takes a full 40-character SHA):

```text
hermes plugins install kpeez/agent-toolbox/plugins/swe --ref <sha> --enable
hermes plugins install kpeez/agent-toolbox/plugins/lab --ref <sha> --enable
hermes plugins install kpeez/agent-toolbox/plugins/uni --ref <sha> --enable
hermes plugins install kpeez/agent-toolbox/plugins/rex-agents --ref <sha> --enable
```

Hermes loads each plugin from its root `plugin.json` (Agent Plugins v1) and
names the skills `<plugin>:<skill>`. It loads the skills only, and it cannot
edit them. Do not list a checkout's `plugins/<plugin>/skills` in Hermes
`skills.external_dirs`: Hermes then edits the checkout in place. Each
profile has its own plugins, so run `hermes -p <profile> plugins install …`
for each profile. A `--ref` install never updates by itself. To upgrade,
run the same install command with a newer SHA and `--force`.

Skills only, with [`npx skills`](https://github.com/vercel-labs/skills), one
plugin per command:

```text
npx skills@latest add https://github.com/kpeez/agent-toolbox/tree/main/plugins/swe
npx skills@latest add https://github.com/kpeez/agent-toolbox/tree/main/plugins/lab
npx skills@latest add https://github.com/kpeez/agent-toolbox/tree/main/plugins/uni
```

The skills-only install has no hooks and no agents. Each plugin README gives
the update commands.

## Get started

Give the swe router a task with `/swe:swe-mode` (`$swe:swe-mode` in Codex):

```text
/swe:swe-mode the csv export drops its last row since yesterday's deploy. repro first, then fix and verify.
```

New here? Ask `swe-mode` which workflow fits, or read the
[swe guide](./plugins/swe/docs/README.md). Each plugin README lists its skills.

## Docs

- [swe guide](./plugins/swe/docs/README.md): ten pages from setup to long runs.
- [Claude Code mods](./docs/mods.md): live panes for the Claude Code interface.
- [Contributing](./docs/contributing.md): how to change this repository.

## Credits

- [`plugins/swe/THIRD_PARTY_NOTICES`](./plugins/swe/THIRD_PARTY_NOTICES) holds the pstack MIT license and the list of files that `swe` copies or adapts from it.
- The `swe` router, its playbooks and principles, and most `swe` skills adapt
  Lauren Tan's [pstack](https://github.com/cursor/plugins/tree/8519d086ddfcc39141ee186d63fb30f27e30f4fb/pstack).
  The [swe guide](./plugins/swe/docs/README.md) follows the layout of the pstack guide.
- Many `swe` skills, and `uni/skills/teach`, adapt Matt Pocock's
  [skills](https://github.com/mattpocock/skills).
- The `ship-pr` PR-body template copies Matt Pocock's
  [`pr` skill](https://github.com/mattpocock/skills/blob/main/skills/engineering/pr/SKILL.md),
  which adapts Dex Horthy's
  [`show-me` skill](https://github.com/humanlayer/skills/blob/main/plugins/show-me/skills/show-me/SKILL.md).
- `swe/skills/test-audit` adapts the OpenClaw
  [test-audit skill](https://github.com/openclaw/openclaw/tree/80930af448ebabc84174146b56bc106d37fab3b4/.agents/skills/test-audit).
