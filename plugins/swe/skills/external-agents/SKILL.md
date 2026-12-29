---
name: external-agents
description: "Delegate heavy research, audits, or multi-slice implementation to an OpenCode manager session (claude-agent/opus#high) that spawns 10 to 50 opencode-go/deepseek-v4.1-flash#max subagents, or run an explicit Antigravity `agy` worker. Use when the user asks for an OpenCode manager, an OpenCode or DeepSeek swarm, or an OpenCode or `agy` worker."
argument-hint: "<task>"
---

# External agents

Task: $ARGUMENTS

When the task line is empty or still holds an unreplaced placeholder, the task
is the user's current request.

This session is the lead. It writes each brief, starts the external run, and
verifies every result. By default it launches one OpenCode manager session
that coordinates 10 to 50 native OpenCode `subagent` workers on
`opencode-go/deepseek-v4.1-flash#max`. When the user explicitly asks for
Antigravity (`agy`), it runs `agy` workers directly per
[antigravity.md](references/antigravity.md).

The skill has two modes:

- **Research**: read-only exploration, deep research, security or codebase
  audits, and wide review matrices. The OpenCode manager fans out 10 to 50
  read-only `explore` (or read-only-briefed `general`) subagents across slices
  in a throwaway `wt` worktree (or `mktemp -d` outside Git), verifies key
  findings, and writes one report file. For explicit `agy`, the lead runs 3 to
  5 parallel read-only `agy` workers.
- **Delegate**: spec or multi-slice implementation. The OpenCode manager runs
  in the task `wt` worktree, partitions work across `general` subagents with
  disjoint file ownership or ordered waves, runs the build and tests, and
  commits on the task branch. The lead reviews the commits and runs up to
  three review rounds.

## Harnesses

| CLI | Reaches | Reference |
| --- | --- | --- |
| OpenCode 2.6+ | The providers the user connected to OpenCode (default) | [opencode.md](references/opencode.md) |
| Antigravity (`agy`) | The models on the user's Antigravity account (explicit requests only) | [antigravity.md](references/antigravity.md) |

Use OpenCode when the user names no CLI. Use `agy` only when the user names
`agy` or Antigravity CLI. Read the chosen reference before step 1.

## Rules for every run

- **No smoke tests.** Check the CLI version and local model list with
  `opencode --version` and `opencode models` (or `agy --version` and
  `agy models`). Never send a pre-flight test prompt, greeting ping,
  concurrency probe, or nested delegation test to an LLM. Launch the real
  brief directly and handle errors from its output.
- **Models.** Unless the user names other models:
  - OpenCode manager: `claude-agent/opus#high` when `claude-agent/opus` is in
    `opencode models`, else `opencode-go/deepseek-v4.1-flash#max`.
  - OpenCode subagents: `opencode-go/deepseek-v4.1-flash#max` (`#high` for
    simple lookups). Never choose `opencode/*-free` models unless the user
    explicitly asks for a `-free` model.
- **Native OpenCode subagents.** An OpenCode manager must spawn workers with
  OpenCode's built-in `subagent` tool (`agent: "explore"` or `"general"`),
  passing `model: "opencode-go/deepseek-v4.1-flash#max"` on every call. Require
  this explicitly in the brief: omitting `model` inherits the manager's model
  when config leaves subagent `model` unset, and nested `opencode run` shell
  calls bypass the session tree. For a 1-file or trivial task that needs no
  subagents, do the work directly without inventing fan-out.
- **Data and permissions.** Providers are third parties and can keep prompts.
  Send only repository content the user authorized for that provider. Headless
  commands auto-approve allowed tools. `opencode run --auto` has no OS
  sandbox; `agy --sandbox` runs commands in an OS sandbox with no network.
- **Plain command for host allow rules.** Run `opencode run ...` or `agy ...`
  as one plain command from the target worktree, with no `cd`, `env`,
  `timeout`, `nu -c`, or `bash -c` wrapper. This works identically in T3 Code,
  Claude Code, Codex, and Antigravity. If the host blocks the command, stop
  and follow [host-permissions.md](references/host-permissions.md). Never work
  around the block.
- **Worktree and write isolation.** Never run an external agent in the user's
  main checkout. Use a throwaway `wt` worktree for `Research` inside Git
  (`mktemp -d` outside Git), and a dedicated task `wt` worktree for
  `Delegate`. A worktree is a working directory, not a security boundary,
  because worktrees share one `.git` and one stash list. Inside a `Delegate`
  manager, concurrent `general` subagents share that worktree, so the manager
  brief must assign strictly disjoint file paths per concurrent subagent (or
  read-only slice proposals that the manager integrates) and keep git commits
  with the manager alone.
- **Run folder and brief file.** Make
  `.agents/scratch/<branch-slug>/external-agents/<stamp>/`
  ([agent scratch](../../references/agent-scratch.md)), or `mktemp -d` when
  Git does not ignore `.agents/scratch/`. Resolve `<run>` with `realpath` and
  `<worktree>` with `pwd -P`. Write the manager brief to `<run>/<id>.md`
  naming the goal, slice plan (typically 10 to 50 subagents across 1 to 3
  waves), exact `subagent` tool rules (`model:
  "opencode-go/deepseek-v4.1-flash#max"`, never `*-free`, never nested
  `opencode run`), read/write scope, git rules, verification commands, and
  output path (`<run>/<id>-report.md` or the user-requested artifact path).
  For `Research`, forbid file edits in the repository and all git state
  changes. For an OpenCode `Delegate`, allow commits on the current branch
  and forbid push, merge, rebase, reset, stash, and branch switches. For an
  `agy` `Delegate`, forbid all of those git mutations plus commits (the lead
  commits verified round changes).
- **Rex block when requested.** Launch headless with `opencode run --auto` by
  default. Only when `REX_BLOCK` is set and the user names an existing Rex
  block or asks to watch in a pane, drive that interactive session per
  [opencode.md](references/opencode.md#run-in-a-rex-pane).
- **Status and fallback.** Classify `ok`, `error`, `timeout`, and
  OpenCode-only `rate_limited` and `auth_failed` per the reference. A non-`ok`
  result is a gap, not a pass. For `rate_limited` or `auth_failed` on the
  manager model, switch immediately to the fallback model
  (`opencode-go/deepseek-v4.1-flash#max` or the next user-named model) without
  consuming the one retry. Retry a transient `error` or `timeout` once. When
  every external model fails, do the work inline and report it.

## Research

1. `1-check-cli-and-models`: Check the CLI version and local model list (`opencode --version` and `opencode models`, or `agy --version` and `agy models`) with no LLM test call, check applicable OpenCode configs for `"share": "auto"`, and pick the manager and subagent models.
2. `2-plan-the-slices`: Frame the research goal, done predicate, and partition shape from [swarm](../swarm/SKILL.md) (coverage matrix, gauntlet, exploration partition, or verifier lanes) sized for 10 to 50 subagents across 1 to 3 waves (or 3 to 5 parallel workers for explicit `agy`).
3. `3-write-the-manager-brief`: Write `<run>/<id>.md` with the slice plan, read-only rules (no repository file edits and no git state changes), explicit `subagent` tool instructions (`agent: "explore"` or read-only `"general"`, `model: "opencode-go/deepseek-v4.1-flash#max"` on every call, never nested `opencode run`), required `path:line` or source citations, and the output path `<run>/<id>-report.md`.
4. `4-run-in-throwaway-worktree`: Commit any needed uncommitted work on your task branch first, create a throwaway worktree with `wt switch --create external-agents/<stamp> --base @ --no-cd --format json` (or `mktemp -d` outside Git), record `git -C <path> rev-parse HEAD` and `git stash list`, and run the OpenCode manager (30-minute limit) or `agy` workers (10-minute limit) from `<path>`.
5. `5-verify-claims`: Read `<run>/<id>-report.md` and the JSON output. Spot-check critical claims and every high-severity finding directly against repository files or primary sources; drop unconfirmed claims and note any slice gaps.
6. `6-clean-up-worktree`: Compare `git -C <path> rev-parse HEAD` and `git stash list` against the saved values, undo and report any stray git change, and remove the throwaway worktree with `wt remove --foreground --force -D external-agents/<stamp>`.
7. `7-report-and-delete-session`: Give one consolidated report per [swarm](../swarm/SKILL.md) naming the manager model, subagent model and count, verified findings, and gaps, then delete the OpenCode session tree with `opencode session delete <session-id>`.

## Delegate

1. `1-check-cli-and-models`: Check the CLI version and local model list (`opencode --version` and `opencode models`, or `agy --version` and `agy models`) with no LLM test call, check applicable OpenCode configs for `"share": "auto"`, and pick the manager and subagent models.
2. `2-fix-the-spec`: Write a spec file listing numbered requirements (such as `R1-csv-bom`), files in scope, disjoint slice boundaries when multiple modules change, and exact build and test commands; settle any open product decision with the user first.
3. `3-prepare-task-worktree`: Commit your own changes or create a dedicated task worktree with `wt switch --create <branch>`, then record `base` and `previous-head` with `git rev-parse HEAD`, `git branch --show-current`, and `git stash list`.
4. `4-run-the-manager`: Write `<run>/<id>.md` pointing to the spec and instructing the OpenCode manager to spawn `explore` subagents (`model: "opencode-go/deepseek-v4.1-flash#max"`) for mapping and audits and `general` subagents (`model: "opencode-go/deepseek-v4.1-flash#max"`) only on disjoint file slices per wave, integrate and run all build and test checks itself, commit in small commits on the current branch (forbidding push, merge, rebase, reset, stash, and branch switches), and report each requirement `done` or `not done`. Run at the 60-minute limit with `--session ses_<stamp>_<id>`. For `agy`, write a brief that also forbids commits (plus push, merge, rebase, reset, stash, and branch switches), run per `antigravity.md`, keep its `conversation_id`, and commit verified round changes yourself.
5. `5-review-the-round`: Check that `git merge-base --is-ancestor <previous-head> HEAD` holds, the branch matches, and `git stash list` is unchanged (stop and ask the user if any check fails), record the new `HEAD`, inspect `git log <base>..`, `git diff <base>`, and uncommitted files against every requirement, run the spec's build and test commands yourself, and write each gap as `path:line: finding` in `<run>/<id>-review-<n>.md`.
6. `6-close-gaps`: When gaps remain, resume `--session ses_<stamp>_<id>` attaching only `<run>/<id>-review-<n>.md` (or `--conversation <id>` for `agy`) so the manager dispatches targeted fix subagents, re-tests, and commits; repeat step 5 for at most three review rounds, then fix remaining gaps in your own commits on top without rewriting worker commits.
7. `7-report-and-delete-session`: Give the requirement table with `path:line` evidence, rounds used, manager and subagent models, commits, check outputs, and branch; publish per [ship-pr](../ship-pr/SKILL.md) only when authorized, then delete the OpenCode session tree with `opencode session delete ses_<stamp>_<id>`.
