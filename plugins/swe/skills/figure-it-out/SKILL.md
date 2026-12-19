---
name: figure-it-out
description: "Design a bespoke, auditable playbook when no swe playbook fits, or when a fix, feature, or refactor is large: a migration, an ambitious multi-part change, or a multi-day program of code changes. Scales rigor to the task, runs a hypothesis loop, and logs decisions."
argument-hint: "<task>"
disable-model-invocation: true
---

# Figure it out

When a fix, feature, or refactor is large, or the task matches no playbook,
design one. The deliverable before any code is the workflow itself. It is a
sequence of steps that scales rigor to the task, runs the scientific method,
and leaves a decision trail a human can audit after stepping away.

## Steps

1. `1-frame-the-run`: Frame the run. See [Frame](#frame).
2. `2-design-the-playbook`: Design the workflow and write it as a playbook.
   See [Design the playbook](#design-the-playbook).
3. `3-run-the-loop`: Run each designed step as an experiment. See
   [Run the loop](#run-the-loop).
4. `4-keep-the-audit-trail`: Log each decision as its step lands. See
   [Keep the audit trail](#keep-the-audit-trail).
5. `5-verify-and-hand-back`: Check the whole against the predicate. See
   [Verify and hand back](#verify-and-hand-back).

## Frame

Ground first, then commit. Do not start the run until you can state:

- The definition of done as a falsifiable predicate verified on the real
  artifact.
- The scope, quantified. Give rough units and effort, plus the blockers that
  grounding surfaced.
- The rigor level, biased high. Decisions that a revert cannot undo and a
  high blast radius get more. Reversible low-stakes steps get less. Rigor is
  gates and artifacts, not "try harder".

Present the framing and tradeoffs before you commit to a long run. Reversible
work proceeds without blocking. A multi-hour run earns one checkpoint.

## Design the playbook

Split the work into atomic, independently landable units. Sequence the
riskiest unknown first. Scaffold and verification come before features.

- Build the verification harness before the work. Capture the baseline from
  the pre-change state, so the check reads as "old value vs new value".
- For a design decision that a revert cannot undo, add a step that runs
  [architect](../architect/SKILL.md). Skip it for mechanical work whose shape
  is already concrete. A second architect run over a settled design is
  over-engineering.
- Decide what fans out. Parallelize only across seams, through
  [swarm](../swarm/SKILL.md). Give each worker its own worktree or branch so
  writes never collide. Do not over-fan.
  Pick each worker's model by role: the strongest model for judgment and the
  hardest code, a mid-tier model for routine code, and the fastest model for
  mechanical edits. In Codex, set reasoning effort the same way.

Write the designed workflow in the swe playbook file format, so the
[swe-mode router](../swe-mode/SKILL.md#track) can track it. That file is what
the human reviews.

```text
# <slug>

Applies when: <one line>.

<Owner line, such as "You own the design. Plan, review, verify.">

1-step-handle: Step text. (skill-name, other-name)
2-step-handle: Step text. (skill-name)

Reply: <what the reply gives>.
```

- Each step is one line. Its handle is the step number and a short kebab-case
  verb phrase.
- The parentheses name what the step loads. Each name is a swe skill,
  `reviewer agent`, or a playbook slug.
- Rules that are not steps go in a short paragraph between the owner line and
  step 1.
- A code-changing playbook ends with a `publish-draft-pr` step (ship-pr).

Save the file in `.agents/scratch/<branch-slug>/` ([agent scratch](../../references/agent-scratch.md)). For a long run, commit it
beside the decision log so the reviewer reads it in the PR.

Then execute the design. Add one task per designed step to the host's task
list, copied byte for byte, between the `3-run-the-loop` and
`4-keep-the-audit-trail` tasks. Run each under the loop discipline below.
Write the log as each step lands, not all at the end.

## Run the loop

Each unit is an experiment. State the hypothesis, make the smallest change,
and measure against the predicate on the real artifact. Keep the change if it
advanced. Revert it if it did not. Verify each unit before you start the next,
instead of batching checks at the end.

- Verify by inspecting the artifact, never a self-report. When something
  passes too easily, suspect the observation method before the system.
- Pair delegated work with a judge, such as a `reviewer agent` with the
  [review brief](../../references/review-brief.md). If a worker games the
  gate, reset and harden the contract. If the gate itself is wrong, fix the
  gate in its own change rather than routing around it.
- A verdict is VERIFIED, NOT VERIFIED, or INCONCLUSIVE. Inconclusive is not a
  pass. Do not hide a negative.

## Keep the audit trail

Log the run with [log-decisions](../log-decisions/SKILL.md). This work is
usually ambitious enough to commit the log, so the reviewer can read it in the
PR. The log plus the diff lets the human come back and trust the work.

## Verify and hand back

Check the whole against the predicate on the real product, not only the
harness. Use the project's [verification skill](../verification-skill/SKILL.md)
or the real entry point. Encode any recurring correction as a gate, a lint
rule, a check, or a script with the [correct](../correct/SKILL.md) skill.

## Reply

Give the playbook you designed, the rigor level and why, the decision log
path, what is verified against the predicate, and what is still open. End with
the "Steps" section that the swe-mode router defines, with this skill's
handles and every designed handle.
