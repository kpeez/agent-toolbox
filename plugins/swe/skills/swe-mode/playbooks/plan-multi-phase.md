# plan-multi-phase

Applies when: work that spans phases or stacked PRs needs a plan an owner runs box by box. The plan is the deliverable.

You own the plan, not the code. Write a concise checklist an owner runs box by box and the user audits from evidence. Do not implement.

1-skip-small-change: When the change is one or two files with an obvious approach and the user did not ask for a plan or checklist, skip the plan, say so, and stop.
2-settle-by-prototype: Settle empirical questions by prototype before writing the plan. Settle product or preference calls no run can settle with interview-user. (build-prototype, interview-user)
3-write-plan-file: Write one Markdown plan at `.agents/scratch/<branch-slug>/<slug>.plan.md` ([plan storage](../../../references/plan-storage.md)). Open with what changes, PR IDs in landing order, and the dependency graph (independent vs stacked PRs and files touched). Add one section per PR with checkboxes for dependencies, files edited, the single change built, observed result, and verification check. (writing)
4-require-real-verification: Every PR's verification section must name concrete real-surface checks (Rungs `1`–`4` first, plus any performance probe and trunk baseline if performance matters). A PR that changes a user-facing interaction waits for user review before merge.
5-hand-back: Present the plan path and open decisions, then stop. Execution starts on the user's explicit go.

Reply: the plan path, the PR IDs with their dependencies and review-gated set, and what stays unproven. No PR.
