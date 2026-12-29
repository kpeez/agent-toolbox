---
name: swarm
description: "Fan out N parallel workers, drain them, and return one report. Use for parallel coverage matrices, races, gauntlets, exploration partitions, and verifier lanes."
argument-hint: "<task>"
disable-model-invocation: true
---

# Swarm

Fan out independent workstreams across N parallel workers and return one
consolidated report. The lead keeps requirements, decisions, synthesis, and
final acceptance. Do not split tightly coupled work or spawn workers without
a real parallel seam. When the host provides a native `/swarm` or parallel
subagent mechanism, use it directly; use [external-agents](../external-agents/SKILL.md)
only when the user asks for an OpenCode manager or another agent CLI.

## Pre-launch checks

- Verify each worker's model, provider, tools, and write scope against user
  and project constraints. Do not silently fall back to another provider.
- Check remaining quota before launching a wide fan-out on a metered account.
- **Isolate writes before serializing.** Give every writing worker its own
  worktree, branch, file, or state directory and merge at read time. Two
  workers writing separate fields into one `state.json` or sharing a branch
  still share mutable state. Serialize with a real lock, single writer, or
  sequential phase only when one shared write target is a real invariant;
  prompt instructions are not concurrency control.

## Shapes

- **Coverage matrix**: Partition into slices (package, module, platform). Every slice needs a result.
- **Race**: N workers run identical briefs (or distinct models). Declare `first pass`, `rank all`, or `best-of` up front.
- **Gauntlet**: Independent checkers inspect one artifact from different angles.
- **Exploration partition**: Split an open question into distinct read-only angles.
- **Verifier lanes**: Each lane verifies or measures exact named commit SHAs with a named method.

## Procedure

1. **Frame**: State the done predicate, choose the shape, pick worker models
   by role (strongest for judgment and hard code, mid-tier for routine code,
   fastest for mechanical lanes), and assign disjoint write paths or worktrees.
2. **Fan out**: Spawn all N workers in parallel with standalone briefs naming
   the goal, read/write scope, exact SHAs and measurement method (if any),
   checkable acceptance criteria, stop condition, and report format (`PASS`,
   `ISSUES`, or `BLOCKED` with evidence). Workers that prove defects list all
   proven defects, not just the first.
3. **Aggregate**: Drain terminal results. Drop any result missing required
   SHAs or method, or any degenerate output, and respawn once. After a second
   miss, record a **gap**. A gap never counts as a pass. Do not paste raw
   worker dumps.
4. **Report**: Return one consolidated summary table, one-line issue items,
   gaps or dropouts, and the race selection rule if used.
