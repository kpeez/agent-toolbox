# Build the change and clean the diff

This page shows what to put in the prompt for each build task, and how swe keeps the diff small and clean before review. You say what you observed and what must not change. The playbook supplies the steps you did not type and asks for the evidence.

## Prompt each build playbook with what you know

A bug prompt states the symptom and asks for a reproduction first:

```text
/swe:swe-mode this command emits two records after a retry. repro first, then fix and verify.
```

A feature prompt states the new behavior and what must stay the same:

```text
/swe:swe-mode add a --json flag. text output stays byte-identical. verify both forms.
```

A refactor prompt pins behavior before the structure moves:

```text
/swe:swe-mode move parsing into one module, zero behavior change. record the current output first and prove it is unchanged after.
```

A performance prompt states a measurement:

```text
/swe:swe-mode startup takes 1.8s on this fixture. measure it, fix the measured cause, show me before and after.
```

Each prompt routes to its playbook:

| Playbook | What it adds to your prompt |
| --- | --- |
| [`fix-bug`](../skills/swe-mode/playbooks/fix-bug.md) | Reproduce on the reported surface, binary search the cause, sweep for the same pattern, apply the smallest fix, run the original repro again, make the bug class fail the build |
| [`build-feature`](../skills/swe-mode/playbooks/build-feature.md) | Map the subsystem, name the data shape, explore designs, write a throughput checkpoint, build and verify one unit at a time |
| [`refactor-structure`](../skills/swe-mode/playbooks/refactor-structure.md) | Pin behavior with a characterization test or snapshot, subtract first, move every caller and delete the old API, prove equivalence, revert if reader load did not fall |
| [`improve-performance`](../skills/swe-mode/playbooks/improve-performance.md) | Capture a baseline with run count and spread, name the limiting resource, try the performance mantras cheapest first, change one thing at a time |

The four playbooks end the same way. They check the blast radius when the change touches shared state, a wire format, or a public interface. An agent that did not write the diff reviews it. They update the docs the change makes obsolete. Then they push and update the draft PR when publication is authorized. [Verify and ship](06-verify-and-ship.md) covers those steps.

In `build-feature` and `fix-bug`, the lead delegates the code to a subagent and reviews its diff. The gain is the separation between the agent that writes and the agent that reviews.

## Improve one number with hillclimb-metric

For sustained work on one metric, the [hillclimb-metric playbook](../skills/swe-mode/playbooks/hillclimb-metric.md) runs a loop. Give it the metric, the target, and a floor on attempts:

```text
/swe:swe-mode hillclimb p50 parse time on the 60k-row fixture. target 400ms. try at least 15 ideas before you stop.
```

It freezes one measurement command, records a baseline, and then tests one hypothesis per attempt. It keeps a change only when the metric moves past noise and the regression gate stays green. Otherwise it reverts the change in full. Each attempt gets a row in a gitignored `decision.tsv`.

Both performance playbooks vet their numbers with [`benchmark-checklist`](../skills/benchmark-checklist/SKILL.md). [Verify and ship](06-verify-and-ship.md) shows when to run it yourself.

## Build a scoped change with implement

[`implement`](../skills/implement/SKILL.md) makes one authorized, scoped change with evidence. The build playbooks load it for their build steps. It also starts on its own for a small, clear task. It makes the smallest justified change, names the behavior check before it writes code, and runs the repository gates. A failing required gate blocks completion.

`implement` also updates documentation the change makes obsolete, without asking you. When you name a plan file, it reads the plan first and works to it:

```text
Implement the plan in .agents/scratch/feature-export-json/feature-export-json.plan.html
```

## Choose the check with verifying-work

[`verifying-work`](../skills/verifying-work/SKILL.md) owns both empirical fact verification (Part 1) and permanent regression checks (Part 2). For permanent checks, it picks the strongest rung on the 1-to-5 ladder: 1 static guarantees (types, schemas, lint rules, `ast-grep`, or check scripts), 2 end-to-end real-boundary checks, 3 single-language stateful simulation, bounded BFS, or formal model checks, 4 property-based tests, and 5 example-based unit tests strictly as a last resort for pinned bug repros or fixed external wire payloads. The default is no new permanent test. A kept test or check must pass a six-question admission gate (behavior, failure, oracle, owner, seam, and cost), and you must see it fail before you keep it.

For a bug with a cheap reproduction, ask for the failing check first:

```text
/swe:verifying-work failing check first for the duplicate-record bug, then fix it.
```

It reproduces the bug at the highest rung that fires, makes the smallest fix, and runs the check again. In the `fix-bug` playbook, the failing check is committed before the fix when it is cheap.

To audit and prune an existing suite, ask for `test-audit`. It also finds states that no check reaches, and checks on a lower rung than the risk needs:

```text
/swe:test-audit audit the tests under src/export/. delete what does not earn its cost.
```

## Clean the diff before you commit

[`implement`](../skills/implement/SKILL.md) and the [review brief](../references/review-brief.md) keep diffs clean: remove narration comments, commented-out code, and unapproved correctness lint or type suppressions from touched code. Keep comments only for license headers, public API contracts, external bug or RFC links, and non-obvious `why` invariants.

If the diff feels padded, say so before you commit:

```text
/swe:swe-mode clean the diff. remove narrating comments, unneeded guards, dead paths, and unrelated edits.
```

## Write docs and visuals with writing

[`writing`](../skills/writing/SKILL.md) owns human documentation, plans, handoffs, and design visuals. It sends a README or docs page to the human-docs rules, a skill or `AGENTS.md` to `writing-for-agents`, and a PR body or commit message to the PR-body rules. The [prose rules](../skills/writing/references/prose.md) apply to all of them.

```text
/swe:writing tighten the readme changes.
```

Next: [Verify and ship](06-verify-and-ship.md).
