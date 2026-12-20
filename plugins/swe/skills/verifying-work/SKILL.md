---
name: verifying-work
description: "Verify facts empirically before claiming them, and choose the strongest permanent check (1 static/types/lint, 2 end-to-end, 3 stateful simulation/BFS/model check, 4 property test, 5 example unit test last resort). Use before stating an uncertain fact, raising a caveat, adding or rewriting tests, diagnosing a bug, or judging a diff's tests."
argument-hint: "[claim, change, or behavior]"
---

# Verifying work

Two distinct jobs share this skill:

1. **Empirical verification** settles facts, caveats, and runtime behavior
   right now with a command or probe you run yourself.
2. **Automated regression verification** keeps a permanent check in the repo
   so a bug class stays dead.

## Part 1: Empirical verification (before you claim, caveat, or ask)

Never assume a fact, flag, path, overlap, or failure you can check in seconds.
Run the check yourself before you reply, diagnose, design, or raise a risk.

| About to say... | Check first |
| --- | --- |
| A file, config, flag, or tool setting does not exist | Ask the tool (`<tool> info`, `--help`, `config ls`) and check repo docs. Missing at one guessed path proves only "not at `<path>`". |
| A skill, package, or plugin is missing | Check the plugin cache or install directory on disk, not only the session listing (hidden skills are omitted). |
| A risk or caveat ("X may fail / may not support Y") | Check existing evidence on disk or run a cheap probe. Drop settled caveats; report only risks that survive, with what you checked. |
| "Item X may overlap" or "code vanished" | Open item X first. Run `git reflog -5` and `git log --all -S'<token>'` before claiming code is missing. |
| "Still running" or "not confirmed" | Prove liveness from fresh side effects (`ps`, recent file mtimes, `uptime -s`). Check `atuin` history and terminal panes for runs the user already started. |
| A model version, limit, or remote/cluster behavior | Inspect the actual transcript `"model"` field, live API response, or a tiny scratch run on the real target boundary (not a local substitute). |

Rules:

- Never hand the user a check you can run yourself. Put something in "not
  verified" only when it requires data, hardware, or credentials you cannot
  reach, and name the blocker.
- Check the real artifact through its real entry point, read the actual value,
  and inspect the diff. Proxies (file mtimes, self-reports, cached output, or
  "it compiles") do not count. Give one verdict: `VERIFIED` (saw expected
  behavior on the real surface), `NOT VERIFIED` (saw wrong behavior or check
  failed), or `INCONCLUSIVE` (could not reach the real surface or tell pass
  from failure; state what blocked it). `INCONCLUSIVE` is never a pass. Script
  repeatable comparisons when you can.
- A failing check or violated invariant is a bug to fix or escalate, never an
  "expected baseline" or "known finding".
- Keep probes throwaway in `.agents/scratch/<branch-slug>/`
  ([agent scratch](../../references/agent-scratch.md)) and delete them when
  their verdict is recorded.

## Part 2: Automated regression verification (permanent checks)

### Steps

1. `1-name-the-behavior`: Name the inputs, outputs, caller-visible promise,
   independent oracle, and narrowest stable public seam. Probe empirically
   first when any is unclear.
2. `2-choose-the-rung`: Pick the lowest-numbered (strongest) rung in
   [Verification ladder](#verification-ladder) that fits the failure class.
   Rungs are ranked **1 (strongest) to 5 (last-resort fallback)**. The check
   can be a one-off empirical command that leaves nothing in the repository.
3. `3-pass-the-admission-gate`: Before keeping a test or check in the
   repository, answer all six questions in [Admission gate](#admission-gate)
   and reject junk patterns in
   [references/test-value.md](references/test-value.md). A missing or weak
   answer means you do not keep it.
4. `4-see-it-fail`: Watch each new or rewritten check fail for the intended
   reason (pre-fix code for a regression, or one deliberate mutation of
   production code restored byte for byte). For stateful or property checks
   replacing old tests, run a reach probe confirming every rule and branch
   executes under the committed settings, and diff red-mutant sets before
   deleting old checks.
5. `5-clean-up-and-report`: Delete task-owned scratch work. Report each claim
   with its rung number, exact command, observed result, and (for kept checks)
   the contract guarded and seen-red proof.

### Verification ladder

Rungs are ordered **1 (strongest) to 5 (last-resort fallback)**. Match the
check to the shape of the code. Never pick a weaker rung just because it is
familiar.

1. **Static guarantees (types, schemas, lint rules).** Reject the bug class
   before code runs: make invalid states unrepresentable in types (brand
   semantic primitives, parse untyped external data at boundaries, derive types
   from authoritative schemas), or add a lint rule to the linter the repo already
   runs (`ruff`, `eslint`, `shellcheck`), an `ast-grep` rule for single-file
   AST patterns, or a short check script for cross-file invariants (see step
   `lint-or-check` of [correct](../correct/SKILL.md)).
2. **End-to-end / real-boundary check.** Drive the real entry point (CLI,
   HTTP, UI, hook, or real remote boundary) and assert caller-visible output.
   Mocks of internal code prove nothing; use a real boundary or small faithful
   fake. Use the project's verification skill when one exists;
   [verification-skill](../verification-skill/SKILL.md) builds one. For a
   running service, read
   [references/live-service-checks.md](references/live-service-checks.md).
3. **Stateful simulation, bounded BFS, or model-based check.** For workflows,
   retries, crashes, ordering, and concurrency: explore action sequences
   against the **real implementation in one language** first (`Hypothesis`
   `RuleBasedStateMachine`, bounded BFS, or syscall crash injection in Python;
   `anomalyco/tear` or `fast-check` `modelRun` in TypeScript, Rust, or Swift).
   When no single executable function exists (such as a multi-agent protocol or
   operational runbook), model the state machine in TypeScript
   (`anomalyco/tear`) or Python bounded BFS with source guards and mutants.
   Run a reach probe so skipped branches do not pass silently. Use
   [verification-skill](../verification-skill/SKILL.md) (`invariant-check`
   profile) when the check should live as a reusable project skill.
4. **Property-based tests (PBT).** For parsers, codecs, transforms, math,
   ordering, and naming over wide input domains: assert invariants, round
   trips, idempotence, conservation, or model equivalence over generated
   inputs (`Hypothesis`, `fast-check`, `proptest`, `@anomaly/tear/pbt`,
   `rapid`). Read [references/property-testing.md](references/property-testing.md).
5. **Example-based unit test (last-resort fallback).** Hand-picked example
   unit tests are **verification theater** when written to mirror the author's
   own branches, mock internals, or check constants one case at a time. They
   test only what the author already thought of. Restrict them strictly to:
   - a single pinned historical bug repro (prefer `@example(...)` attached to
     a Rung 4 property when one exists), or
   - a fixed external wire or protocol payload that cannot be expressed as an
     invariant or property.

   Drive any kept Rung 5 test through the public seam callers use. Before
   adding a Rung 5 test, state in one line why Rungs 1 to 4 do not fit.

## Contract

Test public behavior (return values, errors, readable state, external effects)
against an independently justified oracle, not source structure, private
helpers, or internal call order. Judge every kept test against two edits:

- **Break the behavior** (wrong value, skipped or doubled effect): the test
  must fail.
- **Change the internals** while preserving observable outputs: the test must
  keep passing.

Keep a check that catches the first edit and survives the second; rewrite or
delete the rest. Assert the error type callers branch on rather than message
text, and pair any "never happens" case with a case where it does happen.

## Admission gate

Default to no new permanent test. A kept test is a maintenance cost that must
protect behavior nothing cheaper already protects. Before you add or rewrite a
permanent test or check, answer all six:

1. **Behavior:** What caller-visible promise, observed defect, or high-risk
   invariant does it protect?
2. **Failure:** What credible regression turns it red? Name the bug, not the
   line it touches.
3. **Oracle:** How is the expected result known independently of production
   logic and incidental structure?
4. **Owner:** Why does existing coverage (the suite, type checker, linter,
   assertions, and shared workflows) not already catch that failure? Each
   contract has one primary check at the strongest boundary; another layer
   needs its own risk, such as a transport or lifecycle failure the owner
   cannot reach. Extend an existing table case or fixture rather than adding a
   near-duplicate.
5. **Seam:** Does it run through a stable public boundary that production
   callers also use? If it needs an export, flag, wrapper, or injection hook
   that only tests use, move it to the real boundary instead.
6. **Cost:** Is it deterministic, offline, legible, and proportionate to the
   protected risk?

Then check it against the junk patterns in
[references/test-value.md](references/test-value.md). A match fails the gate
unless that file's retention bar names the contract the check independently
guards.

**Seen red.** A regression check must fail on the pre-fix code. A check of new
or existing behavior must fail under one deliberate mutation of its production
owner; restore the source byte for byte afterward. A check never seen failing
proves the fixture, not the behavior. When a stateful or property check
replaces legacy tests, confirm with a reach probe that every target rule and
branch runs under the committed settings, and confirm with a red-mutant diff
that no guarded contract lost coverage. One regression at the owner boundary
covers a bug; do not replay the same scenario at every layer it crosses.

When a change makes existing tests obsolete or duplicative, delete or
consolidate them in the same change. During implementation, never delete,
skip, loosen, or special-case a test or a check to get green. Special-casing
includes hard-coding the expected output and detecting that a test is running.
If a test looks wrong, report it with evidence.

## Failing check first

Use this cadence when the user asks for TDD, a failing test, or a regression
test, or when a cheap check reproduces the bug. Skip it when no such check is
clear and nobody asked for one.

1. Understand the bug. Name the intended behavior, the current behavior, the
   affected path, and the smallest observable reproduction.
2. Choose the strongest rung (1 to 5) that reproduces the bug: a static type
   or lint rule, an end-to-end check through the entry point, a stateful
   simulation or bounded BFS over the bad order of events, a property that
   finds the counterexample, or (last resort) a pinned example repro at the
   public seam. For a boundary or parser defect, use the captured offending
   payload. Reuse a check that the codebase already runs where one fits.
3. Write the smallest check that would have caught the bug. It encodes the
   intended behavior, not the current implementation.
4. Run it before the fix. Confirm it fails for the intended reason. If it
   passes, or fails for an unrelated reason, correct the check or the
   reproduction before you edit production code.
5. Make the smallest production change that gives the intended behavior and
   keeps nearby contracts.
6. Run the check again. Confirm it passes.

- Change a check only when the expected behavior changed. Never change it to
  match a wrong implementation.
- Keep the regression check on the bug. Avoid broad fixture churn and
  unrelated coverage.
- For a flaky bug, make the check deterministic where possible and write down
  the signal it locks down.
- When the bug exposes a broader class of failures, land the focused
  regression first. Then move up the ladder (Rung 1 to 4) for the class.

Report the failing-before check and the failure it produced, and the
passing-after run. If you could not show the failure before the fix, say why
and name the closest check you used instead.

## Probe when useful

Use `.agents/scratch/<branch-slug>/`
([agent scratch](../../references/agent-scratch.md)) when the behavior,
interface, or oracle is uncertain. Exercise real imports, types, and call
sites. Give the probe one command, a meaningful exit status, and enough output
to distinguish the result. Delete task-owned probes after they become stable
evidence or their verdict is recorded; do not remove unrelated shared
artifacts.

For a long exploration with a metric target and many attempts, use the
`hillclimb-metric` playbook of the `swe-mode` router. A probe answers a
bounded question in one sitting.

## Settle the evidence

A metamorphic relation or trusted simpler model can supply an oracle when its
relation is known independently. Do not use one that merely seems plausible or
shares production assumptions.

When evidence crosses a dependency boundary, prefer a small faithful real
substitute before a mock. Read [references/mocking.md](references/mocking.md)
when you choose a substitute or mock. Mock only true external boundaries.
Internal call counts, private methods, and mock interactions rarely pass the
gate. At a service or message boundary, exercise the consumer's real client
and assert only facts that matter to that consumer.

When changed core logic may have weak evidence, read
[references/mutation-audits.md](references/mutation-audits.md).

Before completion, tie each observable claim to its rung and oracle, remove
task-owned scratch work, and run direct and behavior-specific checks. A
failing required gate blocks completion; investigate an in-scope failure
before claiming success. Report an unrelated baseline failure with its
location and evidence without widening the diff to fix it unless your task
authority covers a small, safe fix.

## Existing suites

To find flaws in an existing test suite, such as missed states, tests that
check implementation, or checks on a lower rung than the risk needs, use
[test-audit](../test-audit/SKILL.md).
