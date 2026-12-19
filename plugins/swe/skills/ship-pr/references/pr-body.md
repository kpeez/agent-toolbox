# Pull-request body template

A PR body describes the change as it will merge. The reader is a reviewer who
never saw the chat. Write it from the diff, the base branch, and the linked
issue, not from the conversation.

## How the body is built

Write one body file that matches [templates/pr-body.md](../templates/pr-body.md),
check it with `pr_body.ts check`, and pass it with `--body-file`:

```bash
sh <ship-pr>/../../scripts/run-ts <ship-pr>/scripts/pr_body.ts check body.md
gh pr create --draft --title "<title>" --body-file body.md
```

`<ship-pr>` is this skill's directory. `run-ts` runs the script with bun, or
with Node 22.18 or later when bun is missing. You may also assemble `body.md`
from a folder of four slot files (`summary.md`, `evidence.md`, `reversible.md`,
`blast_radius.md`) with `pr_body.ts render <slot-folder> [--link "Closes ABC-123"] -o body.md`.

The swe `PreToolUse` hook runs the same checks before every `gh pr create` and
`gh pr edit` (including inside shell wrappers, subshells, and heredocs) while
ignoring quoted strings and comments. It blocks:

- `gh pr create` without `--draft`
- inline `--body`, `--fill`, or a body file that does not match the template
- requester attribution or private home/scratch paths in the body
- `gh api` calls that create a pull request or set its `body` or `base`
- non-trunk `--base` in a `gh-stack` repository

The `pr-body` CI workflow also checks the published body. In a repository with
its own `pull_request_template.md`, follow that template; the hook checks only
for requester attribution and private paths. Fix the content; never work around
the hook.

## Body rules

1. Never name the requester, the user, or the chat. No "the user asked", "the
   user wants", "as requested", "per your request", or "in this session". A
   decision is a fact about the change.
2. Describe the net change only. Leave out abandoned attempts, the order of
   work, and the commands you ran.
3. Write from the diff, the base branch, and the linked issue, not from the
   conversation.
4. Keep private paths (`/Users/...`, `/home/...`, `.agents/scratch/...`) out
   of every section.

Bad Summary:

> The user asked for a faster cache, as discussed in the chat.

Good Summary:

> Each save rewrites the whole cache, so a large project takes 4 s to save.
> Write only the changed entries.

## Sections

Skip preambles and keep prose brief. Use the project's domain terms.

### Summary

State the system problem and net change in one or two sentences. Add one
focused visual only when it clarifies structure or behavior: pseudocode for
logic, a shallow tree or `diff` block for file or call-flow changes, or a small
Mermaid diagram for component interactions. Keep only the symbols and
boundaries that carry the change.

### Evidence

Give concrete before-and-after evidence that the change works. Screenshots
apply to visual changes; execution output or the failing-then-passing test
applies to behavior changes.

Lint, type-check, build, and full test-suite runs alone are not evidence: every
PR must pass them. When an independent verdict gates landing, add one line
under Evidence: `Verification record: <PASS | PASS+NOTES | FAIL>; head <sha>; base <sha>; patch-id <id>.`
The Land procedure in [ship-pr](../SKILL.md) explains how to compute and renew it.

### Risk

- **Reversible**: write `yes` when a revert fully undoes the merge. Write `no:`
  and name what stays behind (deleted data, a migration, a release, a sent
  message, or a schema decision) and what protects it.
- **Blast radius**: start with one scope word (`low`, `medium`, `high`, or
  similar), then note concrete downstream impact (consumers, layouts, APIs).

## Closing line

When the work has an issue, end the body with `Closes #123` (or
`Part of #123`). See `6-link-issue` in [ship-pr](../SKILL.md).
