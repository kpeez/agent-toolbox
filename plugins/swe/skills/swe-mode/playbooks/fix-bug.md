# fix-bug

Applies when: a reported defect to reproduce, root-cause, and fix.

You own this task. Plan, review, verify.

Delegate the investigation and the fix to subagents and stay in the lead. Be scientific. Every shipped line traces to runtime evidence. A change that "might help" is a hypothesis, not a fix, and it does not ship. When evidence refutes a hypothesis, revert what it motivated.

1-reproduce-failure: Reproduce it yourself on the reported surface, with the project's verification skill when one exists. Ask the user only with a specific reason that surface cannot reach it. If it does not fire, synthesize the trigger, tighten conditions, or instrument until it does. (diagnose, prove-it-works)
2-binary-search-cause: Seed hypotheses with a trace of the affected code and with why. Each pass, take the split that cuts the most problem space, get runtime evidence, and eliminate. Instrument when state is unclear. Do not guess. (why, diagnose, fix-root-causes)
3-confirm-mechanism: Confirm the surviving mechanism with runtime evidence before you plan the fix. When two fixes on one premise have failed, question the premise. (fix-root-causes, attack-the-premise)
4-sweep-for-pattern: Search for other instances of the same faulty pattern. (fix-root-causes)
5-plan-fix: When the fix crosses a function boundary, run architect first. Give the code delegate a specific scope. (architect, implement)
6-decide-regression-test: Choose the strongest rung that reproduces the bug, and decide through the admission gate whether that check stays. (verifying-work, test-behavior-not-implementation)
7-commit-failing-repro: When a cheap check reproduces the bug, commit it failing before the fix. Skip when no such check is clear. (verifying-work, sequence-verifiable-units)
8-apply-smallest-fix: Apply the smallest fix the evidence justifies, nothing more. (implement, subtract-before-you-add, laziness-protocol)
9-verify-original-repro: Run the original reproduction again on the same surface. Inconclusive or wrong-surface is not a pass. Unit tests show branch behavior, not bug absence. (prove-it-works)
10-encode-bug-class: When the code alone shows the faulty pattern, make it fail the build at the highest level that works: a type, a native linter rule, an `ast-grep` rule for a single-file syntactic pattern (extra tests only for real named variants), or a short check script for a cross-file invariant (skip `semgrep`). The error names what to write instead. Run the enforcer on the bug and on the fix, and keep the failing-then-passing output. Skip the lint/type rule when only runtime state shows the bug, and ensure a Rung 2 to 4 regression check guards it instead. (correct, encode-lessons-in-structure)
11-check-blast-radius: When the change touches shared state, a wire format, or a public interface, find its safety fact. (blast-radius)
12-clean-the-diff: Self-review the diff and keep a comment only for a non-obvious why. (no-comments, writing)
13-update-obsolete-docs: Update documentation this change makes obsolete. (implement)
14-publish-draft-pr: When publication is authorized, push the final commits and update the draft PR. (ship-pr)

Reply: what broke, the root cause, the fix, how you verified it, the failing-then-passing repro output verbatim, and the new enforcer or why the bug has none.
