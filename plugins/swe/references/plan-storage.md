# Plan storage

A plan is one Markdown file at `.agents/scratch/<branch-slug>/<slug>.plan.md`,
where `<slug>` names the work and `<branch-slug>` is the branch name with `/`
changed to `-` ([agent scratch](agent-scratch.md)). Plans are local only; they
do not go to the vault or tracker, and they go away with the worktree when the
PR merges.

Include:

- Title and goal.
- PR IDs in landing order with dependency graph (which branch off trunk, which
  stack on another PR, and the files each touches).
- One section per PR with checkboxes for dependencies, files edited, single
  change built, observed result, and verification check.
- One explicit **Open decisions** list (`d1`, `d2`, ...) with options and a
  recommended choice for each.

Settle open decisions through [interview-user](../skills/interview-user/SKILL.md)
before execution starts.

Handoffs are not files: [handoff](../skills/handoff/SKILL.md) writes resume
state to the tracker issue (or PR comment fallback).
[log-decisions](../skills/log-decisions/SKILL.md) keeps the append-only run
trail at `.agents/scratch/<branch-slug>/decisions.jsonl`.
