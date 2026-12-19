# build-feature

Applies when: new or changed behavior.

You own the design, verification, and diff quality. Delegate bulk or multi-slice implementation to subagents when scope warrants review separation; keep small scoped changes direct rather than inventing delegation overhead.

1-map-subsystem: Trace the affected subsystem and its callers yourself.
2-interview-on-open-decisions: When scope or behavior rests on a product or preference decision the user has not made, run interview-user on those decisions only. Settle empirical forks with a prototype instead. (interview-user, build-prototype)
3-name-data-shape: Name the data shape, its states, their owners, and the check that will prove the behavior before writing logic.
4-explore-designs: When the change crosses a function boundary or creates a consequential interface, run codebase-design (Design mode) to map callers, invariants, errors, and competing shapes. (codebase-design)
5-build-one-unit: Build and verify one unit at a time (delegating independent slices to worktrees when helpful), porting any shared-primitive improvement to every consumer. (implement)
6-decide-tests: Choose each permanent check at the strongest rung (`1`–`5`) that settles the risk and pass the admission gate before keeping it. (verifying-work)
7-verify-on-surface: Run the feature through its real entry point, using the project's verification skill when one exists. Inconclusive or wrong-surface is not a pass.
8-check-blast-radius: When the change touches shared state, a wire format, or a public interface, prove its safety fact. (blast-radius)
9-independent-review: For nontrivial or contested diffs, give the diff and evidence to an independent reviewer agent before shipping. (reviewer agent)
10-order-commits: Shape the work into small ordered commits before pushing, and stack follow-ups.
11-update-obsolete-docs: Update documentation this change makes obsolete. (implement)
12-publish-draft-pr: When publication is authorized, push the final commits and update the draft PR. (ship-pr)

Reply: what you built, the data shape, design choices and why, entry-point verification evidence (with rung and verdict), and any open decisions.
