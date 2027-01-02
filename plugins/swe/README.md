# swe

swe gives coding agents one structured workflow for software engineering: a
router (`swe-mode`) that matches a task to 16 playbooks or single-skill routes,
empirical and automated verification (`verifying-work`), and gated PR shipping
(`ship-pr`).

## Install

Each plugin installs on its own across Claude Code, Codex CLI, Antigravity
(`agy`), Hermes Agent, and Agent Skills hosts. Start a new session after
install.

- **Claude Code:**
  ```text
  /plugin marketplace add kpeez/agent-toolbox
  /plugin install swe@agent-toolbox
  ```
- **Codex CLI:**
  ```text
  codex plugin marketplace add kpeez/agent-toolbox
  codex plugin add swe@agent-toolbox
  ```
- **Antigravity (`agy`):**
  ```text
  agy plugin install https://github.com/kpeez/agent-toolbox/tree/main/plugins/swe
  ```
- **Hermes Agent:** reads root [`plugin.json`](./plugin.json).
- **Skills only (`npx skills`):**
  ```text
  npx skills@latest add https://github.com/kpeez/agent-toolbox/tree/main/plugins/swe
  ```
  Skills-only installs omit hooks and rules.

### Host Hooks and Rules

| Host | Startup rule | PR guard (`PreToolUse`) | Runtime needed |
| --- | --- | --- | --- |
| Claude Code | [`hooks/hooks.json`](./hooks/hooks.json) -> `hooks/session-start.md` | `Bash` -> `hooks/pr-body-gate.sh` | `bun` or Node 22.18+ |
| Codex CLI | [`hooks/hooks.json`](./hooks/hooks.json) -> `hooks/session-start.md` | `Bash` -> `hooks/pr-body-gate.sh` | `bun` or Node 22.18+ |
| Antigravity (`agy`) | [`rules/AGENTS.md`](./rules/AGENTS.md) (native rule, no `SessionStart` hook) | Root [`hooks.json`](./hooks.json) (`run_command` -> `hooks/pr-body-gate.sh`) | `bun` or Node 22.18+ |
| Hermes / skills-only | Copy [`rules/AGENTS.md`](./rules/AGENTS.md) if desired | Manual `pr_body.ts check` | `bun` or Node 22.18+ |

The `PreToolUse` guard blocks `gh pr create` without `--draft`, non-trunk
`--base` in `gh-stack` repos, private-path or requester-attribution leaks, raw
`gh api` PR writes, bulk `gh stack merge`, and `gh pr ready`/`merge` without a
verified `Verification record` matching the live `git patch-id --verbatim` and
40-hex `--match-head-commit`.

### Update

- Claude Code: `claude plugin marketplace update agent-toolbox && claude plugin update swe@agent-toolbox`
- Codex: `codex plugin marketplace upgrade agent-toolbox && codex plugin add swe@agent-toolbox`
- Antigravity: rerun `agy plugin install https://github.com/kpeez/agent-toolbox/tree/main/plugins/swe`
- Skills-only: `npx skills update`

## Routing and PR Lifecycle

`swe-mode` routes nontrivial software tasks (skipping chat, quick facts, and
obvious single-file edits under 20 lines with a clear check) to a single-skill
route or one of 16 playbooks. Say `"new task"` mid-chat to re-match.

```mermaid
flowchart LR
  Prompt[User request] --> Match{swe-mode Match}
  Match -->|One skill owns task| Route[Single-skill route]
  Match -->|PR queue| Auto[autopilot-full]
  Match -->|Playbook fits| PB[Playbook steps]
  Route --> Verify[verifying-work: empirical + Rung 1..5]
  PB --> Verify
  Auto --> Verify
  Verify -->|Publish authorized| Draft[Draft PR via ship-pr]
  Draft --> Judge[Independent PASS verdict + patch-id]
  Judge --> Land[Head-pinned merge]
```

## Playbooks (16)

| Playbook | Use for |
| --- | --- |
| [fix-bug](./skills/swe-mode/playbooks/fix-bug.md) | Reproduce, root-cause, fix, and encode a reported defect |
| [improve-performance](./skills/swe-mode/playbooks/improve-performance.md) | Improve a measured slowness against a baseline |
| [hillclimb-metric](./skills/swe-mode/playbooks/hillclimb-metric.md) | Iterative keep-or-revert optimization of one metric |
| [evaluate-agent-change](./skills/swe-mode/playbooks/evaluate-agent-change.md) | Blinded evaluation of a skill or prompt edit |
| [build-prototype](./skills/swe-mode/playbooks/build-prototype.md) | Throwaway sketch to settle a design or empirical fork |
| [match-visual-parity](./skills/swe-mode/playbooks/match-visual-parity.md) | Pixel-exact UI parity against a baseline |
| [refactor-structure](./skills/swe-mode/playbooks/refactor-structure.md) | Change structure while preserving behavior |
| [build-feature](./skills/swe-mode/playbooks/build-feature.md) | Build new or changed behavior |
| [investigate-question](./skills/swe-mode/playbooks/investigate-question.md) | Read-only cited answer ("how does X work", "why") |
| [babysit-pr](./skills/swe-mode/playbooks/babysit-pr.md) | Drive an open PR or stack to merge-ready |
| [ship-stack](./skills/swe-mode/playbooks/ship-stack.md) | Independently verify and land a green stack bottom-up |
| [run-autonomously](./skills/swe-mode/playbooks/run-autonomously.md) | Drive one long or multi-day task to a checkable exit predicate |
| [plan-multi-phase](./skills/swe-mode/playbooks/plan-multi-phase.md) | Write a phased or stacked-PR plan page that the user marks up and approves |
| [autopilot-full](./skills/swe-mode/playbooks/autopilot-full.md) | Autonomous PR queue (independent or stacked, merge or handoff) |
| [pick-up-session](./skills/swe-mode/playbooks/pick-up-session.md) | Take over a prior agent's in-flight work |
| [clean-worktrees](./skills/swe-mode/playbooks/clean-worktrees.md) | Safely audit and prune merged or abandoned worktrees |

## Skills (21)

### Model-invocable skills (18)

| Skill | Use for |
| --- | --- |
| [`swe-mode`](./skills/swe-mode/SKILL.md) | Route a nontrivial software task to its playbook and track steps |
| [`recall`](./skills/recall/SKILL.md) | Catch up across Linear, git/gh/wt, repisodic, Atuin, and `.agents/docs`, or summarize in-chat changes and waiting calls |
| [`handoff`](./skills/handoff/SKILL.md) | Pause in-flight work safely (`wip:`) or write state to its tracker issue |
| [`reflect`](./skills/reflect/SKILL.md) | Mine a session for durable skill edits and check-backlog items |
| [`interview-user`](./skills/interview-user/SKILL.md) | Settle scope and design round by round, and write the HTML plan page |
| [`implement`](./skills/implement/SKILL.md) | Build and verify an authorized scoped code change |
| [`diagnose`](./skills/diagnose/SKILL.md) | Investigate bugs, live runtime symptoms, or captured traces (no fix) |
| [`verifying-work`](./skills/verifying-work/SKILL.md) | Empirical verification first, plus 1..5 automated regression ladder |
| [`test-audit`](./skills/test-audit/SKILL.md) | Audit and prune weak or redundant tests |
| [`codebase-design`](./skills/codebase-design/SKILL.md) | Sketch module shapes before code or propose deepening refactors |
| [`blast-radius`](./skills/blast-radius/SKILL.md) | Find what a risky diff could break beyond itself |
| [`why`](./skills/why/SKILL.md) | Trace design rationale and regression history from git and PR records |
| [`correct`](./skills/correct/SKILL.md) | Encode a repeated agent mistake at the highest structural level |
| [`ship-pr`](./skills/ship-pr/SKILL.md) | Commit, push, open/update draft PRs, verify, and land safely |
| [`verification-skill`](./skills/verification-skill/SKILL.md) | Build or maintain a project's live app driver or invariant check skill |
| [`external-agents`](./skills/external-agents/SKILL.md) | Run an OpenCode manager (spawning 10-50 DeepSeek subagents) or explicit `agy` workers |
| [`writing`](./skills/writing/SKILL.md) | Write or edit human docs, READMEs, PR bodies, and diagrams |
| [`writing-for-agents`](./skills/writing-for-agents/SKILL.md) | Author or prune skills, `AGENTS.md`, and `CLAUDE.md` |

### Internal hidden skills (3)

Loaded by path when a playbook or step needs them:

| Skill | Role |
| --- | --- |
| [`benchmark-checklist`](./skills/benchmark-checklist/SKILL.md) | 7-gate checklist before reporting or acting on a measured number |
| [`log-decisions`](./skills/log-decisions/SKILL.md) | Append-only `.agents/scratch/<branch-slug>/decisions.jsonl` schema |
| [`swarm`](./skills/swarm/SKILL.md) | Fan-out shapes and worktree isolation for parallel subagents |

## Subagents and Scratch

Subagents use the host's native delegation with
[`skills/swe-mode/worker.md`](./skills/swe-mode/worker.md) and
[`references/review-brief.md`](./references/review-brief.md). Ephemeral work
(probes, `decisions.jsonl`) stays in
`.agents/scratch/<branch-slug>/` ([`references/agent-scratch.md`](./references/agent-scratch.md)).
Plans are HTML pages in `.agents/artifacts/` (`~/artifacts/{personal,work}/<repo>/`; [`references/plan-storage.md`](./references/plan-storage.md)).
For local development and release checks, see
[contributing](../../docs/contributing.md).
