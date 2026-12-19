---
name: handoff
description: "Stop in-flight work cleanly or write current work state to its Linear/GitHub tracker issue (or PR comment) so a new session can resume it. Use for 'handoff', 'pause safely', 'going offline', or ending a session with work left to do."
---

# Write a handoff

Write the current state of one piece of work to its tracker issue (Linear or
GitHub) so a new session on any host can continue it. The issue is the record:
write no handoff file.

When the user explicitly asks to pause in-flight work ("pause safely", going
offline, restart, or imminent compaction), first stop at a safe boundary (stop
nested subagents, start nothing new, take no irreversible action, push nothing
unless a PR already exists), and commit uncommitted edits on the current branch
as one local `wip:` commit (leaving unrelated changes untouched; note in one
commit-body line if the tree is broken). "Keep going" or "going to bed, keep
going" is never a pause; route that to `run-autonomously`.

## 1-find-the-record

Find the work's Linear or GitHub issue from the branch key, linked PR, or
session brief. Read the issue and its comments first. Locate any scratch
decision log at `.agents/scratch/<branch-slug>/decisions.jsonl` (`/` replaced
by `-`; see [agent scratch](../../references/agent-scratch.md)).

## 2-update-the-issue

Update the issue with current state: what landed, what is verified versus
unverified, what is on disk (`wip:` commit SHA and tree status) versus still
only in context, next steps, key files, and open decisions with reasons.

- State only verified facts; mark unchecked claims as not verified.
- Name files, commands, branches, and PRs exactly. Omit details readable from
  `git log` or the code.
- With no tracker issue, post the same state as one PR comment via
  `gh pr comment <pr> --body-file <file>` (never put handoff prose in the PR
  body). With neither tracker nor PR, keep the state in your reply.

Apply [prose rules](../writing/references/prose.md) when helpful.

## 3-close-the-log

If a decision log exists, read its rows and post the key forks, pivots, and
blockers as one comment on the tracker issue (or PR comment / reply fallback),
then delete the scratch log file ([log-decisions](../log-decisions/SKILL.md)).

## 4-seed-the-next-session

Print the cold-start resume prompt as the last line: `Continue <issue key>.`
(or `Continue the work on <branch>.` with no issue).
