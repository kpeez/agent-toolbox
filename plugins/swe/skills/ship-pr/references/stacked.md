# Stacked pull requests

Read this reference when the sizing rule in ship-pr calls for a stack: more
than one concern, or more than 200 changed lines. Keep stacks shallow.
Independent concerns are separate pull requests from trunk, not a stack.
Confirm the stack order and base relationships from current evidence. Each pull
request must stand alone for its own diff.

Rebase onto trunk before substantial stack work. Put a fix on the lowest branch
that owns the code, then replay the branches above it.

## Publish with `gh stack` and land one PR at a time

Use `gh stack` to publish when it is available in the repository (`gh-stack`
exists in the git common directory or `gh stack` succeeds).

1. **Publish.** Keep subagents committing in their own worktrees without pushing
   or opening pull requests. The coordinator rebases the unpushed branches into
   one line, verifies the top branch, adopts the branches with
   `gh stack init <bottom> <middle>... <top>` (every branch, bottom to top), and
   runs `gh stack submit --auto`. A branch left out gets no layer. When the
   branches are already tracked as a stack, run only `gh stack submit --auto`;
   `init` fails there. Adopt existing pull requests by number or URL with
   `gh stack link <branch-or-pr>...`, or grow a remote stack with
   `gh stack link <stack-number> <branch-or-pr>...`. Do not hand-merge them to
   trunk. Read the result with `gh stack view --json`. Do not hand-chain
   `gh pr create --base <parent-branch>` in a `gh-stack` repository.
2. **Replace auto-generated PR bodies.** `gh stack` writes its own titles and
   bodies. After `gh stack submit --auto`, write a body file for each PR
   matching [pr-body](pr-body.md) (or build it with `scripts/pr_body.ts render`),
   update each pull request, and check the published body:

   ```bash
   gh pr edit <n> --title "<title>" --body-file <body.md>
   gh pr view <n> --json body --jq .body | sh <ship-pr>/../../scripts/run-ts <ship-pr>/scripts/pr_body.ts check -
   ```

3. **Land the verified prefix.** Use one head-pinned merge at a time from
   the bottom, as step 4 of [ship-stack](../../swe-mode/playbooks/ship-stack.md)
   describes. Bulk stack merge cannot be pinned to the individually checked
   heads. If GitHub disallows single-PR merging for the registered stack, stop
   and report the limit rather than altering the stack or bypassing the hook.

## Fallback without `gh stack`

When `gh stack` is unavailable on the host or repository, fall back to plain
`gh` and git:

- Create a child as a draft: `gh pr create --draft --base <parent-branch>`.
- Retarget a child: `gh pr edit <pr> --base <parent-branch>`.
- When a parent merges, move its child onto trunk as step 4 of the
  [ship-stack playbook](../../swe-mode/playbooks/ship-stack.md) says.

In a repository with a `gh-stack` file in the git common directory, the swe
hook blocks a non-trunk `--base` even when the host lacks the extension.
There, install it with `gh extension install github/gh-stack` instead of
falling back.
