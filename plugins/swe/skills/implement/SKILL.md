---
name: implement
description: "Implement an authorized feature or fix through relevant verification. Use for scoped code changes."
argument-hint: "<feature or fix>"
---

# Implement

Implement one authorized, scoped task with the smallest justified change and
proportionate verification. Read the relevant code and current state first,
preserve unrelated work, and respect authority boundaries.

## Contract

1. **Minimize and sequence.** Delete dead code before adding new structure,
   keep the diff tight, and verify multi-step edits one unit at a time. Make
   migrations, jobs, retries, and resume paths idempotent and crash-safe via
   atomic temp-write-and-rename.
2. **Diagnose before fixing.** For a reported defect, reproduce and confirm
   the cause with [diagnose](../diagnose/SKILL.md) before editing code, then
   rerun the original reproduction after the fix.
3. **Verify on the real surface.** Name types, inputs, outputs, observable
   behavior, and the verification check before coding. Choose checks with
   [verifying-work](../verifying-work/SKILL.md) and pass its admission gate
   before adding permanent tests. Give a `VERIFIED`, `NOT VERIFIED`, or
   `INCONCLUSIVE` verdict on the real entry point.
4. **Clean diff comments and suppressions.** Remove narration comments,
   commented-out code, and unapproved correctness lint or type suppressions
   (`@ts-ignore`, `# type: ignore`, `eslint-disable`) from touched code. Keep
   comments only for license headers, public API contracts, external bug or
   RFC constraints, and non-obvious `why` invariants.
5. **Handle ancillary issues by role.** As lead, fix small, safe issues
   within task authority (and list each ancillary fix separately in the final
   report); report large, risky, or out-of-authority issues. Classify failed
   PR checks via [CI checks](../ship-pr/references/ci-checks.md#classify-a-failed-check)
   and push branch fixes only for `in-diff` failures. As a bounded worker,
   report outside issues with location and evidence without editing them.

## Documentation completion

An authorized code or convention change includes updating documentation it
makes obsolete; do not ask separately. Follow [writing](../writing/SKILL.md)
for READMEs and docs pages, replacing stale guidance with current behavior,
and report any affected doc left stale with the reason.

## Plans and issues

- If the caller names a plan, read it first via
  [plan page](../../references/plan-storage.md), tick each check box with its
  evidence when the check passes, and update the page when a
  material design choice changes.
- Include the issue key in new branch names, move owned issues to started (In
  Progress in Linear) once the branch exists, never move issues backward, and
  let `ship-pr` handle later states.
- For substantive changes, send the actual diff, requirements, and evidence
  to an independent reviewer using [review brief](../../references/review-brief.md).
  For substantial independent workstreams, fan out with [swarm](../swarm/SKILL.md).
