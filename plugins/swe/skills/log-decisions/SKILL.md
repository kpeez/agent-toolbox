---
name: log-decisions
description: "Append-only JSONL decision log schema for long, multi-phase, or unattended runs."
disable-model-invocation: true
user-invocable: false
disable-slash-command: true
---

# Log decisions

Record each fork, unit result, pivot, and blocker of a long, multi-phase, or
unattended run so a reviewer can audit the work later. Skip it for short,
attended work where the diff and transcript suffice.

The log lives at `.agents/scratch/<branch-slug>/decisions.jsonl`, where
`<branch-slug>` is the branch name with `/` replaced by `-`
([agent scratch](../../references/agent-scratch.md)). Keep one log per branch;
append rows directly without a wrapper script.

## Write a row

Append one JSON line per decision point or checkpoint (fork chosen, unit check
result, pivot/revert with trigger, blocker, or loop iteration). Skip routine
actions.

```json
{"ts": "2026-05-24T12:30:00+00:00", "step": "widget", "decision": "dropped helper diff because screenshots were blank", "reason": "checked the real files instead of trusting its summary"}
```

- **ts**: ISO 8601 timestamp with UTC offset (read with `date`).
- **step**: phase, workstream, or playbook step (`start` only for a run's first
  row on an existing log).
- **decision**: one concrete line naming verifiable evidence (commit SHA, PR,
  `file:line`, or artifact path).
- **reason**: plain one-line reason.

The log is append-only. Never edit or delete earlier rows; append a row that
supersedes a mistaken entry.

## Runs and start rows

A new chat, pickup, or replacement agent starts a new run:

- When adding to a non-empty log (or after another run's `start` row), write a
  `start` row naming the earlier `ts` range and this session ID.
- Before handing back, read this run's rows (`jq -c . <log>`) and verify every
  evidence pointer resolves.

## At handoff

[handoff](../handoff/SKILL.md) posts the key rows to the tracker issue (or PR
comment when no tracker exists) and deletes the scratch log file.
