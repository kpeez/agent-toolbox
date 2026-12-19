# Repository rules

Preserve unrelated working-tree changes.

## Packaging and layout

- Omit `version` from every plugin manifest and marketplace catalog entry. Run `uv run .github/scripts/manifest_versions.py` to check this rule and read why.
- Point every marketplace catalog entry at an existing plugin folder. Run `uv run .github/scripts/plugin_catalogs.py` to check catalog entries and manifest names.
- Keep cross-agent plugins in `plugins/`. Keep Claude Code function-hook mods in `claude-mods/`, which only the Claude catalog lists.
- See [docs/contributing.md](docs/contributing.md) for each plugin's four manifests (`plugin.json`, `.claude-plugin/`, `.codex-plugin/`, and `.antigravity-plugin/`) and the `rules/AGENTS.md` copy rule.
- Put repo-local skills in `.agents/skills/`. `.claude/skills` is a committed link to `../.agents/skills`, so Claude Code and Codex read one copy.
- Treat files reached through `.agents/docs` (a local gitignored symlink to the llmOS vault's `projects/agent-toolbox/` folder) as canonical vault Markdown.
- Use the repo-local `sync-pstack-upstream` skill to pull upstream pstack changes into `plugins/swe`.
- Before you add a rule for a repeated agent mistake, read [docs/agent-rule-enforcers.md](docs/agent-rule-enforcers.md) and follow the `correct` skill in `plugins/swe`.

## Isolation and synced copies

- Keep every skill reference inside its own plugin. A plugin never names another plugin's skill, agent, or playbook, not even conditionally. Write the rule inline instead.
- Run `uv run .github/scripts/plugin_isolation.py` to catch `<plugin>:<name>` references. Check bare cross-plugin names (such as `interview-user` in `plugins/lab`) yourself.
- Copy a skill into multiple plugins only when every plugin needs it, it fits no single domain, and a few inline lines cannot replace it.
- Edit synced copies together because `.github/workflows/checks.yml` fails when they differ:
  - `go-deeper` across `plugins/swe`, `plugins/lab`, and `plugins/uni`
  - `scripts/link_project_skill.py` across `plugins/swe` and `plugins/lab`
  - `scripts/run-ts` across every plugin whose hooks use it
  - `hooks/session-start.md` and `rules/AGENTS.md` in `plugins/swe`, `plugins/lab`, and `plugins/uni`

## Hooks and runtimes

- Per-call hooks (`PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PermissionRequest`) must start no runtime on a no-op call. Gate them with `[ -n "$VAR" ] || exit 0; ` (or the Antigravity JSON no-op variant in root `hooks.json`) or with a POSIX `sh` gate that reads stdin with builtins and sources `scripts/run-ts` only on a match. Commands in `hooks/hooks.json` wrap execution in a single-quoted `sh -c` resolver (`PLUGIN_ROOT` -> `AGENT_PLUGIN_ROOT` -> `$CLAUDE_PLUGIN_ROOT`) so `sh` and `fish` run them identically; Antigravity root `hooks.json` commands run relative to `./`.
- Run each gated hook through its gate in tests so a gate that skips a real call fails. Never gate with the hook `if` field because `Bash(*gh*)` misses `bash <<'EOF'` with `gh pr create` inside.
- Behind the gate, per-call hooks run TypeScript through `scripts/run-ts` or `cat` a `.md` file. Off the per-call path, a hook may also run a PEP 723 `uv run --script` Python file. See `.github/scripts/hook_runtime.py` for the CI-enforced command grammar.
- Ship no compiled or bundled hooks. Plugins install from Git with no build step.
- `scripts/run-ts` runs `bun` when installed, else Node 22.18 or later, else exits 1 with a fix message.
- Write erasable TypeScript only (`erasableSyntaxOnly`). Avoid enums, namespaces, and parameter properties, and use `import type` for type-only imports.
- Use `node:` APIs only in TypeScript so each file runs unchanged on bun and Node. Never use `Bun.*`, `import.meta.dir`, or `import.meta.main`. `import.meta.dirname` is a Node API and is allowed. `.github/scripts/import_meta_main.py` checks `import.meta.main`, while `Bun.*` and `import.meta.dir` are manual checks.
- Default to Python for non-per-call scripts, analysis, plotting, and experiment tools. Keep TypeScript for upstream pstack sync (`statechart`, `recall` transcripts) and existing TypeScript code.
- Start every Python script with `#!/usr/bin/env -S uv run --script` and a PEP 723 header that sets `requires-python = ">=3.11"` and lists dependencies. Never use `python3`.

## Verification

- Do not require a root `pyproject.toml`, lockfile, or test suite. Skip full repository checks for a docs-only change.
- For packaging changes, parse affected manifests, catalogs, and hooks as JSON and run offline local smoke checks. A broad plugin release runs [docs/release-checks.md](docs/release-checks.md).
- For changed shell or Python scripts, run `bash -n`, script help checks, and `uv run -m py_compile` as applicable.
- Run the matching `.github/scripts/` check when its surface changes (`plugin_catalogs.py`, `plugin_isolation.py`, `manifest_versions.py`, `hook_runtime.py`, `import_meta_main.py`, `private_paths.py`, `stale_references.py`).
- After you change a path covered by a `.agents/skills/verify-*` skill, run its check script:

| Changed area | Command |
| --- | --- |
| `plugins/uni/skills/tech-tree/scripts/tech_tree.py`, `SKILL.md`, or `GRAPH-FORMAT.md` | `uv run .agents/skills/verify-tech-tree/scripts/check.py` |
| `plugins/swe` hooks (local-only, not in CI) | `uv run .agents/skills/verify-swe-hooks/scripts/check.py` |
| `plugins/rex-agents` mirror, its hooks, or `wait-status.lua` | `uv run .agents/skills/verify-rex-mirror/scripts/check.py` |
| `scripts/link_project_skill.py` in `plugins/swe` or `plugins/lab` | `uv run .agents/skills/verify-project-skill-link/scripts/check.py` |
| Eval-batch budget in `evals/skills/run_eval.py` (`Batch`, `spend`, `finished`, `prepare`, `launch`, `execute`) | `uv run .agents/skills/verify-eval-budget/scripts/check.py` |
| `plugins/lab/skills/autoresearch/scripts/cleanup.py` or `references/cleanup.md` | `uv run .agents/skills/verify-autoresearch-cleanup/scripts/check.py` |
| Install or update steps in READMEs, `docs/contributing.md`, catalogs, or `.github/scripts/` packaging scripts | `uv run .agents/skills/verify-plugin-rollout/scripts/check.py` |
| Publish, Land, or Finalize rules in `plugins/swe/skills/ship-pr/` or `babysit-pr`, `ship-stack`, `autopilot-full`, `autopilot-stack` | `uv run .agents/skills/verify-pr-lifecycle/scripts/check.py` |
