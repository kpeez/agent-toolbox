# Verdict brief

Give this brief to a fresh subagent that did not write or edit the branch,
with the [review brief](../../../references/review-brief.md) in verdict-only
mode. Fill each `<field>`. This brief sets the verdict shape.

```text
Judge pull request <pr> for landing. Base <base-sha>, head <head-sha>.
Read the patch with: git diff <base-sha>...<head-sha>

Claims to check:
<each behavior the PR claims, with the evidence the PR body gives for it>

Criteria:
- Each claim holds in the code, and the evidence shows it on the real entry
  point.
- The patch does nothing outside its claims that a reviewer would need to know.
- Required checks at <head-sha>: <state from gh pr checks>.
- When the patch adds or changes tests, pick one or two that guard its
  riskiest behavior. In a scratch copy, break that behavior in the production
  code and run the test. A test that still passes is a finding.
- Blocking bar: any defect in the PR's diff or changed behavior is `blocking`
  (`FAIL`), never a `(note)`. Examples: a crash, a hang, an unbound variable,
  a broken offline or HPC path, a wrong commit hash or doc reference, dead code
  left by a deletion, or a test that still passes when the claimed fix is
  reverted. Reserve `PASS+NOTES` for out-of-scope pre-existing issues or
  environment checks you could not reach.

Run read-only commands that exercise the claimed behavior when they exist.
Name each check you could not run.

Make every checkout, copy, or log in your own worktree
(`wt switch --create <branch>`) or in the harness scratchpad. Never
hand-clone a repo into `~/agent-scratch/`.

Reply in this shape and nothing else:
VERDICT: PASS | PASS+NOTES | FAIL
HEAD: <the head SHA you judged>
FINDINGS:
- <file:line> <finding> (blocking or note)
```

Reject a reply whose `HEAD` line differs from the `<head-sha>` in this brief.
