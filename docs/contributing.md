# Contributing

This page is for people who change this repository. Agent rules live in
[`AGENTS.md`](../AGENTS.md).

## Layout

| Path | Holds |
| --- | --- |
| `plugins/swe/` | swe skills, the router and its 16 playbooks, hooks, and scripts |
| `plugins/lab/` | lab skills and their scripts and references |
| `plugins/uni/` | tutoring skills, the teaching workspace, templates, and evaluations |
| `claude-mods/<mod>/` | Claude Code mods, one plugin per mod |
| `evals/skills/` | offline skill-activation evals ([README](../evals/skills/README.md)) |
| `.claude-plugin/marketplace.json` | the Claude catalog |
| `.agents/plugins/marketplace.json` | the Codex catalog |

## Checks

This repository runs no GitHub Actions. Run every check, in about a minute on
four CPUs:

```sh
uv run .github/scripts/check.py              # every check
uv run .github/scripts/check.py hook-matrix  # only the named checks
```

It needs uv, bun, node, npm, fish, zstd, mise, and claude on PATH.

`.githooks/check push` and `.githooks/check merge` both run every check. They
use the versions of Bun, Node, and Claude Code that the file names, not the
versions on PATH. mise installs them on the first run.

The maintainer's machines have a shared pre-push hook, `repo-checks`, which is
not part of this repository. It runs `.githooks/check push` on the tip commit of
each pushed branch, in a clean temporary worktree. It does not check tags or
the commits below the tip. Before a merge, `repo-checks run merge` checks the
final head in the same way.

Without `repo-checks`, run the file by hand in a clean checkout of the commit:

```sh
.githooks/check push   # before a push
.githooks/check merge  # on the final head, before a merge
```

A clone that used the old hook still has a setting that hides the hooks in
`.git/hooks`. Remove it with `git config --unset core.hooksPath`.

The mod tests import `claude-code/testing`, so `bun test` and `node --test`
cannot run them. Run `claude plugin test claude-mods/<mod>` for one mod. Each
`@anomaly/tear` check (`verify-plugin-rollout`, `verify-pr-lifecycle`, and
`verify-rex-mirror`) pins its dependencies in its own skill folder and runs
`bun install --frozen-lockfile` when `node_modules/` is absent.

A broad plugin release runs the [release checks](release-checks.md). A repeated
agent mistake gets an enforcer from the `correct` skill, recorded in
[agent rule enforcers](agent-rule-enforcers.md).

## Versions

No manifest and no catalog entry has a `version` field, and
`.github/scripts/manifest_versions.py` fails when one does. Each host then
updates on a new commit:

- Claude Code uses the 12-character SHA of the newest marketplace commit as
  the version. Every commit to `main` is an update, also a docs-only commit.
- Codex reinstalls every plugin when the marketplace commit changes. It names
  the cache folder `1.0.0`.
- agy has no update command. `agy plugin install` again copies the new files.
- Hermes Agent keys on the commit SHA. A `--ref` install is pinned, so
  upgrade it with `hermes plugins install … --ref <new-sha> --force`.

A plugin has up to four manifests:

- `plugins/<plugin>/.claude-plugin/plugin.json`
- `plugins/<plugin>/.codex-plugin/plugin.json`
- `plugins/<plugin>/.antigravity-plugin/plugin.json`
- `plugins/<plugin>/plugin.json`, the Agent Plugins v1 manifest that Hermes
  Agent reads. Its `$schema` is
  `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json`; check it with
  `hermes plugins validate plugins/<plugin>`.

A mod has the Claude manifest only.

Antigravity CLI (agy) reads plugin hooks from `hooks.json` at the plugin root
and skips `hooks/hooks.json`. `plugins/swe` and `plugins/rex-agents` ship a root
`hooks.json` for native Antigravity hooks. Plugins with `rules/AGENTS.md`
(`swe` and `lab`) load startup guidance through `rules/AGENTS.md` and
omit `SessionStart` from root `hooks.json` so agy does not inject the rule
twice. `rules/AGENTS.md` is a copy of `hooks/session-start.md`, not a symlink,
because the skill-eval harness rejects symlinks. Edit both files together:
`.github/scripts/check.py` fails when they differ.

Claude Code and Codex CLI read `hooks/hooks.json`, which resolves the plugin
root through `PLUGIN_ROOT`, `AGENT_PLUGIN_ROOT`, or `CLAUDE_PLUGIN_ROOT` inside
a single-quoted `sh -c` wrapper.

`agy plugin validate plugins/<plugin>` validates each plugin manifest, root
`hooks.json`, skills, and agents. Keep agent `tools` as a YAML list and omit
host-specific model tier names so every plugin passes `agy plugin validate`
with zero errors.

## Local testing

- Claude Code: start `claude --plugin-dir <checkout>/plugins/swe` to test local
  edits without reinstalling.
- Codex CLI: `codex plugin marketplace add <checkout>` then
  `codex plugin add swe@agent-toolbox` (installs a copy; re-run after edits).
- Antigravity (`agy`): `agy plugin install <checkout>/plugins/swe` (installs a
  copy; re-run after edits, or symlink only during active local development).
